import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { CODE_CACHE } from '../src/lib/cache-names';
import { languages, locales, type Locale } from '../src/lib/i18n/languages';
import { starterGuide } from '../src/routes/recipes/[id]/guides.server';
import { buyMeACoffeeUrl, siteUrl } from '../site.config.js';

const base = { tag: ['@base', '@smoke'] };
const pack = /\/_app\/immutable\/assets\/(keys|[a-z]{2}(?:-[A-Z]{2})?)\.[^.]+\.json$/;
const messages = (locale: Locale) =>
	JSON.parse(readFileSync(`src/lib/i18n/locales/${locale}.json`, 'utf8')) as Record<string, string>;
const picker = (page: Page) => page.getByRole('banner').locator('button[aria-haspopup="dialog"]');

async function choose(page: Page, locale: Locale) {
	await picker(page).press('Enter');
	const dialog = page.getByRole('dialog');
	await dialog.getByRole('button', { name: languages[locale], exact: true }).click();
	await expect(dialog).toBeHidden();
	await expect(page.locator('html')).toHaveAttribute('lang', locale);
}

test.describe('display preferences', () => {
	test.use({ serviceWorkers: 'block' });

	test('every picker choice updates the page without wrapping the header', async ({
		page,
		isMobile
	}) => {
		await page.setViewportSize({ width: isMobile ? 320 : 1440, height: 830 });
		await page.goto('./');
		for (const locale of [...locales.slice(1), 'en'] as const) {
			await choose(page, locale);
			const headline = 'Quick fixes for your files.';
			await expect(page.locator('h1')).toHaveText(
				locale === 'en' ? headline : messages(locale)[headline]!
			);
			await expect(page.locator('html')).toHaveAttribute(
				'dir',
				['ar', 'fa', 'ur'].includes(locale) ? 'rtl' : 'ltr'
			);
			const layout = await page.getByRole('banner').evaluate(async (bar) => {
				await document.fonts.ready;
				const wrapped = [...bar.querySelectorAll('.word, nav a')].filter((el) => {
					const text = document.createRange();
					text.selectNodeContents(el);
					const line = text.getClientRects()[0];
					return line && text.getBoundingClientRect().height > line.height * 1.5;
				});
				return {
					wrapped: wrapped.map((el) => el.textContent),
					overflow: document.documentElement.scrollWidth > innerWidth
				};
			});
			expect(layout, locale).toEqual({ wrapped: [], overflow: false });
		}
	});

	test(
		'keyboard and touch language controls preserve editor state, data and focus',
		base,
		async ({ page }) => {
			const ar = messages('ar');
			const downloads: string[] = [];
			page.on('request', (request) => {
				const locale = pack.exec(request.url())?.[1];
				if (locale) downloads.push(locale);
			});
			await page.goto('tools/json-studio');
			await expect(page.locator('html')).toHaveAttribute('lang', 'en');
			await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
			const editor = page.locator('#json-in');
			const input = '{"Settings":"Tools","name":"{title} <b>kept</b>"}';
			await editor.fill(input);
			await page.getByRole('radio', { name: 'Format', exact: true }).click();
			const canonical = await page.locator('link[rel="canonical"]').getAttribute('href');
			const url = page.url();
			await expect(picker(page)).toHaveAccessibleName(/Interface language.*English/);
			await picker(page).press('Enter');
			const dialog = page.getByRole('dialog', { name: 'Interface language' });
			await expect(dialog.getByRole('button', { pressed: true })).toBeFocused();
			await expect(dialog.locator('button[lang]')).toHaveText(
				locales.map((code) => languages[code])
			);
			await page.keyboard.press('ArrowRight');
			await expect(dialog.getByRole('button', { name: languages['zh-CN'] })).toBeFocused();
			await page.keyboard.press('End');
			await expect(dialog.getByRole('button', { name: 'فارسی' })).toBeFocused();
			await page.keyboard.press('Escape');
			await expect(picker(page)).toBeFocused();
			expect(downloads).toEqual([]);

			await page.setViewportSize({ width: 320, height: 740 });
			await choose(page, 'ar');
			await expect(picker(page)).toBeFocused();
			await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
			await picker(page).press('Enter');
			await page.keyboard.press('ArrowLeft');
			await expect(
				page.getByRole('dialog').getByRole('button', { name: languages.fa })
			).toBeFocused();
			await page.keyboard.press('Escape');
			await expect(page.locator('h1')).toHaveText(ar['JSON Studio']!);
			await expect(page.locator('#how-h')).toHaveText(
				ar['How to use {title}']!.replace('{title}', () => ar['JSON Studio']!)
			);
			await expect(editor).toHaveValue(input);
			await expect(editor).toHaveCSS('direction', 'ltr');
			await expect(page.getByRole('radio', { name: ar.Format!, exact: true })).toBeChecked();
			await expect(page.locator('pre.out')).toContainText('"Settings": "Tools"');
			await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', canonical!);
			expect(page.url()).toBe(url);
			expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
				320
			);
			await page.getByRole('button', { name: ar['Switch to light theme']! }).click();
			await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
			await choose(page, 'en');
			await expect(page.locator('html')).toHaveAttribute('dir', 'ltr');
			await expect(editor).toHaveValue(input);
			expect(downloads.sort()).toEqual(['ar', 'keys']);
		}
	);

	test('Settings and header follow Auto, remember explicit choices and reset in Privacy', async ({
		page
	}) => {
		const de = messages('de');
		await page.goto('./');
		await page.evaluate(() =>
			localStorage.setItem('tiffin:prefs', JSON.stringify({ theme: 'system', calm: true }))
		);
		await page.emulateMedia({ colorScheme: 'light' });
		await page.goto('settings');
		const root = page.locator('html');
		await expect(page.getByRole('radio', { name: 'Auto' })).toBeChecked();
		await expect(root).toHaveAttribute('data-theme', 'light');
		// Check the visible symbol has real geometry, not just a label or an empty SVG.
		const toggle = page.getByRole('button', { name: 'Switch to dark theme' });
		await expect(toggle.locator('svg:visible')).toHaveCount(1);
		const moon = toggle.locator('.lucide-moon use');
		await expect(moon).toHaveAttribute('href', /#moon$/);
		await expect
			.poll(() => moon.evaluate((el: SVGUseElement) => el.getBBox().width))
			.toBeGreaterThan(12);
		await page.emulateMedia({ colorScheme: 'dark' });
		await expect(root).toHaveAttribute('data-theme', 'dark');
		await page.getByRole('button', { name: 'Switch to light theme' }).click();
		await expect(page.getByRole('radio', { name: 'Day' })).toBeChecked();
		await page.getByRole('combobox', { name: 'Interface language' }).selectOption('de');
		await expect(root).toHaveAttribute('lang', 'de');
		await expect(page.getByRole('radio', { name: de.Light!, exact: true })).toBeChecked();
		await page.getByRole('radio', { name: de.Dark!, exact: true }).click();
		await expect(page.getByRole('button', { name: de['Switch to light theme']! })).toBeVisible();
		// Don't interrupt Settings' Cache API reads by destroying the WebKit context mid-load.
		await expect(page.locator('.packs li').first()).toBeVisible();
		await page.reload();
		await expect(root).toHaveAttribute('lang', 'de');
		await expect(root).toHaveAttribute('data-theme', 'dark');
		await expect(root).toHaveAttribute('data-calm', 'true');
		await expect(page.locator('#locale')).toHaveValue('de');
		await expect(page.locator('.packs li').first()).toBeVisible();
		await page.goto('privacy');
		await page.getByRole('button', { name: de['Erase everything']! }).click();
		await expect(root).toHaveAttribute('lang', 'en');
		await expect(page.getByText('Everything erased from this browser')).toBeVisible();
		await expect(root).not.toHaveAttribute('data-calm');
		expect(await page.evaluate(() => localStorage.getItem('tiffin:prefs'))).toBeNull();
		expect(
			await page.evaluate(async (name) => {
				const cache = await caches.open(name);
				return (await cache.keys()).filter((key) => key.url.endsWith('.json')).length;
			}, CODE_CACHE)
		).toBe(0);
	});

	test('the open language picker has no detectable accessibility violations', async ({ page }) => {
		await page.goto('./');
		await choose(page, 'ar');
		await picker(page).click();
		await expect(page.getByRole('dialog')).toBeVisible();
		const scan = await new AxeBuilder({ page })
			.include('dialog[open]')
			.withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
			.analyze();
		expect(scan.violations.map((v) => [v.id, v.nodes[0]?.target])).toEqual([]);
	});

	test('preference changes in another tab preserve active edits, selection and open instructions', async ({
		page,
		context,
		baseURL
	}) => {
		await page.goto('tools/json-studio');
		const editor = page.locator('#json-in');
		const faq = page.locator('.faq details').first();
		await faq.locator('summary').click();
		await editor.fill('{"input":"not saved"}');
		await editor.evaluate((node: HTMLTextAreaElement) => node.setSelectionRange(10, 19));
		const other = await context.newPage();
		await other.goto(baseURL!);
		await other.evaluate(() => {
			localStorage.setItem('tiffin:prefs', '{"language":"ar","theme":"light"}');
		});
		await expect(page.locator('html')).toHaveAttribute('lang', 'ar');
		await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
		await other.close();
		await page.bringToFront();
		await expect(editor).toBeFocused();
		await expect(faq).toHaveAttribute('open', '');
		await expect(editor).toHaveValue('{"input":"not saved"}');
		expect(
			await editor.evaluate((node: HTMLTextAreaElement) => [node.selectionStart, node.selectionEnd])
		).toEqual([10, 19]);
	});

	test('a failed or superseded restore cannot undo an explicit language selection', async ({
		page
	}) => {
		await page.goto('./');
		await page.evaluate(() =>
			localStorage.setItem('tiffin:prefs', '{"language":"de","theme":"light"}')
		);
		await page.route('**/assets/de.*.json', (route) => route.fulfill({ json: {} }));
		await page.goto('settings');
		await expect(page.getByRole('alert')).toContainText('Could not load this language');
		await expect(page.locator('#locale')).toHaveValue('en');
		await choose(page, 'en');
		await page.unroute('**/assets/de.*.json');
		await expect(page.locator('.packs li').first()).toBeVisible();
		await page.reload();
		const saved = () =>
			page.evaluate(
				() =>
					JSON.parse(localStorage.getItem('tiffin:prefs') ?? '{}') as {
						language: string;
						theme: string;
					}
			);
		expect(await saved()).toMatchObject({ language: 'en', theme: 'light' });

		let release: () => void;
		const slow = new Promise<void>((resolve) => (release = resolve));
		await page.route('**/assets/de.*.json', async (route) => {
			await slow;
			await route.continue();
		});
		const loading = page.waitForRequest('**/assets/de.*.json');
		await page.locator('#locale').selectOption('de');
		await loading;
		await choose(page, 'ar');
		release!();
		await page.unrouteAll({ behavior: 'wait' });
		await expect(page.locator('#locale')).toHaveValue('ar');
		expect(await saved()).toMatchObject({ language: 'ar', theme: 'light' });
	});

	test('a mismatched cached index cannot silently swap translations', async ({ page, baseURL }) => {
		await page.goto('tools/merge-pdf');
		// Private WebKit may discard Cache Storage across reloads. Seed it before the first choice.
		const { languages: assets } = JSON.parse(readFileSync('build/_app/offline.json', 'utf8')) as {
			languages: string[];
		};
		const path = assets.find((p) => pack.exec(p)?.[1] === 'keys')!;
		await page.evaluate(
			async ({ name, url }) => {
				const cache = await caches.open(name);
				const index = (await (await fetch(url)).json()) as { names: string[] };
				index.names.reverse();
				await cache.put(url, Response.json(index));
			},
			{ name: CODE_CACHE, url: new URL(path.slice(1), baseURL).href }
		);
		await picker(page).click();
		await page.getByRole('dialog').getByRole('button', { name: languages.de }).click();
		await expect(page.getByRole('alert')).toContainText('Could not load this language');
		await expect(page.locator('h1')).toHaveText('Merge PDF');
		await choose(page, 'de');
		await expect(page.locator('h1')).toHaveText(messages('de')['Merge PDF']!);
	});

	test('blocked preference storage leaves theme and language usable for this tab', async ({
		page
	}) => {
		await page.addInitScript(() => {
			Object.defineProperty(window, 'localStorage', {
				get() {
					throw new DOMException('Unavailable', 'SecurityError');
				}
			});
		});
		await page.goto('tools/merge-pdf');
		await page.getByRole('button', { name: 'Switch to light theme' }).click();
		await choose(page, 'de');
		await expect(page.locator('h1')).toHaveText(messages('de')['Merge PDF']!);
		await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
		await page.reload();
		await expect(page.locator('html')).toHaveAttribute('lang', 'en');
		await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
	});

	test('worker errors, hints and choices retranslate without altering selected names or files', async ({
		page
	}) => {
		const de = messages('de');
		const name = 'Settings {line} $&.json';
		await page.goto('tools/format-json');
		await page
			.locator('input[type=file]')
			.first()
			.setInputFiles({
				name,
				mimeType: 'application/json',
				buffer: Buffer.from('{"a":1,}')
			});
		await page.getByRole('radio', { name: 'Minify' }).click();
		await page.getByRole('button', { name: 'Format JSON', exact: true }).click();
		const error = page.getByRole('main').getByRole('alert');
		await expect(error).toContainText("isn't valid JSON");
		await choose(page, 'de');
		const detail = de["“{name}” isn't valid JSON (line {line}, column {column})."]!.replace(
			'{line}',
			'1'
		)
			.replace('{column}', '8')
			.replace('{name}', () => name);
		await expect(error).toContainText(detail);
		await expect(error).toContainText(de['another key — JSON does not allow trailing commas']!);
		await expect(page.getByRole('radio', { name: de.Minify!, exact: true })).toBeChecked();
		await expect(page.getByRole('list', { name: de['Selected files']! })).toContainText(name);
		await choose(page, 'en');
		await expect(error).toContainText(name);
	});

	test('a rejected selection keeps its limit and mobile panel order across languages', async ({
		page
	}) => {
		const ar = messages('ar');
		await page.setViewportSize({ width: 320, height: 740 });
		await page.goto('tools/images-to-gif');
		const file = { name: 'frame.png', mimeType: 'image/png', buffer: Buffer.from('unused') };
		await page.locator('input[type=file]').setInputFiles(Array.from({ length: 33 }, () => file));
		const error = page.getByRole('main').getByRole('alert');
		await expect(error).toHaveText('Use up to 32 frames. No frames added.');
		await choose(page, 'ar');
		const issue = ar['Use up to {maxGifFrames} frames.']!.replace('{maxGifFrames}', '32');
		await expect(error).toHaveText(ar['{issue} No frames added.']!.replace('{issue}', () => issue));
		const output = page.getByRole('region', { name: ar['GIF output']!, exact: true });
		const sequence = page.getByRole('region', { name: ar['Frame sequence']!, exact: true });
		expect((await output.boundingBox())!.y).toBeLessThan((await sequence.boundingBox())!.y);
	});

	test('Brand Kit keeps public actions and sample controls usable in RTL', async ({ page }) => {
		await page.setViewportSize({ width: 320, height: 740 });
		const ar = messages('ar');
		await page.goto('recipes/brand-kit');
		await choose(page, 'ar');
		await page.getByRole('button', { name: ar['Try a sample logo']! }).click();
		const results = page.getByRole('region', { name: ar.Results!, exact: true });
		await expect(
			results.getByRole('button', { name: ar['Copy public recipe link']! })
		).toBeVisible();
		await expect(results).toContainText(ar['No files or settings included.']!);
		if (buyMeACoffeeUrl)
			await expect(results).toContainText(
				ar['An optional tip helps me fix bugs and keep Tiffin free.']!
			);
		expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
		await page.getByRole('button', { name: ar['Clear sample']! }).click();
		await expect(results).toHaveCount(0);
		await expect(page.getByRole('button', { name: ar['Try a sample logo']! })).toBeEnabled();
	});

	test(
		'public starter guides and related links retranslate without changing canonical paths',
		base,
		async ({ page, baseURL }) => {
			await page.setViewportSize({ width: 320, height: 740 });
			const ar = messages('ar');
			const start = 'meeting-transcript';
			const next = 'auto-caption-video';
			await page.goto(`recipes/${start}`);
			await choose(page, 'ar');
			for (const id of [start, next]) {
				const guide = starterGuide(id);
				const title = ar[guide.title]!;
				const summary = ar[guide.summary]!;
				await expect(page.locator('h1')).toHaveText(title);
				await expect(page).toHaveTitle(`${title} | Tiffin`);
				await expect(page.locator('meta[property="og:description"]')).toHaveAttribute(
					'content',
					summary
				);
				await expect(page.getByText(summary, { exact: true })).toBeVisible();
				await expect(page.getByText(ar[guide.hint]!, { exact: true })).toBeVisible();
				await expect(page.locator('link[rel=canonical]')).toHaveAttribute(
					'href',
					`${siteUrl}/recipes/${id}`
				);
				await expect(page).toHaveURL(`${baseURL}recipes/${id}`);
				expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
				if (id === start) {
					await page
						.getByRole('navigation', { name: ar['Related recipes']! })
						.getByRole('link', { name: ar[starterGuide(next).title]! })
						.click();
				}
			}
			await choose(page, 'en');
			await expect(page.locator('h1')).toHaveText(starterGuide(next).title);
		}
	);

	test(
		'recipe step search follows the active language, accepts English and keeps the draft in RTL',
		base,
		async ({ page, baseURL }) => {
			const ar = messages('ar');
			await page.setViewportSize({ width: 320, height: 740 });
			await page.goto('recipes/new');
			const search = page.getByRole('searchbox');
			const choices = page.locator('#step-options').getByRole('button');
			await choose(page, 'ar');
			await expect(
				page.getByRole('heading', { name: ar['What should happen first?']! })
			).toBeVisible();
			await expect(search).toHaveAccessibleName(ar['Search steps']!);
			await search.fill(ar['Merge PDF']!);
			await expect(choices.first()).toContainText(ar['Merge PDF']!);
			await choose(page, 'en');
			await expect(search).toHaveValue(ar['Merge PDF']!);
			await expect(choices).toHaveCount(0);
			await choose(page, 'ar');
			await search.press('Enter');
			const name = page.getByRole('textbox', { name: ar.Name!, exact: true });
			await expect(name).toHaveValue(ar['Merge PDF']!);
			await name.fill('My draft');
			await page.getByRole('button', { name: ar['Add a step']! }).click();
			await expect(search).toHaveValue('');
			await search.fill('Compress image');
			await expect(page.getByText(ar['No matching steps. Try another search.']!)).toBeVisible();
			await page.getByRole('button', { name: ar['Clear search']! }).click();
			await expect(search).toBeFocused();
			await search.fill('Compress PDF');
			await expect(choices.first()).toContainText(ar['Compress PDF']!);
			await search.fill(ar['Watermark & page numbers']!);
			await expect(choices.first()).toContainText(ar['Watermark & page numbers']!);
			await choices.first().click();
			await expect(page.getByText(ar['Possible output']!)).toBeVisible();
			await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
			expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
			await choose(page, 'en');
			await expect(page.getByRole('textbox', { name: 'Name', exact: true })).toHaveValue(
				'My draft'
			);
			await expect(
				page.getByRole('button', { name: 'Watermark & page numbers', exact: true })
			).toBeVisible();
			await expect(page).toHaveURL(`${baseURL}recipes/new`);
		}
	);

	test(
		'catalogue and command search match both languages and keep canonical destinations',
		base,
		async ({ page }) => {
			const de = messages('de');
			await page.goto('tools');
			const titles = page.locator('a.tile .title');
			const english = await titles.allTextContents();
			expect(english.filter((title) => !Object.hasOwn(de, title))).toEqual([]);
			await choose(page, 'de');
			await expect(titles).toHaveText(english.map((title) => de[title]!));
			const filter = page.getByRole('searchbox');
			const link = page.getByRole('main').locator('a[href$="/tools/ocr-pdf"]');
			await filter.fill(de['OCR PDF']!);
			await expect(link).toContainText(de['OCR PDF']!);
			await choose(page, 'en');
			await expect(link).toHaveCount(0);
			await choose(page, 'de');
			await expect(link).toContainText(de['OCR PDF']!);
			await filter.fill('ocr pdf');
			await expect(link).toBeVisible();
			await page.keyboard.press('ControlOrMeta+k');
			const input = page.getByRole('dialog').getByRole('combobox');
			await input.fill(de['Merge PDF']!);
			await expect(page.getByRole('option').first()).toContainText(de['Merge PDF']!);
			await input.press('Enter');
			await expect(page).toHaveURL(/\/tools\/merge-pdf$/);
			await expect(page.locator('h1')).toHaveText(de['Merge PDF']!);
			await expect(page.getByRole('main')).toContainText(de['Drop two or more PDFs.']!);
		}
	);
});

test(
	'only selected translations are cached and they survive an offline restart',
	base,
	async ({ page, browserName, context }) => {
		test.skip(browserName !== 'chromium', 'Playwright controls service workers in Chromium only');
		const de = messages('de');
		const manifest = JSON.parse(readFileSync('build/_app/offline.json', 'utf8')) as {
			install: string[];
			tools: [string, number, number][];
			languages: string[];
		};
		expect(manifest.languages.map((path) => pack.exec(path)?.[1]).sort()).toEqual(
			['keys', ...locales.filter((code) => code !== 'en')].sort()
		);
		expect(
			[...manifest.install, ...manifest.tools.map(([path]) => path)].filter((p) => pack.test(p))
		).toEqual([]);
		const asset = (code: string) =>
			readFileSync(`build${manifest.languages.find((path) => pack.exec(path)?.[1] === code)}`);
		const index = JSON.parse(asset('keys').toString()) as {
			names: string[];
			hashes: Record<string, string>;
			schema: string;
		};
		const named = new Set(index.names);
		const order = [
			...index.names,
			...Object.keys(de)
				.filter((k) => !named.has(k))
				.sort()
		];
		expect(createHash('sha256').update(JSON.stringify(order)).digest('hex')).toBe(index.schema);
		for (const locale of locales) {
			if (locale === 'en') continue;
			const bytes = asset(locale);
			expect(createHash('sha256').update(bytes).digest('base64')).toBe(index.hashes[locale]);
			const data = JSON.parse(bytes.toString()) as { values: string[] };
			const source = messages(locale);
			expect(data.values, locale).toEqual(order.map((key) => source[key]));
		}
		const requests = new Set<string>();
		context.on('request', (request) => {
			const locale = pack.exec(request.url())?.[1];
			if (locale) requests.add(locale);
		});
		await page.goto('tools/merge-pdf');
		await choose(page, 'de');
		await page.waitForFunction(() => !!navigator.serviceWorker.controller);
		const cdp = await context.newCDPSession(page);
		await cdp.send('Network.clearBrowserCache');
		await cdp.detach();
		await context.setOffline(true);
		await page.reload();
		await expect(page.locator('h1')).toHaveText(de['Merge PDF']!);
		await expect(page.locator('html')).toHaveAttribute('lang', 'de');
		await choose(page, 'en');
		await choose(page, 'de');
		expect([...requests].sort()).toEqual(['de', 'keys']);
		await context.setOffline(false);
	}
);
