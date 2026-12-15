import type { Locator } from '@playwright/test';
import { buyMeACoffeeUrl } from '../site.config.js';
import { downloaded, expect, jpegSize, test } from './fixtures';

const support = { name: 'Buy me a coffee', exact: true };
const configured = Number(!!buyMeACoffeeUrl);

// Keep these short visits independent of cache installation and let the test see every request.
test.use({ serviceWorkers: 'block' });

/** Unlike intersection with the viewport, this excludes the sticky header and phone tabs. */
async function inReach(control: Locator) {
	await expect(control).toBeVisible();
	await expect
		.poll(() =>
			control.evaluate((el) => {
				const r = el.getBoundingClientRect();
				const top = document.querySelector('header.top')!.getBoundingClientRect().bottom;
				const bottom =
					document.querySelector('nav[aria-label="Quick"]')!.getBoundingClientRect().top ||
					innerHeight;
				return r.top >= top && r.bottom <= bottom && r.left >= 0 && r.right <= innerWidth;
			})
		)
		.toBe(true);
}

test.describe('home on a phone', () => {
	test.use({ hasTouch: true, viewport: { width: 390, height: 844 }, deviceScaleFactor: 1 });

	test(
		'common tasks fit above the tabs and a JPEG drop leads with compression before recipes',
		{ tag: '@base' },
		async ({ page }) => {
			await page.goto('./');
			await page.evaluate(() => document.fonts.ready);
			const main = page.getByRole('main');
			await inReach(main.getByRole('button', { name: 'Choose files' }));
			await inReach(main.getByRole('button', { name: 'Try a sample' }));
			await inReach(main.getByRole('link', { name: /All \d+ tools/ }));
			for (const slug of ['compress-image', 'merge-pdf', 'compress-pdf', 'pdf-to-word'])
				await inReach(main.locator(`a[href$="/tools/${slug}"]`));

			await main.getByRole('region', { name: /Drop or paste/ }).evaluate(async (zone) => {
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
		}
	);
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
	async ({ page, context, browserName }) => {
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
		await page.getByRole('button', { name: 'Try a sample' }).click();
		await expect(page).toHaveURL(/\/tools\/compress-image$/);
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
		expect(visits).toEqual([]);
		if (buyMeACoffeeUrl) {
			for (const link of [footer, tip]) {
				await expect(link).toHaveAttribute('href', buyMeACoffeeUrl);
				await expect(link).toHaveAttribute('target', '_blank');
				await expect(link).toHaveAttribute('rel', /noopener noreferrer/);
			}
			// WebKit opens a socket on activation even when Playwright fulfils the navigation locally.
			if (browserName === 'chromium') {
				const [profile] = await Promise.all([context.waitForEvent('page'), tip.click()]);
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
		await results.getByRole('button', { name: 'Save as recipe' }).click();
		await expect(page.getByRole('textbox', { name: 'Name', exact: true })).toHaveValue(
			'Compress image'
		);
	}
);

test('pinned and recent tools survive a return without duplicates and reset even before a run', async ({
	page
}) => {
	await page.goto('./');
	const merge = page.locator('main a[href$="/tools/merge-pdf"]');
	const pin = page.getByRole('button', { name: 'Pin to home', exact: true });
	const unpin = page.getByRole('button', { name: 'Unpin from home' });
	await merge.click();
	await pin.press('Enter');
	await expect(unpin).toBeVisible();
	// A client-side hop between tools reuses the same page component.
	await page
		.getByRole('region', { name: 'Related tools' })
		.locator('a[href$="/tools/compress-pdf"]')
		.click();
	await expect(pin).toBeVisible();
	await page.goto('./');
	const pinned = page.getByRole('region', { name: 'Pinned' });
	const recent = page.getByRole('region', { name: 'Recent' });
	await expect(pinned.getByRole('link')).toHaveText('Merge PDF');
	await expect(recent.getByRole('link')).toHaveText('Compress PDF');
	await expect(merge).toHaveCount(1);
	await expect(page.locator('main a[href$="/tools/compress-pdf"]')).toHaveCount(1);
	await merge.click();
	await unpin.click();
	await page.reload();
	await page.locator('html[data-ready]').waitFor();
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

test('no result support prompt on failure, partial results or in Calm mode', async ({ page }) => {
	await page.goto('tools/format-json');
	const file = page.locator('input[type=file]').first();
	const link = page.getByRole('main').getByRole('link', support);
	const mimeType = 'application/json';
	await file.setInputFiles({ name: 'broken.json', mimeType, buffer: Buffer.from('{"x":') });
	await page.getByRole('button', { name: 'Format JSON', exact: true }).click();
	await expect(page.getByRole('alert')).toContainText("That didn't work");
	await expect(link).toHaveCount(0);
	await file.setInputFiles({ name: 'good.json', mimeType, buffer: Buffer.from('{"x":1}') });
	await page.getByRole('button', { name: 'Format JSON · 2 files' }).click();
	await expect(page.getByText(/1 file\(s\) failed/)).toBeVisible();
	await expect(page.getByRole('region', { name: 'Results' })).toContainText('1 file ready');
	await expect(link).toHaveCount(0);

	await page.getByRole('link', { name: 'Settings', exact: true }).click();
	const calm = page.getByRole('switch', { name: /Calm mode/ });
	await page.locator('label').filter({ has: calm }).click();
	await expect(calm).toBeChecked();
	await page.getByRole('link', { name: 'Tiffin — home' }).click();
	await page.getByRole('button', { name: 'Try a sample' }).click();
	await page.getByRole('button', { name: 'Compress image', exact: true }).click();
	await expect(page.getByRole('region', { name: 'Results' })).toContainText('1 file ready');
	await expect(link).toHaveCount(0);
	await expect(
		page.getByRole('navigation', { name: 'Footer' }).getByRole('link', support)
	).toHaveCount(configured);
});
