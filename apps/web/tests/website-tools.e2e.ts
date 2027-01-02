import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { captureClipboard, downloaded, expect, test } from './fixtures';
import { baseURL, hostHeaders } from './hosting';
import { layout, nothingStored } from './layout';

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const save = async (page: Page, name: string) => {
	const [file] = await Promise.all([page.waitForEvent('download'), button(page, name).click()]);
	return { name: file.suggestedFilename(), text: (await downloaded(file)).toString('utf8') };
};

test.describe('security headers checker', () => {
	// From Apache 2.4.67: curl -sSL -D - -o /dev/null http://localhost:4731/old
	const APACHE = `HTTP/1.1 301 Moved Permanently
Date: Sat, 02 Jan 2027 08:31:07 GMT
Server: Apache/2.4.67 (Unix)
Location: http://localhost:4731/index.html
Content-Type: text/html; charset=iso-8859-1

HTTP/1.1 200 OK
Date: Sat, 02 Jan 2027 08:31:07 GMT
Server: Apache/2.4.67 (Unix)
X-Content-Type-Options: nosniff
X-Frame-Options: SAMEORIGIN
Last-Modified: Sat, 02 Jan 2027 08:20:40 GMT
Content-Type: text/html
`;

	test('says what to do first, and writes the settings @smoke', async ({ page }) => {
		await page.goto('tools/security-headers-checker');
		await page.getByLabel('Address of your site').fill('shop.example/a?b=1');
		await page.getByText('Windows', { exact: true }).click();
		await expect(
			page.getByText('curl.exe -sSL -D - -o NUL "http://shop.example/a?b=1"')
		).toBeVisible();
		await layout(page);

		await button(page, 'Try a sample').click();
		const step = (name: string) => page.getByRole('listitem').filter({ hasText: name });
		await expect(page.getByRole('heading', { name: 'Do this first' })).toBeVisible();
		await expect(page.locator('.report')).toBeFocused();
		await expect(step('Add Strict-Transport-Security')).toContainText('max-age=31536000');
		await page.getByText('Protect the cookie PHPSESSID').click();
		await expect(step('Protect the cookie PHPSESSID')).toContainText('session.cookie_httponly = 1');
		await expect(page.getByRole('heading', { name: 'The policy, line by line' })).toBeVisible();
		await expect(page.getByText('3n8v5k2q7m4t9x1c')).toHaveCount(0);
		await layout(page);

		const report = await save(page, 'Download the report');
		expect(report.name).toBe('headers-shop.example.txt');
		expect(report.text).toContain('> Set-Cookie: PHPSESSID=…; path=/');
		expect(report.text).not.toContain('3n8v5k2q7m4t9x1c');

		await page.getByLabel('What runs your site').selectOption('Apache');
		await page.getByLabel('Google Fonts').check();
		const first = await save(page, 'Download .htaccess');
		expect(first.text).toMatch(
			/Report-Only "default-src 'self';.* https:\/\/fonts\.googleapis\.com/
		);
		await page.getByLabel('The policy only reports at first').uncheck();
		expect((await save(page, 'Download .htaccess')).text).not.toContain('Report-Only');
		await nothingStored(page, /PHPSESSID|shop\.example|nginx/);
	});

	test('reads what a server and a browser really said', async ({ page, browser }, info) => {
		await captureClipboard(page);
		await page.goto('tools/security-headers-checker');
		const box = page.getByLabel('What the server sent');
		await box.fill('Hello');
		await button(page, 'Check the headers').click();
		await expect(page.getByRole('alert')).toBeVisible();

		await box.fill(APACHE);
		await button(page, 'Check the headers').click();
		await expect(page.getByLabel('There are several answers. This is about:')).toHaveValue('1');
		await expect(page.getByText('Hide the version in Server')).toBeVisible();
		await expect(page.getByText('Already set well: 2')).toBeVisible();
		await button(page, 'Paste another answer').click();
		await expect(box).toBeFocused();

		// A recording of this very site, whose policy allows WebAssembly.
		test.skip(!hostHeaders, 'This host sends no headers.');
		const path = info.outputPath('tiffin.har');
		const context = await browser.newContext({ recordHar: { path } });
		await (await context.newPage()).goto(new URL('tools/uuids', baseURL).href);
		await context.close();
		await page
			.getByRole('main')
			.locator('input[type=file]')
			.setInputFiles({ name: 'tiffin.har', mimeType: '', buffer: readFileSync(path) });
		await page.getByText(/^Already set well: /).click();
		await expect(page.getByText('X-Content-Type-Options', { exact: true })).toBeVisible();
		await expect(
			page.getByText('This allows only WebAssembly, not text as code.').first()
		).toBeVisible();
	});
});
