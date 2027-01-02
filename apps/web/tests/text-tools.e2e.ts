import { PDFDocument } from '@cantoo/pdf-lib';
import { DOCX_MIME, downloaded, expect, makeDocx, pdfFile, readZip, test } from './fixtures';
import { expectAccessible } from './formats';
import { narrow } from './publishing';

async function save(
	page: import('@playwright/test').Page
): Promise<{ name: string; data: Buffer }> {
	const [download] = await Promise.all([
		page.waitForEvent('download'),
		page.getByRole('button', { name: 'Download', exact: true }).click()
	]);
	return { name: download.suggestedFilename(), data: await downloaded(download) };
}

test.describe('text tools', () => {
	test.beforeEach(narrow);

	test('can show line detail and extend or omit platform counts in previews and reports', async ({
		page
	}) => {
		await page.goto('tools/word-counter');
		await page.getByLabel('Your text').fill('One 👍🏽\n\nTwo words\n');
		const counts = page.getByRole('region', { name: 'Live counts' });
		await expect(counts).toContainText('X (Twitter) post');
		await expect(counts).not.toContainText('Bluesky');
		await page.getByRole('button', { name: /More options/ }).click();
		await page.getByText('Line and paragraph detail', { exact: true }).click();
		await expect(page.getByRole('switch', { name: 'Line and paragraph detail' })).toBeChecked();
		const table = counts.getByRole('region', { name: 'Line and paragraph counts' });
		await expect(table.getByRole('row').last().getByRole('cell')).toHaveText(['2', '2', '9']);
		await expect(counts).toContainText('3 lines · 1 blank');
		await page.getByRole('radio', { name: 'None', exact: true }).click();
		await expect(counts).not.toContainText('X (Twitter) post');
		await page.getByRole('radio', { name: 'Extended', exact: true }).click();
		await expect(counts).toContainText('Bluesky UTF-8 bytes');
		await expectAccessible(page);
		await page.getByRole('button', { name: 'Word counter', exact: true }).click();
		const report = (await save(page)).data.toString();
		expect(report).toContain('1\t1\t1\t5\n2\t-\t0\t0\n3\t2\t2\t9');
		expect(report).toMatch(/Bluesky UTF-8 bytes\s+24 \/ 3,000/);
		expect(report).toContain('Threads post');
	});

	test('creates URL slugs, dot and path cases line by line', async ({ page }) => {
		await page.goto('tools/case-converter');
		await page.getByLabel('Your text').fill('CrèmeBrûlée\nCity map');
		const preview = page.getByLabel('Result preview');
		for (const [mode, expected] of [
			['dot.case', 'crème.brûlée\ncity.map'],
			['path/case', 'crème/brûlée\ncity/map'],
			['URL slug', 'creme-brulee\ncity-map']
		] as const) {
			await page.getByRole('button', { name: mode, exact: true }).click();
			await expect(preview).toHaveValue(expected);
		}
		await page.getByRole('button', { name: 'Case converter', exact: true }).click();
		expect((await save(page)).data.toString()).toBe('creme-brulee\ncity-map');
	});

	test('cleans pasted tags, smart punctuation and numbering without fetching content', async ({
		page
	}) => {
		await page.goto('tools/clean-sort-text');
		await page
			.getByLabel('Your text')
			.fill(
				'<p>5) “Hi…”</p><img src="https://example.test/pic"><script>ignored</script><p>8. A—B</p>'
			);
		await page.getByRole('button', { name: /More options/ }).click();
		for (const name of [
			'Remove HTML tags',
			'Replace smart quotes with straight quotes',
			'Simplify dashes and ellipses',
			'Remove line numbers',
			'Number the lines'
		]) {
			await page.getByText(name, { exact: true }).click();
			await expect(page.getByRole('switch', { name, exact: true })).toBeChecked();
		}
		await page.getByLabel('First line number').fill('12');
		await page.getByLabel('First line number').press('Tab');
		const expected = '12. "Hi..."\n13. A-B';
		await expect(page.getByLabel('Result preview')).toHaveValue(expected);
		await page.getByRole('button', { name: 'Clean & sort text', exact: true }).click();
		expect((await save(page)).data.toString()).toBe(expected);
	});

	test('word counter counts as you type and saves a report @smoke', async ({ page }) => {
		await page.goto('tools/word-counter');
		await page
			.getByLabel('Your text')
			.fill('Hello world. This is Tiffin!\n\nSecond paragraph here.');
		const counts = page.getByRole('region', { name: 'Live counts' });
		await expect(counts.locator('.tile', { hasText: 'Words' }).locator('dd')).toHaveText('8');
		await page.getByRole('button', { name: 'Word counter', exact: true }).click();
		const out = await save(page);
		expect(out.name).toBe('text-stats.txt');
		expect(out.data.toString()).toMatch(/Words\s+8/);
	});

	test('case converter previews the chosen case and saves the file', async ({ page }) => {
		await page.goto('tools/case-converter');
		await page.getByLabel('Your text').fill('hello world from tiffin');
		const preview = page.getByLabel('Result preview');
		await page.getByRole('button', { name: 'snake_case', exact: true }).click();
		await expect(preview).toHaveValue('hello_world_from_tiffin');
		await page.getByRole('button', { name: 'Case converter', exact: true }).click();
		const out = await save(page);
		expect(out.name).toBe('text-snake.txt');
		expect(out.data.toString()).toBe('hello_world_from_tiffin');
	});

	test('clean & sort removes duplicates and sorts', async ({ page }) => {
		await page.goto('tools/clean-sort-text');
		await page.getByLabel('Your text').fill('banana\napple\nbanana\n\ncherry');
		await page.getByLabel('Sort', { exact: true }).selectOption('az');
		await expect(page.getByLabel('Result preview')).toHaveValue('apple\nbanana\ncherry');
		await expect(page.getByText('1 duplicate removed')).toBeVisible();
		await page.getByRole('button', { name: 'Clean & sort text', exact: true }).click();
		const out = await save(page);
		expect(out.name).toBe('lines-clean.txt');
		expect(out.data.toString()).toBe('apple\nbanana\ncherry');
	});

	test('a runaway regular expression is stopped and the page stays responsive', async ({
		page,
		browserName
	}) => {
		await page.goto('tools/clean-sort-text');
		await page.getByLabel('Your text').fill('a'.repeat(40) + '!');
		await page.getByLabel('Find', { exact: true }).fill('^(a+)+$');
		await page.getByRole('button', { name: /More options/ }).click();
		await page.getByText('Find is a regular expression').click();
		// WebKit abandons runaway patterns in workers by itself; V8 needs the preview's time limit.
		if (browserName === 'chromium') await expect(page.getByText(/took too long/)).toBeVisible();
		await page.getByLabel('Find', { exact: true }).fill('a');
		await expect(page.getByText('40 replaced')).toBeVisible();
	});
});

test.describe('barcodes', () => {
	test('makes a scannable EAN-13 with its check digit', async ({ page }) => {
		await page.goto('tools/barcode-generator');
		await page.getByLabel('Your text').fill('590123412345');
		await page.getByLabel('Type', { exact: true }).selectOption('EAN13');
		await expect(page.getByRole('img', { name: 'EAN-13 for 5901234123457' })).toBeVisible();
		await page.getByRole('button', { name: 'Barcode generator', exact: true }).click();
		const out = await save(page);
		expect(out.name).toBe('5901234123457.png');
		expect(out.data.subarray(1, 4).toString()).toBe('PNG');
		await page.goto('tools/qr-codes');
		await page.getByRole('radio', { name: 'Scan' }).click();
		await page
			.locator('input[type=file]')
			.first()
			.setInputFiles([{ name: 'code.png', mimeType: 'image/png', buffer: out.data }]);
		await expect(page.getByText('5901234123457').last()).toBeVisible();
	});

	test('flags a wrong check digit in the preview', async ({ page }) => {
		await page.goto('tools/barcode-generator');
		await page.getByLabel('Type', { exact: true }).selectOption('EAN13');
		await page.getByLabel('Your text').fill('5901234123450\n4006381333931');
		const preview = page.getByRole('region', { name: 'Barcode preview' });
		await expect(preview).toContainText('the last digit should be 7');
		await expect(page.getByRole('img', { name: 'EAN-13 for 4006381333931' })).toBeVisible();
	});
});

test.describe('hidden metadata', () => {
	test('shows and removes Word document metadata', async ({ page }) => {
		await page.goto('tools/remove-hidden-metadata');
		await page
			.locator('input[type=file]')
			.first()
			.setInputFiles([{ name: 'plan.docx', mimeType: DOCX_MIME, buffer: makeDocx() }]);
		const report = page.getByRole('region', { name: 'Hidden metadata found' });
		await expect(report).toContainText('Priya K');
		await expect(report).toContainText('Acme Pvt Ltd');
		await expect(report).toContainText('42 min');
		await page.getByRole('button', { name: 'Remove hidden metadata', exact: true }).click();
		const out = await save(page);
		expect(out.name).toBe('plan.docx');
		await page.getByRole('button', { name: 'Clear', exact: true }).click();
		await page
			.locator('input[type=file]')
			.first()
			.setInputFiles([{ name: 'plan.docx', mimeType: DOCX_MIME, buffer: out.data }]);
		await expect(report).toContainText('Nothing hidden found');
	});

	test('the “Clean before you send” recipe cleans every file and zips them', async ({ page }) => {
		const doc = await PDFDocument.create();
		doc.addPage([300, 300]);
		doc.setAuthor('Priya K');
		await page.goto('recipes/clean-before-you-send');
		await page
			.locator('input[type=file]')
			.first()
			.setInputFiles([
				{ name: 'plan.docx', mimeType: DOCX_MIME, buffer: makeDocx() },
				pdfFile('review.pdf', Buffer.from(await doc.save()))
			]);
		await page.getByRole('button', { name: 'Run on 2 files' }).click();
		const out = await save(page);
		expect(out.name).toBe('clean-files.zip');
		const files = readZip(out.data);
		expect(Object.keys(files).sort()).toEqual(['plan.docx', 'review.pdf']);
		expect(readZip(files['plan.docx']!)['docProps/core.xml']!.toString()).not.toContain('Priya K');
		const pdf = await PDFDocument.load(files['review.pdf']!);
		expect(pdf.getAuthor()).toBeUndefined();
	});
});

// One page per test: leaving a page while its studio is still loading makes WebKit report the aborted import.
test.describe('catalogue shortcuts', () => {
	test('JWT decoder opens on the JWT tab @smoke', async ({ page }) => {
		await page.goto('tools/jwt-decoder');
		await expect(page.locator('h1')).toHaveText('JWT decoder');
		await expect(page.getByRole('region', { name: 'Payload', exact: true })).toContainText(
			'John Doe'
		);
	});

	test('UUID generator opens on the UUID tab @smoke', async ({ page }) => {
		await page.goto('tools/uuid-generator');
		await expect(page.locator('pre.uuids')).toContainText(/[0-9a-f]{8}-[0-9a-f]{4}-7/);
	});

	test('YAML to JSON works both ways @smoke', async ({ page }) => {
		await page.goto('tools/yaml-to-json-converter');
		await expect(page.locator('pre.out')).toContainText('"city": "Pune"');
		await page.locator('#json-in').fill('{"name":"Tiffin","tags":["fast"]}');
		await expect(page.locator('pre.out')).toContainText('name: Tiffin');
	});

	test('CSV to JSON works both ways @smoke', async ({ page }) => {
		await page.goto('tools/csv-to-json-converter');
		await expect(page.locator('pre.out')).toContainText('"price": 180');
		await page.locator('#json-in').fill('[{"a":1,"b":"x"}]');
		await expect(page.locator('pre.out')).toContainText('a,b');
	});
});
