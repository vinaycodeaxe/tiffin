import { downloaded, expect, makePdf, pageCount, pdfFile, test } from './fixtures';

test.describe('studios', () => {
	test('regex: a catastrophic pattern is stopped and the page stays responsive', async ({
		page,
		browserName
	}) => {
		await page.goto('tools/regex-tester');
		await page.getByLabel('Test text').fill('a'.repeat(42) + '!');
		await page.locator('.pattern input').fill('^(a+)+$');
		// WebKit gives up on runaway patterns inside workers by itself (reporting no match); V8 needs our time limit.
		if (browserName === 'chromium')
			await expect(page.getByText(/Stopped after 1.5s/)).toBeVisible();
		else await expect(page.locator('#regex-status')).toContainText(/Stopped after|0 matches/);
		await page.locator('.pattern input').fill('a');
		await expect(page.getByText(/^42 matches/)).toBeVisible();
	});

	test('JSON: errors point at the line, valid input becomes a tree @smoke', async ({ page }) => {
		await page.goto('tools/json-studio');
		const input = page.locator('#json-in');
		await input.fill('{\n  "a": 1,\n  "b": [1, 2,]\n}');
		await expect(page.getByText(/line 3, column 14/)).toBeVisible();
		await expect(page.getByText(/trailing commas/)).toBeVisible();
		await input.fill('{"order":{"id":"A-1","items":[{"sku":"lassi"}]}}');
		const tree = page.getByRole('list', { name: 'JSON tree' });
		await expect(tree).toContainText('1 item');
		await page.getByRole('button', { name: 'Expand all' }).click();
		await expect(tree).toContainText('lassi');
	});

	test('SQL: query sample data in a worker @smoke', async ({ page }) => {
		await page.goto('tools/sql-on-files');
		await page.getByRole('button', { name: 'Try with sample orders' }).click();
		const table = page.getByRole('region', { name: 'Query result' });
		await expect(table).toContainText('revenue');
		await expect(table).toContainText('Pune');
	});

	test('QR: a created code scans back to the same text', async ({ page }) => {
		await page.goto('tools/qr-codes');
		await page.getByLabel('Link or text').fill('https://example.org/tiffin-e2e');
		const [download] = await Promise.all([
			page.waitForEvent('download'),
			page.getByRole('button', { name: 'PNG' }).click()
		]);
		const png = await downloaded(download);
		await page.getByRole('radio', { name: 'Scan' }).click();
		await page
			.locator('input[type=file]')
			.first()
			.setInputFiles([{ name: 'code.png', mimeType: 'image/png', buffer: png }]);
		await expect(page.getByText('https://example.org/tiffin-e2e').last()).toBeVisible();
	});

	test('passwords are generated with the chosen length', async ({ page }) => {
		await page.goto('tools/password-generator');
		const value = await page.locator('output.value').textContent();
		expect(value?.length).toBe(20);
	});

	test('codec: decodes a JWT', async ({ page }) => {
		await page.goto('tools/encode-decode-hash#jwt');
		await expect(page.getByLabel('Payload')).toContainText('John Doe');
	});
});

test.describe('recipes', () => {
	test('a starter recipe runs every step on several files @smoke', async ({ page }) => {
		test.setTimeout(180_000);
		await page.goto('recipes/email-ready-pdf');
		await page
			.locator('input[type=file]')
			.first()
			.setInputFiles([
				pdfFile('cv.pdf', await makePdf(['CV p1', 'CV p2'])),
				pdfFile('letter.pdf', await makePdf(['Letter']))
			]);
		await page.getByRole('button', { name: 'Run on 2 files' }).click();
		const [download] = await Promise.all([
			page.waitForEvent('download'),
			page.getByRole('button', { name: 'Download', exact: true }).click({ timeout: 150_000 })
		]);
		expect(await pageCount(await downloaded(download))).toBe(3);
	});

	test(
		'build, share by link, and open a recipe',
		{ tag: '@base' },
		async ({ page, context, browserName, baseURL }) => {
			test.skip(
				browserName !== 'chromium',
				'clipboard permissions are Chromium-only in Playwright'
			);
			await context.grantPermissions(['clipboard-read', 'clipboard-write']);
			await page.goto('recipes/new?tool=pdf.merge');
			await page.getByRole('button', { name: 'Add a step' }).click();
			await page.getByRole('button', { name: /Compress PDF/ }).click();
			await page.getByRole('textbox', { name: 'Name', exact: true }).fill('Merge & shrink');
			await page.getByRole('button', { name: 'Copy share link' }).click();
			await expect(page.getByText('Share link copied')).toBeVisible();
			const link = await page.evaluate(() => navigator.clipboard.readText());
			expect(link.startsWith(`${baseURL}recipes/run#r1.`), link).toBe(true);
			await page.goto(link);
			await expect(page.getByRole('heading', { name: 'Merge & shrink' })).toBeVisible();
			await expect(page.getByText('Shared with you')).toBeVisible();
			await expect(page.getByRole('list', { name: 'Recipe steps' })).toContainText('Compress PDF');
		}
	);
});
