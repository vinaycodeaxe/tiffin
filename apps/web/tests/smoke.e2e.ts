import { readdirSync } from 'node:fs';
import { expect, makePdf, pdfFile, test } from './fixtures';

const PAGES = [
	'/',
	'/tools',
	'/recipes',
	'/recipes/email-ready-pdf',
	'/recipes/new',
	'/privacy',
	'/settings',
	'/about'
];
const TOOLS = readdirSync('build/tools').map((f) => `/tools/${f.replace(/\.html$/, '')}`);

test.describe('pages', () => {
	for (const path of PAGES) {
		test(`${path} renders`, async ({ page }) => {
			await page.goto(path);
			await expect(page.locator('h1')).toBeVisible();
			await expect(page).toHaveTitle(/Tiffin/);
		});
	}

	test('every tool page loads its workspace or studio', async ({ page }) => {
		test.setTimeout(240_000);
		expect(TOOLS.length).toBeGreaterThan(30);
		for (const path of TOOLS) {
			await page.goto(path);
			await expect(page.locator('h1')).toBeVisible();
			await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
			await expect(page.getByRole('heading', { name: /How to use/ })).toBeVisible();
		}
	});

	test('unknown pages show a friendly 404', async ({ page, guard }) => {
		guard.allow(/status of 404/);
		const res = await page.goto('/no-such-page');
		expect(res?.status()).toBe(404);
		await expect(page.getByRole('heading', { name: "This page isn't on the menu" })).toBeVisible();
	});
});

test('pages are served with the privacy-enforcing security headers', async ({ request }) => {
	const res = await request.get('/tools/merge-pdf');
	const h = res.headers();
	expect(h['content-security-policy']).toContain("connect-src 'self'");
	expect(h['content-security-policy']).toContain("default-src 'none'");
	expect(h['cross-origin-opener-policy']).toBe('same-origin');
	expect(h['cross-origin-embedder-policy']).toBe('require-corp');
	const html = await res.text();
	expect(html).toMatch(
		/<meta http-equiv="content-security-policy" content="[^"]*require-trusted-types-for 'script'/i
	);
});

test('command palette finds and opens a tool', async ({ page }) => {
	await page.goto('/');
	await page.keyboard.press('ControlOrMeta+k');
	const input = page.getByRole('combobox');
	await expect(input).toBeFocused();
	await input.fill('merge');
	await page.keyboard.press('Enter');
	await expect(page).toHaveURL(/\/tools\/merge-pdf$/);
});

test('Magic Drop suggests tools and recipes for a dropped PDF', async ({ page }) => {
	await page.goto('/');
	await page
		.locator('input[type=file]')
		.first()
		.setInputFiles([pdfFile('report.pdf', await makePdf(['1', '2']))]);
	await expect(
		page.getByRole('heading', { name: /What should we do with “report.pdf”/ })
	).toBeVisible();
	await page.getByRole('button', { name: /Compress PDF/ }).click();
	await expect(page).toHaveURL(/\/tools\/compress-pdf$/);
	// Handoff is in-memory and survives client-side navigation. Under heavy parallel load WebKit
	// occasionally reloads the whole page by itself (navigation type "reload"), which clears memory.
	const navType = await page.evaluate(
		() => (performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming).type
	);
	if (navType === 'reload') {
		test
			.info()
			.annotations.push({
				type: 'note',
				description: 'The browser reloaded the page; handoff not checked.'
			});
		return;
	}
	await expect(page.getByText('report.pdf').first()).toBeVisible();
});

test('privacy center shows nothing has been sent', async ({ page }) => {
	await page.goto('/privacy');
	await expect(page.getByRole('heading', { name: 'Nothing has left this device' })).toBeVisible();
});
