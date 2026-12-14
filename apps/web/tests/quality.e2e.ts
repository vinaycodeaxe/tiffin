import AxeBuilder from '@axe-core/playwright';
import { securityHeaders } from '../security.config.js';
import { connectOrigins } from '../site.config.js';
import { downloaded, expect, makePdf, pageCount, pdfFile, test } from './fixtures';
import { hostHeaders } from './hosting';

// Offline use and the service worker: also run under a base path, and part of the smoke set.
const BASE_SMOKE = { tag: ['@base', '@smoke'] };

test(
	'keeps working offline after the first visit',
	BASE_SMOKE,
	async ({ page, context, browserName }) => {
		test.skip(browserName !== 'chromium', 'Playwright controls service workers in Chromium only');
		await page.goto('./');
		await page.evaluate(async () => {
			await navigator.serviceWorker.ready;
		});
		await page.reload();
		await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);

		await context.setOffline(true);
		await page.goto('tools/merge-pdf');
		await expect(page.locator('h1')).toHaveText('Merge PDF');
		await page
			.locator('input[type=file]')
			.first()
			.setInputFiles([
				pdfFile('a.pdf', await makePdf(['1'])),
				pdfFile('b.pdf', await makePdf(['2']))
			]);
		await page.getByRole('button', { name: 'Merge PDF', exact: true }).click();
		const [download] = await Promise.all([
			page.waitForEvent('download'),
			page.getByRole('button', { name: 'Download', exact: true }).click()
		]);
		expect(await pageCount(await downloaded(download))).toBe(2);
		await context.setOffline(false);
	}
);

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
	'an engine downloads for offline use and passes its integrity check',
	BASE_SMOKE,
	async ({ page, browserName }) => {
		test.skip(browserName !== 'chromium', 'exercised once, in Chromium');
		test.setTimeout(180_000);
		await page.goto('settings');
		const pack = page.getByRole('listitem').filter({ hasText: 'Text recognition (OCR)' });
		await pack.getByRole('button', { name: /^Get/ }).click();
		// Each file is checked against the SHA-256 in /vendor/manifest.json before it's kept.
		await expect(pack.getByText('Offline', { exact: true })).toBeVisible({ timeout: 150_000 });
		await expect(pack.locator('.err')).toHaveCount(0);
	}
);

for (const path of [
	'',
	'tools',
	'tools/merge-pdf',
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
	'privacy',
	'settings'
]) {
	test(`/${path} has no detectable accessibility violations`, async ({ page }) => {
		await page.goto(path || './');
		await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
		const results = await new AxeBuilder({ page })
			.withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
			.analyze();
		expect(
			results.violations.map(
				(v) => `${v.id}: ${v.nodes.length} × ${v.help} — ${v.nodes[0]?.target.join(' ')}`
			)
		).toEqual([]);
	});
}
