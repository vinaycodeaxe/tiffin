import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { sep } from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import type { Locator, Page } from '@playwright/test';
import { linkStyles } from '../scripts/page-styles.mjs';
import { AZURE_PACKS, R2_PACKS, securityHeaders } from '../security.config.js';
import { connectOrigins, packsUrl } from '../site.config.js';
import { PACK_CACHE, SHELL_PREFIX } from '../src/lib/cache-names';
import {
	downloaded,
	expect,
	inReach,
	makePdf,
	makePng,
	openToolMenu,
	pageCount,
	pdfFile,
	pngFile,
	test,
	textImage
} from './fixtures';
import { external, hostHeaders, vendorFile } from './hosting';
import { pngSize } from './formats';

// Offline use and the service worker: also run under a base path, and part of the smoke set.
const BASE_SMOKE = { tag: ['@base', '@smoke'] };

/** Merges two one-page PDFs with Merge PDF (the current page) and checks the download has both pages. */
async function mergeTwoPdfs(page: Page) {
	await page
		.locator('input[type=file]')
		.first()
		.setInputFiles([
			pdfFile('a.pdf', await makePdf(['1'])),
			pdfFile('b.pdf', await makePdf(['2']))
		]);
	await page.getByRole('button', { name: 'Merge PDF', exact: true }).click();
	const save = page.getByRole('button', { name: 'Download', exact: true });
	await expect(save).toBeVisible({ timeout: 30_000 });
	const [download] = await Promise.all([page.waitForEvent('download'), save.click()]);
	expect(await pageCount(await downloaded(download))).toBe(2);
}

/**
 * Goes offline with only what the service worker saved: Chromium's offline mode still serves the browser's
 * HTTP cache, which can be cleared at any time, so it's emptied first.
 */
async function offline(page: Page) {
	const cdp = await page.context().newCDPSession(page);
	await cdp.send('Network.clearBrowserCache');
	await cdp.detach();
	await page.context().setOffline(true);
}

/** A page or its data as the worker saves it: pages with their styles in files, which it saves as well. */
function saved(file: string): string {
	const text = readFileSync(file, 'utf8');
	return file.endsWith('.html') ? linkStyles(text) : text;
}

/** Compare the worker's actual responses, including CSP-hashed scripts, with the independent build tree. */
async function checkPackedPages(page: Page) {
	const { version, pack } = JSON.parse(readFileSync('build/_app/offline.json', 'utf8')) as {
		version: string;
		pack: { paths: string[] };
	};
	const files = readdirSync('build', { recursive: true, encoding: 'utf8' })
		.map((f) => '/' + f.split(sep).join('/'))
		.filter((f) => f !== '/404.html' && /(\.html|\/__data\.json)$/.test(f))
		.map((f) => ({
			path: f === '/index.html' ? '/' : f.replace(/\.html$/, ''),
			hash: createHash('sha256')
				.update(saved(`build${f}`))
				.digest('base64')
		}));
	expect(pack.paths.toSorted()).toEqual(files.map((f) => f.path).sort());
	const mismatches = await page.evaluate(
		async ({ shell, files }) => {
			const cache = await caches.open(shell);
			const wrong: string[] = [];
			for (const { path, hash } of files) {
				const hit = await cache.match(new URL(path.slice(1), location.href));
				const type = path.endsWith('/__data.json') ? 'application/json' : 'text/html';
				if (!hit || !hit.headers.get('content-type')?.startsWith(type)) {
					wrong.push(path);
					continue;
				}
				const digest = await crypto.subtle.digest('SHA-256', await hit.arrayBuffer());
				if (btoa(String.fromCharCode(...new Uint8Array(digest))) !== hash) wrong.push(path);
			}
			return wrong;
		},
		{ shell: SHELL_PREFIX + version, files }
	);
	expect(mismatches).toEqual([]);
}

/** Waits until the service worker is active and controls the page, as on any visit after the first. */
async function controlled(page: Page) {
	await page.evaluate(async () => {
		await navigator.serviceWorker.ready;
	});
	await page.reload();
	await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
}

test(
	'the first paint waits for the page alone, and no style file loads twice',
	{ tag: '@base' },
	async ({ page, isMobile }) => {
		const styles: string[] = [];
		page.on('request', (req) => {
			if (req.resourceType() === 'stylesheet') styles.push(new URL(req.url()).pathname);
		});
		let release!: () => void;
		const held = new Promise<void>((done) => (release = done));
		await page.route(/\.(js|css|svg|png|woff2|webmanifest)$/, async (route) => {
			await held;
			await route.continue();
		});
		const opened = page.goto('tools');
		await page.waitForFunction(
			() => performance.getEntriesByName('first-contentful-paint').length > 0
		);
		// The page as it will stay: its styles are there, down to those of a component.
		const tile = () =>
			page
				.locator('a.tile')
				.first()
				.evaluate((el) => {
					const { display, borderRadius, backgroundColor } = getComputedStyle(el);
					return [display, borderRadius, backgroundColor];
				});
		const first = await tile();
		release();
		await opened;
		expect(first).toEqual(await tile());
		expect(styles).toEqual([]);

		const inside = await page
			.locator('link[rel="stylesheet"]')
			.evaluateAll((links) =>
				links.map((link) => new URL((link as HTMLLinkElement).href).pathname)
			);
		await page
			.getByRole('navigation', { name: isMobile ? 'Quick links' : 'Main' })
			.getByRole('link', { name: 'Recipes' })
			.click();
		await expect(page).toHaveURL(/\/recipes$/);
		await expect(page.getByRole('searchbox', { name: 'Search recipes' })).toBeVisible();
		expect(styles.length).toBeGreaterThan(0);
		expect(styles.filter((path, i) => inside.includes(path) || styles.indexOf(path) !== i)).toEqual(
			[]
		);
	}
);

test.describe('a button pressed before the scripts are there', () => {
	const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

	/** Opens a page and presses something while all its scripts are on hold. They come afterwards. */
	async function pressEarly(page: Page, path: string, press: () => Promise<void>) {
		let release!: () => void;
		const held = new Promise<void>((done) => (release = done));
		await page.route(/\.js$/, async (route) => {
			await held;
			await route.continue();
		});
		const opened = page.goto(path);
		await press();
		release();
		await opened;
	}

	test('works as soon as they are', async ({ page }) => {
		const chooser = page.waitForEvent('filechooser');
		await pressEarly(page, 'tools/merge-pdf', () => button(page, 'Choose files').click());
		await (await chooser).setFiles(pdfFile('early.pdf', await makePdf(['1'])));
		await expect(page.getByText('early.pdf')).toBeVisible();
	});

	test('does nothing if it means something else by then', async ({ page }) => {
		await page.addInitScript(() =>
			localStorage.setItem('tiffin:stats', JSON.stringify({ pinnedTools: ['pdf.merge'] }))
		);
		// The page comes from the server without the pin.
		await pressEarly(page, 'tools/merge-pdf', async () => {
			await openToolMenu(page);
			await button(page, 'Pin to home').click();
		});
		await expect(button(page, 'Unpin from home')).toBeVisible();
	});

	test('downloads every pack in Settings, though their list comes later', async ({ page }) => {
		await pressEarly(page, 'settings', () =>
			button(page, 'Download tools and required packs').click()
		);
		await expect(
			page.getByRole('list', { name: 'Required packs' }).getByRole('button', { name: 'Cancel' })
		).toBeVisible();
	});
});

test(
	'starts and navigates offline after the first visit',
	BASE_SMOKE,
	async ({ page, context, browserName, isMobile }) => {
		test.skip(browserName !== 'chromium', 'Playwright controls service workers in Chromium only');
		const downloads: string[] = [];
		context.on('request', (req) => {
			if (req.serviceWorker()) downloads.push(new URL(req.url()).pathname);
		});
		await page.goto('./');
		// Go offline as soon as the install is ready, without an online reload to fill cache gaps.
		await page.evaluate(async () => {
			await navigator.serviceWorker.ready;
		});
		await page.waitForFunction(() => !!navigator.serviceWorker.controller);
		expect(
			downloads.filter((p) => /\/_app\/immutable\/pages-[a-f0-9]+\.bin$/.test(p))
		).toHaveLength(1);
		expect(downloads.filter((p) => /\/(__data\.json|tools\/[^/]+)$/.test(p))).toEqual([]);
		expect(downloads.filter((p) => /\/(?:tiffin-preview\.png|previews\/)/.test(p))).toEqual([]);

		// Pages never opened before come from what the first visit saved: every page and the code it loads.
		await offline(page);
		await checkPackedPages(page);
		const data = await page.evaluate(async () => {
			const res = await fetch('tools/merge-pdf/__data.json');
			return { type: res.headers.get('content-type'), body: await res.text() };
		});
		expect(data.type).toContain('application/json');
		expect(data.body).toBe(readFileSync('build/tools/merge-pdf/__data.json', 'utf8'));
		await page.goto('tools');
		await expect(page.locator('h1')).toBeVisible();
		await expect
			.poll(() =>
				page
					.locator('a.tile .symbol svg')
					.first()
					.evaluate((el: SVGSVGElement) => el.getBBox().width)
			)
			.toBeGreaterThan(0);
		const doc = await page.goto('tools/merge-pdf');
		expect(doc?.headers()['content-type']).toContain('text/html');
		expect(doc?.headers()['cache-control']).toBe('public, no-cache');
		expect(await doc?.text()).toBe(saved('build/tools/merge-pdf.html'));
		await expect(page.locator('h1')).toHaveText('Merge PDF');
		const styles = await page.evaluate(() =>
			[...document.styleSheets].filter((s) => s.href).map((s) => s.cssRules.length)
		);
		expect(styles.length).toBeGreaterThan(5);
		expect(styles).not.toContain(0);
		// In-app navigation fetches the next page's code and data, from the cache too. Phones
		// navigate with the tab bar, larger screens with the header.
		await page
			.getByRole('navigation', { name: isMobile ? 'Quick links' : 'Main' })
			.getByRole('link', { name: 'Recipes' })
			.click();
		await expect(page).toHaveURL(/\/recipes$/);
		await expect(page.locator('h1')).toBeVisible();
		await page.getByRole('searchbox', { name: 'Search recipes' }).fill('study notes');
		await expect(page.getByRole('link', { name: /Scan → searchable PDF/ })).toBeVisible();
		await page.keyboard.press('ControlOrMeta+k');
		const search = page.getByRole('dialog').getByRole('combobox');
		await search.fill('clean csv to json');
		await search.press('Enter');
		await expect(page).toHaveURL(/\/recipes\/csv-to-api-json$/);
		await page.goto('settings');
		await expect(
			page.getByRole('switch', { name: /Download tool code in the background/ })
		).toBeVisible();
		await expect(page.getByTestId('tool-files')).toContainText(/to download/);
		await context.setOffline(false);
	}
);

test(
	'a tool keeps working offline once it has been used',
	BASE_SMOKE,
	async ({ page, context, browserName }) => {
		test.skip(browserName !== 'chromium', 'Playwright controls service workers in Chromium only');
		await page.goto('tools/merge-pdf');
		await controlled(page);
		await mergeTwoPdfs(page);

		await offline(page);
		await page.reload();
		await mergeTwoPdfs(page);
		await context.setOffline(false);
	}
);

test(
	'applicant tools and saved requirements reopen with only the offline cache',
	{ tag: '@base' },
	async ({ page, context, browserName }) => {
		test.skip(browserName !== 'chromium', 'Playwright controls service workers in Chromium only');
		await page.goto('./');
		await controlled(page);
		async function read() {
			await page.goto('tools/resume-readability-checker');
			await page.getByRole('button', { name: 'Readable example' }).click();
			await expect(page.getByRole('img', { name: 'Rendered PDF page 1' })).toBeVisible();
			await expect(page.getByRole('button', { name: 'Download text' })).toBeEnabled();
		}
		async function check() {
			await page.getByRole('button', { name: /example mismatch/ }).click();
			await page.getByRole('button', { name: 'Preview fix' }).click();
			await page.getByRole('button', { name: /Apply copy/ }).click();
			await expect(page.getByRole('button', { name: 'Download copy' })).toBeVisible();
		}
		await read();
		await page.goto('tools/application-file-checker');
		await check();
		await page.getByRole('button', { name: 'Save on this device' }).click();
		await offline(page);
		await page.goto('./');
		await page.getByRole('link', { name: /GATE 2027.*Handwritten signature/ }).click();
		await expect(page.getByLabel('Form or example')).toHaveValue('gate-2027');
		await check();
		await read();
		await context.setOffline(false);
	}
);

test(
	'everyday, writing and inspection tools reopen with only the offline cache',
	{ tag: '@base' },
	async ({ page, context, browserName }) => {
		test.skip(browserName !== 'chromium', 'Playwright controls service workers in Chromium only');
		const example = () => page.getByRole('button', { name: 'Try a sample', exact: true }).click();
		const answer = page.locator('.answer');
		const tools: Record<string, () => Promise<void>> = {
			'land-area-converter': () => expect(answer).toHaveText('0.625 Acre'),
			'paint-and-tile-estimator': async () => {
				await example();
				await expect(answer).toHaveText('Cans: 3');
			},
			'meeting-time-planner': () => expect(page.getByRole('table')).toBeVisible(),
			'keyboard-tester': () => expect(page.locator('[data-code="KeyA"]')).toBeVisible(),
			'screen-test': () => expect(page.getByRole('button', { name: 'Touch check' })).toBeVisible(),
			'email-signature-maker': async () => {
				await example();
				await expect(page.getByRole('region', { name: 'Preview' })).toContainText('Asha Rao');
			},
			'curl-to-code': async () => {
				await example();
				await expect(page.locator('pre')).toContainText('await fetch(');
			},
			'har-cleaner': async () => {
				await example();
				await expect(page.getByText(/^Values removed: 14/)).toBeVisible();
			},
			'ssl-certificate-decoder': async () => {
				await example();
				await expect(page.getByRole('region', { name: 'Chain' })).toBeVisible();
			},
			'private-notepad': async () => {
				const note = page.getByLabel('Your note', { exact: true });
				// On a phone, a saved note waits in the list instead of opening by itself.
				const saved = page.getByRole('button', { name: /^Kept offline/ });
				await expect(note.or(saved).first()).toBeVisible();
				if (!(await note.isVisible())) await saved.click();
				if (!(await note.inputValue())) await note.fill('Kept offline');
				await expect(note).toHaveValue('Kept offline');
				await expect(page.getByText('Saved in this browser')).toBeVisible();
			},
			'grammar-checker': async () => {
				await example();
				const suggestions = page.getByRole('region', { name: 'Suggestions' }).getByRole('listitem');
				const download = page.getByRole('button', { name: 'Download and check' });
				await expect(suggestions.first().or(download)).toBeVisible({ timeout: 90_000 });
				if (await download.isVisible()) await download.click();
				await expect(suggestions.first()).toBeVisible({ timeout: 90_000 });
			}
		};
		await page.goto('./');
		await controlled(page);
		for (const [slug, use] of Object.entries(tools)) {
			await page.goto(`tools/${slug}`);
			await use();
		}
		await offline(page);
		for (const [slug, use] of Object.entries(tools)) {
			await page.goto(`tools/${slug}`);
			await use();
		}
		await context.setOffline(false);
	}
);

test(
	'the Hindi checklist and its PDF example restart offline without downloading other languages',
	{ tag: '@base' },
	async ({ page, context, browserName }) => {
		test.skip(browserName !== 'chromium', 'Playwright controls service workers in Chromium only');
		const languages = new Set<string>();
		context.on('request', (req) => {
			const match = /\/assets\/(keys|[a-z]{2}(?:-[A-Z]{2})?)\.[^.]+\.json$/.exec(req.url());
			if (match?.[1]) languages.add(match[1]);
		});
		await page.goto('tools/merge-pdf');
		await page.waitForFunction(() => !!navigator.serviceWorker.controller);
		expect([...languages]).toEqual([]);
		await page.goto('hi/tools/application-file-checker');
		async function useExample() {
			await expect(page.locator('h1')).toHaveText('आवेदन की फ़ाइलें जाँचें');
			await page.getByRole('button', { name: /नमूना PDF.*200 KB/ }).click();
			await page.getByRole('button', { name: 'छोटी की गई कॉपी देखें' }).click();
			await page.getByRole('button', { name: 'कॉपी लागू करें और दोबारा जाँचें' }).click();
			await expect(page.getByRole('button', { name: 'कॉपी डाउनलोड करें' })).toBeVisible();
		}
		await useExample();
		expect([...languages].sort()).toEqual(['hi', 'keys']);
		await offline(page);
		await page.reload();
		await expect(page.locator('html')).toHaveAttribute('lang', 'hi');
		await useExample();
		await page.locator('main a[hreflang=en]').click();
		await expect(page.locator('h1')).toHaveText('Application file checker');
		await expect(page.getByRole('button', { name: 'Download copy' })).toBeVisible();
		await context.setOffline(false);
	}
);

/** Answers as an earlier version's service worker does until the visitor refreshes: with the page data it saved. */
const OLD_WORKER = `
addEventListener('install', () => skipWaiting());
addEventListener('activate', (event) => event.waitUntil(clients.claim()));
addEventListener('fetch', (event) => {
	if (!new URL(event.request.url).pathname.endsWith('/__data.json')) return;
	const nodes = [null, { type: 'data', data: [{}], uses: {} }];
	const headers = { 'Content-Type': 'application/json' };
	event.respondWith(new Response(JSON.stringify({ type: 'data', nodes }), { headers }));
});`;

test(
	'a page newer than the service worker in control still opens the others',
	{ tag: '@base' },
	async ({ page, context, browserName, isMobile }) => {
		test.skip(browserName !== 'chromium', 'Playwright controls service workers in Chromium only');
		await context.route('**/service-worker.js', (route) =>
			route.fulfill({ contentType: 'text/javascript', body: OLD_WORKER })
		);
		await page.goto('tools/pdf');
		await page.waitForFunction(() => !!navigator.serviceWorker.controller);
		// As SvelteKit would ask for it. A Request isn't changed to ask for this version's.
		const answer = await page.evaluate(async () =>
			(await fetch(new Request('merge-pdf/__data.json'))).text()
		);
		expect(answer).toContain('"data":[{}]');
		await page
			.getByRole('main')
			.getByRole('link', { name: /^Merge PDF/ })
			.first()
			.click();
		await expect(page.locator('h1')).toHaveText('Merge PDF');
		await expect(page.locator('main input[type=file]').first()).toBeAttached();
		const nav = page.getByRole('navigation', { name: isMobile ? 'Quick links' : 'Main' });
		await nav.getByRole('link', { name: 'Tools', exact: true }).click();
		await expect(page.locator('h1')).toHaveText('All tools');
		const pdf = page.getByRole('region', { name: 'PDF', exact: true });
		await expect(pdf.getByRole('link', { name: /^Split PDF/ })).toBeVisible();
		await page.getByRole('link', { name: /home$/ }).click();
		const goals = page.getByRole('region', { name: 'What do you want to do?' });
		await expect(goals.getByRole('link').first()).toBeVisible();
	}
);

test('creator and print downloads work after use with only the offline cache', async ({
	page,
	context,
	browserName
}) => {
	test.skip(browserName !== 'chromium', 'Playwright controls service workers in Chromium only');
	await page.goto('./');
	await controlled(page);
	await page.goto('tools/gradient-generator');
	await expect(page.getByRole('button', { name: 'Download PNG' })).toBeEnabled();
	const source = pdfFile('zine.pdf', await makePdf(['Cover', 'Inside']));
	async function book() {
		// Opening the same address again is like a refresh: it would bring the first one back.
		await page.goto('tools');
		await page.goto('tools/pdf-booklet-maker');
		await page.locator('input[type=file]').first().setInputFiles(source);
		await page.getByRole('button', { name: 'PDF booklet maker', exact: true }).click();
		await expect(page.getByRole('button', { name: 'Download', exact: true })).toBeVisible();
	}
	await book();
	await offline(page);
	await book();
	await page.goto('tools/gradient-generator');
	const [png] = await Promise.all([
		page.waitForEvent('download'),
		page.getByRole('button', { name: 'Download PNG' }).click()
	]);
	expect(pngSize(await downloaded(png))).toEqual({ width: 1200, height: 630 });
	await context.setOffline(false);
});

test('a pack host switch reuses offline downloads without replacing newer copies', async ({
	page,
	context,
	browserName
}) => {
	const from = packsUrl === R2_PACKS ? AZURE_PACKS : R2_PACKS;
	test.skip(
		!!external || browserName !== 'chromium' || ![R2_PACKS, AZURE_PACKS].includes(packsUrl),
		'local production builds with service worker control'
	);
	// Seed the previous installation before the app starts its service worker.
	const seed = await context.newPage();
	await seed.goto('robots.txt');
	const model = 'models/example/abcd1234/model.onnx';
	const office = 'libreoffice/example/soffice.wasm.00';
	const args = { cache: PACK_CACHE, from, to: packsUrl, model, office };
	await seed.evaluate(async ({ cache, from, to, model, office }) => {
		const saved = await caches.open(cache);
		await saved.put(from + model, new Response('old'));
		await saved.put(to + model, new Response('new'));
		await saved.put(
			from + office,
			new Response('chunk', { headers: { 'X-Tiffin-SHA256': 'pin' } })
		);
	}, args);
	await seed.close();
	await page.goto('./');
	await page.waitForFunction(() => !!navigator.serviceWorker.controller);
	await offline(page);
	const result = await page.evaluate(async ({ cache, from, to, model, office }) => {
		const saved = await caches.open(cache);
		const chunk = await fetch(to + office);
		return {
			previous: (await saved.keys()).filter((key) => key.url.startsWith(from)).length,
			chunk: await chunk.text(),
			pin: chunk.headers.get('X-Tiffin-SHA256'),
			model: await (await fetch(to + model)).text()
		};
	}, args);
	expect(result).toEqual({ previous: 0, chunk: 'chunk', pin: 'pin', model: 'new' });
	await context.setOffline(false);
});

test('Settings distinguishes saved tool code from required and optional packs', async ({
	page,
	context,
	browserName
}) => {
	test.skip(browserName !== 'chromium', 'Playwright controls service workers in Chromium only');
	test.setTimeout(90_000);
	await page.goto('settings');
	await controlled(page);
	const section = page.getByRole('region', { name: 'Offline', exact: true });
	await expect(section).toContainText(/Browser storage used by Tiffin: ≈ .+ · Limit: .+/);
	const row = page.getByTestId('tool-files');
	await expect(row).toContainText(/of \d+ code files saved · ≈ .+ to download/);
	await expect(row.getByRole('button', { name: 'Download all tool code' })).toBeVisible();
	await expect(
		section.getByRole('button', { name: 'Download tools and required packs' })
	).toHaveAccessibleDescription(/Total left to download: ≈ .+ Includes any remaining tool code/);
	const total = section.getByText(/^Total left to download:/);
	const withCode = await total.innerText();
	await expect(section.getByRole('list', { name: 'Required packs' })).toContainText('AI runtime');
	const extras = section.getByRole('list', { name: 'Optional packs' });
	await expect(extras).toContainText('Office engine');
	await expect(extras).toContainText('Hindi voices');

	// Using one studio saves part of the code, not the engines or models.
	await page.goto('tools/json-studio');
	await expect(page.locator('#json-in')).toBeVisible();
	await page.goto('settings');
	await row.getByRole('button', { name: 'Download remaining code' }).click();
	await expect(row.getByText('All tool code saved', { exact: true })).toBeVisible({
		timeout: 60_000
	});
	await expect(row).not.toContainText('to download');
	await expect(section.getByRole('button', { name: 'Download required packs' })).toBeEnabled();
	await expect(total).toBeVisible();
	await expect(total).not.toHaveText(withCode);
	await expect(extras.getByText('Offline', { exact: true })).toHaveCount(0);

	// A tool never used before, offline.
	await offline(page);
	await page.goto('tools/merge-pdf');
	await mergeTwoPdfs(page);
	await context.setOffline(false);
});

test('fast Wi-Fi downloads all tools only after explicit consent, not the old default', async ({
	page,
	browserName
}) => {
	test.skip(browserName !== 'chromium', 'Playwright controls service workers in Chromium only');
	test.setTimeout(90_000);
	await page.addInitScript(() => {
		Object.defineProperty(Navigator.prototype, 'connection', {
			get: () => ({ effectiveType: '4g', type: 'wifi', saveData: false })
		});
	});
	await page.goto('settings');
	const row = page.getByTestId('tool-files');
	const wifi = page.getByRole('switch', { name: /Download tool code in the background/ });
	await expect(wifi).not.toBeChecked();
	// Older versions saved the default true whenever someone changed an unrelated preference.
	await page.evaluate(() => {
		localStorage.setItem('tiffin:prefs', JSON.stringify({ autoOffline: true, calm: true }));
	});
	await controlled(page);
	await expect(page.getByRole('switch', { name: /Calm mode/ })).toBeChecked();
	await expect(wifi).not.toBeChecked();
	// A background download would start 5 seconds after registration on this return visit.
	await expect(row).toContainText(/to download/, { timeout: 30_000 });
	await page.waitForTimeout(8000);
	await expect(row).toContainText(/to download/);
	await expect(
		row.getByRole('button', { name: /^Download (all tool|remaining) code$/ })
	).toBeVisible();

	await page.locator('label').filter({ has: wifi }).click();
	await expect(wifi).toBeChecked();
	await page.reload();
	await expect(wifi).toBeChecked();
	await expect(row.getByText('All tool code saved', { exact: true })).toBeVisible({
		timeout: 60_000
	});
});

/** Reads a line of text with Image to text (OCR) on the current page. */
async function readText(page: Page) {
	await page
		.locator('input[type=file]')
		.first()
		.setInputFiles([pngFile('note.png', await textImage(page, 'HELLO TIFFIN 2025'))]);
	await page.getByRole('button', { name: 'Image to text (OCR)', exact: true }).click();
	await expect(page.getByRole('region', { name: 'Results' })).toContainText(/HELLO\s+TIFFIN/i, {
		timeout: 120_000
	});
}

/** Starts each worker script and waits a moment: the browser fires 'error' if it refuses one. */
function startWorkers(page: Page, scripts: [url: string, type: WorkerType][]) {
	return page.evaluate(
		(scripts) =>
			Promise.all(
				scripts.map(
					([url, type]) =>
						new Promise<string>((resolve) => {
							const worker = new Worker(url, { type });
							const done = (result: string) => {
								worker.terminate();
								resolve(result);
							};
							worker.addEventListener('error', () => done(`refused ${url}`));
							setTimeout(() => done('started'), 2000);
						})
				)
			),
		scripts
	);
}

// Azure Static Web Apps answers a revalidation with a bare 304: no headers at all (serve.mjs does the same).
// WebKit then refused vendored worker scripts for their missing COEP, so OCR, speech and other engines broke
// for returning visitors. Vendored files now never need revalidating (vendor.config.js).
test.describe('a returning visitor, whose browser has the files cached', () => {
	test('reads text again after a reload, with the page still cross-origin isolated @smoke', async ({
		page,
		isMobile
	}) => {
		test.setTimeout(300_000);
		await page.goto('tools/image-to-text-ocr');
		await readText(page);
		await page.evaluate(async () => {
			await navigator.serviceWorker.ready;
		});
		// Otherwise the text is still there afterwards, in windows that can store it.
		await page.getByRole('button', { name: 'Clear', exact: true }).click();
		await page.reload();
		await expect(page.locator('html')).toHaveAttribute('data-ready', 'true');
		expect(await page.evaluate(() => crossOriginIsolated)).toBe(hostHeaders);
		await readText(page);
		await page
			.getByRole('navigation', { name: isMobile ? 'Quick links' : 'Main' })
			.getByRole('link', { name: 'Tools' })
			.click();
		await expect(page).toHaveURL(/\/tools$/);
		expect(await page.evaluate(() => crossOriginIsolated)).toBe(hostHeaders);
	});

	test.describe('without a service worker', () => {
		test.use({ serviceWorkers: 'block' });

		test('vendored worker scripts still start after a reload @smoke', async ({ page }) => {
			const scripts: [string, WorkerType][] = [
				[vendorFile('vendor/tesseract/worker.min.js'), 'classic'],
				[vendorFile('vendor/phonemizer/worker.js'), 'module']
			];
			await page.goto('tools');
			expect(await startWorkers(page, scripts)).toEqual(['started', 'started']);
			await page.reload();
			// The app's Trusted Types default policy, which lets pages create workers, comes with hydration.
			await page.locator('html[data-ready]').waitFor({ state: 'attached' });
			expect(await page.evaluate(() => crossOriginIsolated)).toBe(hostHeaders);
			expect(await startWorkers(page, scripts)).toEqual(['started', 'started']);
		});
	});
});

test(
	'pages served by the service worker carry the security policy',
	BASE_SMOKE,
	async ({ page, browserName }) => {
		test.skip(browserName !== 'chromium', 'Playwright controls service workers in Chromium only');
		await page.goto('./');
		await page.evaluate(async () => {
			await navigator.serviceWorker.ready;
		});
		const res = await page.goto('privacy');
		expect(res?.fromServiceWorker()).toBe(true);
		// The host's own headers pass through untouched. Where it sends none, the worker adds them all but
		// cross-origin isolation (COOP/COEP), which only the host can provide consistently.
		const h = res!.headers();
		for (const [name, value] of Object.entries(securityHeaders(connectOrigins))) {
			const expected = hostHeaders || !/^cross-origin-/i.test(name) ? value : undefined;
			expect(h[name.toLowerCase()], `${name} (${hostHeaders ? 'from the host' : 'added'})`).toBe(
				expected
			);
		}
		expect(await page.evaluate(() => crossOriginIsolated)).toBe(hostHeaders);
	}
);

test(
	'an engine downloads for offline use, passes its integrity check and runs from there',
	BASE_SMOKE,
	async ({ page, browserName }) => {
		test.skip(browserName !== 'chromium', 'exercised once, in Chromium');
		test.setTimeout(240_000);
		await page.goto('settings');
		const pack = page.getByRole('listitem').filter({ hasText: 'Text recognition (OCR)' });
		await pack.getByRole('button', { name: 'Download', exact: true }).click();
		// Each file is checked against the SHA-256 in the vendor manifest before it's kept.
		await expect(pack.getByText('Offline', { exact: true })).toBeVisible({ timeout: 150_000 });
		await expect(pack.locator('.err')).toHaveCount(0);
		// The service worker serves the engine from that copy, kept with the host's headers: a worker script
		// without its Cross-Origin-Embedder-Policy doesn't start on an isolated page.
		await page.evaluate(async () => {
			await navigator.serviceWorker.ready;
		});
		await page.goto('tools/image-to-text-ocr');
		await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
		await readText(page);
	}
);

for (const path of [
	'',
	'tools',
	'tools/office',
	'tools/merge-pdf',
	'tools/compress-image',
	'tools/diff-checker',
	'tools/browser-compatibility-preview',
	'tools/application-file-checker',
	'es/tools/application-file-checker',
	'hi/tools/compress-pdf',
	'tools/resume-readability-checker',
	'tools/json-studio',
	'tools/word-counter',
	'tools/pdf-to-word',
	'tools/passport-photo-maker',
	'tools/watermark-images',
	'tools/compress-video',
	'tools/screen-camera-recorder',
	'tools/markdown-editor',
	'recipes',
	'recipes/new',
	'recipes/email-ready-pdf',
	'privacy',
	'settings'
]) {
	test(`/${path} has no detectable accessibility violations`, async ({ page }) => {
		await page.goto(path || './');
		await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
		const dark = await new AxeBuilder({ page })
			.withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
			.analyze();
		// Only colours differ in the other theme. No transition may be under way when they are read.
		await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' });
		await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
		const light = await new AxeBuilder({ page }).withRules(['color-contrast']).analyze();
		expect(
			[...dark.violations, ...light.violations].map(
				(v) => `${v.id}: ${v.nodes.length} × ${v.help} — ${v.nodes[0]?.target.join(' ')}`
			)
		).toEqual([]);
	});
}

test('the open command palette has no detectable accessibility violations', async ({ page }) => {
	await page.goto('./');
	await page.keyboard.press('ControlOrMeta+k');
	const input = page.getByRole('combobox');
	const scan = async () =>
		(
			await new AxeBuilder({ page })
				.include('dialog.palette')
				.withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
				.analyze()
		).violations.map(
			(v) => `${v.id}: ${v.nodes.length} × ${v.help} — ${v.nodes[0]?.target.join(' ')}`
		);
	await input.fill('pdf');
	await expect(page.getByRole('option', { name: /Merge PDF/ })).toBeVisible();
	for (const name of [/^OCR PDF/, /^PDF booklet maker/, /^PDF pages per sheet/])
		await expect(page.getByRole('option', { name })).toBeVisible();
	expect(await scan()).toEqual([]);
	await input.press('ArrowUp');
	await expect(page.getByRole('option', { selected: true })).toBeInViewport();
	await input.press('ArrowDown');
	await expect(page.getByRole('option', { name: /^Merge PDF/, selected: true })).toBeInViewport();
	await input.fill('no such tool here');
	await expect(page.getByRole('status').filter({ hasText: 'No matches' })).toBeVisible();
	expect(await scan()).toEqual([]);
});

test('drop-downs are as tall as the other fields, in Safari too', async ({ page }) => {
	await page.goto('tools/compress-image');
	// Safari draws a native drop-down at its own small size, whatever its CSS height.
	const box = await page.locator('select.input').first().boundingBox();
	expect(box?.height).toBeGreaterThanOrEqual(44);
});

test('a tool starts with its file, then its own action leads and the keyboard stays put', async ({
	page,
	isMobile
}) => {
	await page.goto('tools/photo-editor');
	const lead = page.locator('main .btn.primary');
	const zone = page.getByRole('region', { name: 'Add a photo' });
	if (!isMobile) await expect(zone).toContainText('Drop here or paste with');
	await expect(lead).toHaveText(['Choose files']);
	const [chooser] = await Promise.all([page.waitForEvent('filechooser'), lead.press('Enter')]);
	await chooser.setFiles(pngFile('flower.png', makePng(64, 48)));
	await expect(page.getByText('flower.png · 64 × 48 px')).toBeVisible();
	await expect(lead).toHaveText(['Download PNG']);
	await expect(page.getByRole('button', { name: 'Replace photo' })).toBeFocused();
	await page.getByRole('button', { name: 'Clear photo' }).press('Enter');
	await expect(lead).toHaveText(['Choose files']);
	await expect(lead).toBeFocused();
});

type Upload = ReturnType<typeof pdfFile>;

async function chooseByKeyboard(button: Locator, files: Upload[]): Promise<void> {
	const [chooser] = await Promise.all([
		button.page().waitForEvent('filechooser'),
		button.press('Enter')
	]);
	await chooser.setFiles(files);
}

test('the keyboard follows a file as it opens, and goes back to the file button after “Clear”', async ({
	page
}) => {
	const button = (name: string) => page.getByRole('button', { name, exact: true });
	const choose = (name: string, file: Upload) => chooseByKeyboard(button(name), [file]);
	// While a PDF opens, the first button is “Cancel”, which goes away again.
	await page.goto('tools/pdf-inspector');
	await choose('Choose PDF', pdfFile('rose.pdf', await makePdf(['Rose'])));
	await expect(button('Replace PDF')).toBeFocused();
	await button('Clear').press('Enter');
	await expect(button('Choose PDF')).toBeFocused();
	// “Clear” is outside the drop area here, and goes away with what it cleared.
	await page.goto('tools/text-redactor');
	await choose('Choose files', {
		name: 'note.txt',
		mimeType: 'text/plain',
		buffer: Buffer.from('rose@example.invalid')
	});
	await expect(page.getByLabel('Original text')).toHaveValue('rose@example.invalid');
	await expect(button('Choose files')).toBeFocused();
	await button('Clear').press('Enter');
	await expect(button('Choose files')).toBeFocused();
	// The drop area itself makes way for the table.
	await page.goto('tools/csv-studio');
	await choose('Choose files', {
		name: 'roses.csv',
		mimeType: 'text/csv',
		buffer: Buffer.from('name,count\nrose,3')
	});
	await expect(button('Profile')).toBeFocused();
	await button('Close file').press('Enter');
	await expect(button('Choose files')).toBeFocused();
});

test('in ordinary tools and recipes, the keyboard stays with the files', async ({ page }) => {
	const button = (name: string) => page.getByRole('button', { name, exact: true });
	const image = (name: string) => pngFile(name, makePng(64, 48));
	const text = (name: string) => ({
		name,
		mimeType: 'text/plain',
		buffer: Buffer.from('rose\nlily')
	});
	const count = page.getByRole('region', { name: 'Input files' }).locator('header strong');

	await page.goto('tools/compress-image');
	await chooseByKeyboard(button('Choose files'), [image('rose.png'), image('lily.png')]);
	await expect(count).toBeFocused();
	await button('Remove rose.png').press('Enter');
	await expect(count).toHaveText(/1 file/);
	await expect(count).toBeFocused();
	await button('Remove lily.png').press('Enter');
	await expect(button('Choose files')).toBeFocused();
	await chooseByKeyboard(button('Choose files'), [image('rose.png')]);
	await button('Clear').press('Enter');
	await expect(button('Choose files')).toBeFocused();

	await page.goto('tools/images-to-pdf');
	await chooseByKeyboard(button('Choose files'), ['a.png', 'b.png', 'c.png'].map(image));
	await button('Move c.png up').press('Enter');
	await expect(button('Move c.png up')).toBeFocused();
	await page.keyboard.press('Enter');
	// It's the first one now, so it can only go down.
	await expect(button('Move c.png down')).toBeFocused();

	await page.goto('tools/clean-sort-text');
	const typed = page.getByRole('textbox', { name: 'Your text' });
	await typed.fill('rose');
	await button('Clear').press('Enter');
	await expect(typed).toBeFocused();
	await chooseByKeyboard(button('Choose files'), [text('roses.txt')]);
	await expect(count).toBeFocused();
	await button('Clear').press('Enter');
	await expect(button('Choose files')).toBeFocused();

	await page.goto('recipes/privacy-clean-photos');
	await chooseByKeyboard(button('Choose files'), [image('rose.png')]);
	await expect(count).toBeFocused();
	await button('Clear').press('Enter');
	await expect(button('Choose files')).toBeFocused();

	await page.goto('tools/flashcards');
	await button('Try a sample').press('Enter');
	await expect(button('Clear cards')).toBeFocused();
	await page.keyboard.press('Enter');
	await expect(button('Try a sample')).toBeFocused();

	// Without a keyboard, nothing moves.
	await page.goto('tools/compress-image');
	await page.locator('main .drop input[type=file]').setInputFiles(image('rose.png'));
	await expect(count).toBeVisible();
	await expect(count).not.toBeFocused();
});

test('while a tool needs another file, adding it is the main step', async ({ page }) => {
	const image = pngFile('flower.png', makePng(64, 48));
	const csv = { name: 'roses.csv', mimeType: 'text/csv', buffer: Buffer.from('name\nrose') };
	const broken = { name: 'broken.har', mimeType: 'application/json', buffer: Buffer.from('{') };
	for (const [slug, file, name] of [
		['duplicate-file-finder', image, 'Add files'],
		['images-to-gif', image, 'Choose files'],
		['merge-spreadsheets', csv, 'Choose files'],
		['har-cleaner', broken, 'Choose files']
	] as const) {
		await page.goto(`tools/${slug}`);
		await page.locator('main .drop input[type=file]').setInputFiles(file);
		await expect(page.locator('main .drop.compact')).toBeVisible();
		await expect(page.locator('main .btn.primary:enabled')).toHaveText([name]);
	}
});

test.describe('on a touch screen', () => {
	test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });

	test('a first step says what to add, never to drop it, and its button is in reach', async ({
		page
	}) => {
		for (const [path, name] of [
			['tools/fill-sign-pdf', 'Add a PDF'],
			['tools/photo-editor', 'Add a photo'],
			['tools/csv-validator', 'Add a CSV or TSV file'],
			['tools/silence-trimmer', 'Add a recording'],
			['tools/video-speed-editor', 'Add a video']
		] as const) {
			await page.goto(path);
			const zone = page.getByRole('region', { name });
			await inReach(zone.getByRole('button', { name: /^Choose/ }));
			expect(await zone.innerText(), path).not.toMatch(/drop/i);
		}
	});

	test('the header, breadcrumbs, options and FAQ are 44 px targets', async ({ page }) => {
		const small: string[] = [];
		for (const path of ['tools/compress-image', 'tools/encrypt-files']) {
			await page.goto(path);
			const more = page.getByRole('button', { name: /^More options/ });
			if (await more.isVisible()) await more.click();
			small.push(
				...(await page.evaluate(() =>
					[
						...document.querySelectorAll(
							'header a, header button, .crumbs a, .options button, .options select, .options input:not([type=checkbox], [type=radio]), .faq summary'
						)
					]
						.map((el) => ({ el, r: el.getBoundingClientRect() }))
						.filter(({ r }) => r.width > 1 && r.height > 1 && Math.min(r.width, r.height) < 43.5)
						.map(
							({ el, r }) =>
								`${location.pathname} ${el.tagName.toLowerCase()}.${el.className} “${el.textContent?.trim().slice(0, 30)}” ${Math.round(r.width)}×${Math.round(r.height)}`
						)
				))
			);
		}
		expect(small).toEqual([]);
	});
});
