import { buyMeACoffeeUrl, siteUrl } from '../site.config.js';
import {
	captureClipboard,
	downloaded,
	expect,
	inReach,
	jpegSize,
	makePdf,
	openMore,
	openToolMenu,
	pdfFile,
	pngFile,
	pngFrom,
	test
} from './fixtures';
import { server } from './hosting';

const support = { name: 'Buy me a coffee', exact: true };
const thanks = /An optional tip helps me fix bugs and keep Tiffin free/;
// Hidden too: it sits under More, and where it must not be offered it must not be there either.
const publicTool = { name: 'Copy public tool link', exact: true, includeHidden: true };
const configured = Number(!!buyMeACoffeeUrl);

// Keep these short visits independent of cache installation and let the test see every request.
test.use({ serviceWorkers: 'block' });

test.describe('home on a phone', () => {
	test.use({ hasTouch: true, viewport: { width: 390, height: 844 }, deviceScaleFactor: 1 });

	test('support fits beside Settings only on home', { tag: '@base' }, async ({ page }) => {
		await page.goto('./');
		await page.evaluate(() => document.fonts.ready);
		const bar = page.getByRole('banner');
		const settings = bar.getByRole('link', { name: 'Settings' });
		const coffee = bar.getByRole('link', support);
		await expect(coffee).toHaveCount(configured);
		if (buyMeACoffeeUrl) {
			await expect(coffee).toHaveAttribute('href', buyMeACoffeeUrl);
			await expect(coffee).toHaveAttribute('referrerpolicy', 'no-referrer');
			await expect(coffee).toHaveAttribute('data-sveltekit-preload-data', 'off');
			await expect(coffee).toHaveAttribute('rel', 'noopener noreferrer');
			await expect(coffee).toHaveAttribute('target', '_blank');
			await expect(coffee.locator('svg')).toBeVisible();
			await coffee.focus();
			await expect(coffee).toBeFocused();
		}
		for (const width of [320, 375, 390, 480, 800, 1000, 1440]) {
			await page.setViewportSize({ width, height: 844 });
			const gear = (await settings.boundingBox())!;
			expect(gear.x + gear.width).toBeLessThanOrEqual(width);
			expect(gear.width).toBeGreaterThanOrEqual(44);
			if (buyMeACoffeeUrl) {
				const link = (await coffee.boundingBox())!;
				if (width === 375) await expect(coffee.getByText('Buy me a coffee')).toBeVisible();
				expect(Math.min(link.width, link.height)).toBeGreaterThanOrEqual(44);
				expect(gear.x - link.x - link.width).toBeGreaterThanOrEqual(0);
				expect(gear.x - link.x - link.width).toBeLessThanOrEqual(13);
			}
		}
		if (buyMeACoffeeUrl) await expect(coffee.getByText('Buy me a coffee')).toBeVisible();
		await settings.press('Enter');
		await expect(page).toHaveURL(/\/settings$/);
		await expect(coffee).toHaveCount(0);
	});

	test(
		'every goal fits above the tabs and a JPEG drop leads with compression before recipes',
		{ tag: '@base' },
		async ({ page }) => {
			await page.goto('./');
			await page.evaluate(() => document.fonts.ready);
			const main = page.getByRole('main');
			await inReach(main.getByRole('button', { name: 'Choose files' }));
			await inReach(main.getByRole('button', { name: 'Try a sample' }));
			// Nothing can be dropped on a touch screen.
			const touch = await page.evaluate(
				() => matchMedia('(hover: none) and (pointer: coarse)').matches
			);
			const [says, hides] = ['Add your files', 'Drop or paste files here'];
			await expect(main.getByText(touch ? says : hides, { exact: true })).toBeVisible();
			await expect(main.getByText(touch ? hides : says, { exact: true })).toBeHidden();
			const goals = main.getByRole('region', { name: 'What do you want to do?' });
			await expect(goals.getByRole('radio')).toHaveCount(6);
			for (const label of await goals.locator('label').all()) await inReach(label);
			await inReach(goals.locator('a[href$="/tools/application-file-checker"]'));
			await goals.locator('label', { hasText: 'Sell online' }).tap();
			await expect(goals.getByRole('link')).toHaveCount(4);
			await inReach(goals.locator('a[href$="/recipes/product-photo-pack"]'));
			for (const slug of ['compress-image', 'merge-pdf', 'compress-pdf', 'pdf-to-word'])
				await expect(main.locator(`.tools a[href$="/tools/${slug}"]`)).toBeVisible();

			await main.getByRole('region', { name: /^(Drop|Add) / }).evaluate(async (zone) => {
				const canvas = document.createElement('canvas');
				const jpg = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/jpeg'));
				const dataTransfer = new DataTransfer();
				dataTransfer.items.add(new File([jpg!], 'photo.jpg', { type: 'image/jpeg' }));
				zone.dispatchEvent(
					new DragEvent('drop', { dataTransfer, bubbles: true, cancelable: true })
				);
			});
			const picked = main.getByRole('region', { name: /photo.jpg/ });
			await expect(picked.getByRole('heading', { name: /photo.jpg/ })).toBeFocused();
			const first = picked.locator('button.opt').first();
			await expect(first).toContainText('Compress image');
			await inReach(first);
			await picked.getByRole('button', { name: /Form photo under 100 KB/ }).click();
			await expect(page.getByRole('list', { name: 'Selected files' })).toContainText('photo.jpg');
			await page.getByRole('button', { name: 'Run recipe' }).click();
			const results = page.getByRole('region', { name: 'Results' });
			await expect(results).toContainText('1 file ready');
			await expect(results.getByRole('link', support)).toHaveCount(configured);
			await openMore(results);
			await expect(results.getByRole('button', { name: 'Copy public recipe link' })).toBeVisible();
		}
	);
});

test.describe('results on a small phone', () => {
	test.use({ hasTouch: true, viewport: { width: 360, height: 600 }, deviceScaleFactor: 1 });

	test('Download stays above the tabs for a long result, clear of the notice', async ({
		page,
		browserName
	}) => {
		await page.goto('tools/format-json');
		await page
			.locator('main input[type=file]')
			.first()
			.setInputFiles({
				name: 'long.json',
				mimeType: 'application/json',
				buffer: Buffer.from(JSON.stringify(Array.from({ length: 300 }, (_, i) => ({ i }))))
			});
		await page.getByRole('button', { name: 'Format JSON', exact: true }).tap();
		const results = page.getByRole('region', { name: 'Results' });
		const save = results.getByRole('button', { name: 'Download', exact: true });
		await expect(results).toContainText('First file done');
		await expect(page.locator('.toast')).toHaveCount(0);
		await captureClipboard(page);
		await results.getByRole('button', { name: 'Copy text' }).tap();
		const notice = page.locator('.toast').filter({ hasText: 'Copied to clipboard' });
		await expect(notice).toBeVisible();
		const { top, bottom } = await page.evaluate(() => ({
			top: document.querySelector('header.top')!.getBoundingClientRect().bottom,
			bottom: document.querySelector('nav.tabbar')!.getBoundingClientRect().top
		}));
		// The notice covers neither the header's buttons nor the tabs.
		await expect
			.poll(async () => (await notice.boundingBox())!.y, { message: 'once it has slid in' })
			.toBeGreaterThanOrEqual(top);
		const box = (await notice.boundingBox())!;
		expect(box.y + box.height).toBeLessThanOrEqual(bottom);
		// From when there is room for the button under the result’s heading until that reaches the header.
		for (let place = bottom - 120; place >= top; place -= 60) {
			await results.evaluate(
				(el, place) =>
					scrollBy({ top: el.getBoundingClientRect().top - place, behavior: 'instant' }),
				place
			);
			await inReach(save);
			const covered = await save.evaluate((button) => {
				const { left, right, top, bottom } = button.getBoundingClientRect();
				const points = [left + 8, (left + right) / 2, right - 8].flatMap((x) =>
					[top + 8, bottom - 8].map((y) => [x, y] as const)
				);
				return points.filter(([x, y]) => !button.contains(document.elementFromPoint(x, y)));
			});
			expect(covered, `result at ${place}px`).toEqual([]);
		}
		// It is still the first control after the heading. Tab skips buttons in Safari's default settings.
		if (browserName === 'chromium') {
			await results.focus();
			await page.keyboard.press('Tab');
			await expect(save).toBeFocused();
		}
		expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(360);
	});
});

test('the picker and paste both hand off just the current selection', async ({ page }) => {
	await page.goto('./');
	const [picker] = await Promise.all([
		page.waitForEvent('filechooser'),
		page.getByRole('button', { name: 'Choose files' }).click()
	]);
	await picker.setFiles({
		name: 'table.csv',
		mimeType: 'text/csv',
		buffer: Buffer.from('id,n\n1,2')
	});
	await expect(page.getByRole('heading', { name: /table.csv/ })).toBeFocused();
	await page.getByRole('button', { name: 'Start over' }).click();
	await page.evaluate(() => {
		const clipboardData = new DataTransfer();
		clipboardData.items.add(new File(['{"x": 1}'], 'pasted.json', { type: 'application/json' }));
		document.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true }));
	});
	await page.getByRole('button', { name: /^Format JSON/ }).click();
	const files = page.getByRole('list', { name: 'Selected files' });
	await expect(files).toContainText('pasted.json');
	await expect(files).not.toContainText('table.csv');
});

test(
	'a local sample needs one explicit run, and support never replaces the download',
	{ tag: ['@base', '@smoke'] },
	async ({ page, context, browserName, isMobile }) => {
		const visits: { url: string; referer: string | null; method: string }[] = [];
		// Intercept the new tab's very first request, not just requests by the original page.
		await context.route(/^https:\/\/(?:www\.)?buymeacoffee\.com\//i, async (route) => {
			const req = route.request();
			visits.push({
				url: req.url(),
				referer: await req.headerValue('referer'),
				method: req.method()
			});
			await route.fulfill({
				contentType: 'text/html',
				body: '<title>Local profile stand-in</title>'
			});
		});
		let downloads = 0;
		page.on('download', () => downloads++);
		await page.goto('./');
		const footer = page.getByRole('navigation', { name: 'Footer' }).getByRole('link', support);
		await expect(footer).toHaveCount(configured);
		await expect(page.locator('link[href*="buymeacoffee.com"]')).toHaveCount(0);
		if (buyMeACoffeeUrl && browserName === 'chromium') {
			const coffee = page.getByRole('banner').getByRole('link', support);
			await coffee.hover();
			expect(visits).toEqual([]);
			const [profile] = await Promise.all([context.waitForEvent('page'), coffee.press('Enter')]);
			await expect(profile).toHaveTitle('Local profile stand-in');
			await profile.close();
			expect(visits.splice(0)).toEqual([{ url: buyMeACoffeeUrl, referer: null, method: 'GET' }]);
		}
		await page.getByRole('button', { name: 'Try a sample' }).click();
		await expect(page).toHaveURL(/\/tools\/compress-image$/);
		await expect(page.getByRole('banner').getByRole('link', support)).toHaveCount(0);
		await expect(page.getByRole('region', { name: 'Input files' })).toContainText(
			'sample-sunset.jpg'
		);
		const run = page.getByRole('button', { name: 'Compress image', exact: true });
		await inReach(run);
		const results = page.getByRole('region', { name: 'Results' });
		await expect(results).toHaveCount(0);
		await expect(page.getByRole('main').getByRole('link', support)).toHaveCount(0);
		await run.click();
		await inReach(results.getByRole('slider', { name: 'Before and after comparison' }));
		await expect(results).toContainText(/-\d+%/);
		const save = results.getByRole('button', { name: 'Download', exact: true });
		await inReach(save);
		const tip = results.getByRole('link', support);
		await expect(tip).toHaveCount(configured);
		// Three next steps, the tip and More.
		const choices = results.locator('.after :is(button, a, summary)').filter({ visible: true });
		await expect(choices).toHaveCount(4 + configured);
		await expect(page.getByText(thanks)).toHaveCount(configured);
		expect(visits).toEqual([]);
		if (buyMeACoffeeUrl) {
			if (isMobile) {
				await page.setViewportSize({ width: 320, height: 720 });
				expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
				expect((await tip.boundingBox())!.height).toBeGreaterThanOrEqual(44);
			}
			for (const link of [footer, tip]) {
				await expect(link).toHaveAttribute('href', buyMeACoffeeUrl);
				await expect(link).toHaveAttribute('target', '_blank');
				await expect(link).toHaveAttribute('rel', /noopener noreferrer/);
				await expect(link).toHaveAttribute('referrerpolicy', 'no-referrer');
				await expect(link).toHaveAttribute('data-sveltekit-preload-data', 'off');
			}
			// WebKit opens a socket on activation even when Playwright fulfils the navigation locally.
			if (browserName === 'chromium') {
				const [profile] = await Promise.all([
					context.waitForEvent('page'),
					isMobile ? tip.tap() : tip.press('Enter')
				]);
				await expect(profile).toHaveTitle('Local profile stand-in');
				expect(await profile.evaluate(() => window.opener === null && !document.referrer)).toBe(
					true
				);
				await profile.close();
				expect(visits).toEqual([{ url: buyMeACoffeeUrl, referer: null, method: 'GET' }]);
			}
		}
		expect(downloads).toBe(0);
		const [download] = await Promise.all([page.waitForEvent('download'), save.click()]);
		const jpeg = await downloaded(download);
		expect(jpegSize(jpeg)).toEqual({ width: 1200, height: 675 });
		const stats = await page.evaluate(
			() =>
				JSON.parse(localStorage.getItem('tiffin:stats')!) as {
					runs: number;
					saved: number;
					keptLocal: number;
				}
		);
		expect(stats.runs).toBe(1);
		expect(stats.saved).toBeGreaterThan(0);
		expect(stats.saved).toBe(stats.keptLocal - jpeg.length);
		await openMore(results);
		await results.getByRole('button', { name: 'Save as recipe' }).click();
		await expect(page.getByRole('textbox', { name: 'Name', exact: true })).toHaveValue(
			'Compress image'
		);
	}
);

test.describe('a tool’s menu on a small phone', () => {
	test.use({ hasTouch: true, viewport: { width: 390, height: 664 }, deviceScaleFactor: 1 });

	test('the tap that closes it lands where it was aimed', async ({ page }) => {
		await page.goto('tools/application-file-checker#check=1~gate-2027');
		await openToolMenu(page);
		// It takes scrolling to reach. In Safari, closing the menu moved the page and pressed “Start blank” instead.
		await page.getByRole('button', { name: 'Apply requirements' }).tap();
		await expect(page.locator('main .toolbar details')).not.toHaveAttribute('open');
		await expect(page.getByLabel('Form or example')).toHaveValue('gate-2027');
	});
});

test('pinned and recent tools survive a return without duplicates and reset even before a run', async ({
	page
}) => {
	await page.goto('./');
	const merge = page.locator('main a[href$="/tools/merge-pdf"]');
	const pin = page.getByRole('button', { name: 'Pin to home', exact: true });
	const unpin = page.getByRole('button', { name: 'Unpin from home' });
	await merge.click();
	await openToolMenu(page);
	await pin.press('Enter');
	await expect(unpin).toBeVisible();
	// A client-side hop between tools reuses the same page component.
	await page
		.getByRole('region', { name: 'Related tools' })
		.locator('a[href$="/tools/compress-pdf"]')
		.click();
	await openToolMenu(page);
	await expect(pin).toBeVisible();
	await page.goto('./');
	const pinned = page.getByRole('region', { name: 'Pinned' });
	const recent = page.getByRole('region', { name: 'Recent' });
	await expect(pinned.getByRole('link')).toHaveText('Merge PDF');
	await expect(recent.getByRole('link')).toHaveText('Compress PDF');
	await expect(merge).toHaveCount(1);
	await expect(page.locator('main a[href$="/tools/compress-pdf"]')).toHaveCount(1);
	await merge.click();
	await openToolMenu(page);
	await unpin.click();
	await page.reload();
	await page.locator('html[data-ready]').waitFor();
	await openToolMenu(page);
	await pin.click();
	await expect(unpin).toBeVisible();
	const privacy = await page.context().newPage();
	await privacy.goto('privacy');
	await privacy.locator('html[data-ready]').waitFor();
	const reset = privacy.getByRole('button', { name: 'Reset' });
	await reset.click();
	await expect(pin).toBeVisible();
	const data = await page.evaluate(() => localStorage.getItem('tiffin:stats'));
	expect(JSON.parse(data!)).toMatchObject({ pinnedTools: [], recentTools: [] });
	await pin.click();
	await expect(reset).toBeEnabled();
	await privacy.getByRole('button', { name: 'Erase everything' }).click();
	await expect(privacy.getByText('Everything erased from this browser')).toBeVisible();
	await expect(pin).toBeVisible();
	await privacy.close();
	await page.getByRole('link', { name: 'Tiffin — home' }).click();
	await expect(merge).toBeVisible();
	await expect(pinned).toHaveCount(0);
	await expect(recent).toHaveCount(0);
	expect(await page.evaluate(() => localStorage.getItem('tiffin:stats'))).toBeNull();
});

test(
	'copying the public page is separate from sharing the result file',
	{ tag: '@base' },
	async ({ page }) => {
		const path = 'tools/format-json';
		await page.goto(`${path}?private=notes#draft`);
		const clipboard = await captureClipboard(page);
		await page.evaluate(() => {
			Object.defineProperties(navigator, {
				canShare: { value: () => true },
				share: {
					value: (data: ShareData) => {
						document.documentElement.dataset.shared = data.files?.[0]?.name;
						return Promise.resolve();
					}
				}
			});
		});
		const copy = page.getByRole('button', publicTool);
		await expect(copy).toHaveCount(0);
		await page
			.locator('main input[type=file]')
			.first()
			.setInputFiles({
				name: 'private-notes.json',
				mimeType: 'application/json',
				buffer: Buffer.from('{"private":"do not copy"}')
			});
		await page.getByRole('button', { name: 'Format JSON', exact: true }).click();
		const results = page.getByRole('region', { name: 'Results' });
		await openMore(results);
		await expect(results.getByText('No files or settings included.')).toBeVisible();
		const share = results.getByRole('button', { name: 'Share file', exact: true });
		await expect(share).toBeVisible();
		await copy.press('Enter');
		await expect(page.getByText('Tool link copied')).toBeVisible();
		expect(await clipboard()).toBe(`${siteUrl}/${path}`);
		expect(await page.locator('html').getAttribute('data-shared')).toBeNull();
		await share.press('Enter');
		await expect(page.locator('html')).toHaveAttribute('data-shared', /private-notes.*\.json/);

		await page.evaluate(() => {
			navigator.clipboard.writeText = () => Promise.reject(new DOMException('Not allowed'));
		});
		await copy.press('Enter');
		const fallback = page.getByRole('status').filter({ hasText: "Couldn't copy" });
		await expect(fallback.getByText(`${siteUrl}/${path}`, { exact: true })).toBeVisible();
		await expect(fallback).not.toContainText('private');
	}
);

test('a direct private PDF run keeps the download but skips result prompts', async ({ page }) => {
	await page.goto('tools/organize-pages');
	await page
		.locator('main input[type=file]')
		.first()
		.setInputFiles(pdfFile('private.pdf', await makePdf(['Local only'])));
	await page.getByRole('button', { name: 'Organize pages', exact: true }).click();
	const results = page.getByRole('region', { name: 'Results' });
	await expect(results.getByRole('button', { name: 'Download', exact: true })).toBeVisible();
	await expect(results.getByRole('button', publicTool)).toHaveCount(0);
	await expect(results.getByRole('link', support)).toHaveCount(0);
});

test('a best-effort JPEG that misses its target is downloadable without a support prompt', async ({
	page
}) => {
	await page.goto('tools/compress-image');
	const pattern = pngFrom(1200, 900, (x, y) => {
		const shade = ((x >> 3) + (y >> 3)) % 2 ? 255 : 0;
		return [shade, shade, shade];
	});
	await page.locator('input[type=file]').first().setInputFiles(pngFile('checks.png', pattern));
	await page.getByRole('radio', { name: 'Fit a target size' }).click();
	await page.getByLabel('Target size KB').fill('5');
	await page.getByText('Keep the width and height', { exact: true }).click();
	await page.getByRole('combobox', { name: 'Format', exact: true }).selectOption('jpeg');
	await page.getByRole('button', { name: 'Compress image', exact: true }).click();
	const results = page.getByRole('region', { name: 'Results' });
	const [download] = await Promise.all([
		page.waitForEvent('download'),
		results.getByRole('button', { name: 'Download', exact: true }).click()
	]);
	expect((await downloaded(download)).length).toBeGreaterThan(5 * 1024);
	await expect(results.getByRole('link', support)).toHaveCount(0);
	await expect(results.getByRole('button', publicTool)).toHaveCount(0);
	await expect(results.getByText(thanks)).toHaveCount(0);
});

test('no result support prompt on failure, partial results or in Calm mode', async ({ page }) => {
	await page.goto('tools/format-json');
	const file = page.locator('input[type=file]').first();
	const link = page.getByRole('main').getByRole('link', support);
	const mimeType = 'application/json';
	await file.setInputFiles({ name: 'broken.json', mimeType, buffer: Buffer.from('{"x":') });
	await page.getByRole('button', { name: 'Format JSON', exact: true }).click();
	await expect(page.getByRole('alert')).toContainText("That didn't work");
	await expect(link).toHaveCount(0);
	await expect(page.getByRole('button', publicTool)).toHaveCount(0);
	await file.setInputFiles({ name: 'good.json', mimeType, buffer: Buffer.from('{"x":1}') });
	await page.getByRole('button', { name: 'Format JSON · 2 files' }).click();
	await expect(page.getByText(/1 file\(s\) failed/)).toBeVisible();
	await expect(page.getByRole('region', { name: 'Results' })).toContainText('1 file ready');
	await expect(link).toHaveCount(0);
	await expect(page.getByRole('button', publicTool)).toHaveCount(0);
	await expect(page.getByText(thanks)).toHaveCount(0);

	await page.getByRole('link', { name: 'Settings', exact: true }).click();
	const calm = page.getByRole('switch', { name: /Calm mode/ });
	await page.locator('label').filter({ has: calm }).click();
	await expect(calm).toBeChecked();
	await page.getByRole('link', { name: 'Tiffin — home' }).click();
	await expect(page.getByRole('banner').getByRole('link', support)).toHaveCount(0);
	await page.getByRole('button', { name: 'Try a sample' }).click();
	await page.getByRole('button', { name: 'Compress image', exact: true }).click();
	await expect(page.getByRole('region', { name: 'Results' })).toContainText('1 file ready');
	await expect(link).toHaveCount(0);
	await expect(page.getByRole('button', publicTool)).toHaveCount(0);
	await expect(page.getByText(thanks)).toHaveCount(0);
	await expect(
		page.getByRole('navigation', { name: 'Footer' }).getByRole('link', support)
	).toHaveCount(configured);
});

test.describe('opt-in release time', () => {
	test.use({ locale: 'en-US', timezoneId: 'Asia/Kolkata' });
	const modified = 'Tue, 15 Dec 2026 06:50:33 GMT';

	test('the host supplies a publication date for the current version', async ({
		page,
		request
	}) => {
		test.skip(server !== 'cloudflare' && server !== 'swa', 'only for production hosts');
		const res = await request.get('_app/version.json');
		const published = new Date(res.headers()['last-modified']!);
		await page.goto('./#show-updated');
		await expect(page.getByRole('contentinfo').locator('time')).toHaveAttribute(
			'datetime',
			published.toISOString()
		);
	});

	test(
		'only home consumes the markers and the footer shows the deployed time in the local zone',
		{ tag: '@base' },
		async ({ page, baseURL }) => {
			const footer = page.getByRole('contentinfo');
			const time = footer.locator('time');
			const requests: string[] = [];
			await page.route('**/_app/version.json', async (route) => {
				requests.push(route.request().url());
				const response = await route.fetch();
				await route.fulfill({
					response,
					headers: { ...response.headers(), 'last-modified': modified }
				});
			});
			await page.goto('./');
			await expect(footer).not.toContainText('Last updated');
			await page.goto('tools#show-updated');
			await expect(page).toHaveURL(`${baseURL}tools#show-updated`);
			expect(requests).toEqual([]);

			await page.goto('./?keep=1#show-updated');
			await expect(page).toHaveURL(`${baseURL}?keep=1`);
			await expect(time).toHaveAttribute('datetime', '2026-12-15T06:50:33.000Z');
			await expect(time).toHaveText(/Dec 15, 2026.*12:20:33.*(GMT\+0?5:30|IST)/);
			expect(requests).toEqual([`${baseURL}_app/version.json`]);
			await page.evaluate(async () => {
				await document.fonts.ready;
				window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' });
			});
			await inReach(time);

			await page.goto('privacy#hide-updated');
			await expect(page).toHaveURL(`${baseURL}privacy#hide-updated`);
			await expect(time).toBeVisible();
			await page.getByRole('button', { name: 'Erase everything' }).click();
			await expect(page.getByText('Everything erased from this browser')).toBeVisible();
			await expect(time).toHaveCount(0);
			await page.goto('./');
			await expect(footer).not.toContainText('Last updated');
			expect(requests).toHaveLength(2);
		}
	);

	test('same-page toggles do not reload or show a date from a different build', async ({
		page,
		context,
		baseURL
	}) => {
		let loads = 0;
		let checks = 0;
		await page.route('**/_app/version.json', async (route) => {
			checks++;
			await route.fulfill({
				json: { version: 'another-build' },
				headers: { 'Last-Modified': modified }
			});
		});
		await page.goto('./#recipes-h');
		await expect(page).toHaveURL(`${baseURL}#recipes-h`);
		page.on('load', () => loads++);
		const footer = page.getByRole('contentinfo');
		await page.evaluate(() => {
			location.hash = 'show-updated';
		});
		await expect(page).toHaveURL(baseURL!);
		await expect(footer).toContainText('unavailable for this version');
		await expect(footer.locator('time')).toHaveCount(0);

		// Routing disables the HTTP cache and this suite blocks service workers.
		const sprites: string[] = [];
		page.on('request', (request) => {
			if (new URL(request.url()).pathname.endsWith('.svg')) sprites.push(request.url());
		});
		const meter = page.getByRole('link', { name: /Open the Privacy center/ });
		const checkMeter = async (label: RegExp, icon: string) => {
			await expect(meter).toHaveAccessibleName(label);
			const glyph = meter.locator(`svg.lucide-${icon}`);
			await expect(glyph).toBeVisible();
			expect(await glyph.evaluate((el: SVGSVGElement) => el.getBBox().width)).toBeGreaterThan(0);
		};
		await context.setOffline(true);
		await expect(footer).toContainText('Last updated: offline');
		await checkMeter(/^Offline ✓/, 'plane');
		await page.evaluate(() => {
			location.hash = 'hide-updated';
		});
		await expect(page).toHaveURL(baseURL!);
		await expect(footer).not.toContainText('Last updated');
		expect(loads).toBe(0);
		await context.setOffline(false);
		await checkMeter(/^0 B sent/, 'shield');
		expect(sprites).toEqual([]);
		await page.goto('tools');
		await expect(footer).not.toContainText('Last updated');
		expect(checks).toBe(1);
	});
});
