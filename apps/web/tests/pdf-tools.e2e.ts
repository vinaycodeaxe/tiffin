import type { Download, Page } from '@playwright/test';
import { downloaded, dragAcross, expect, makeReportPdf, pdfFile, readZip, test } from './fixtures';
import { pdfjsText } from './formats';

async function runAndSave(page: Page, button: string): Promise<Download> {
	await page.getByRole('button', { name: button, exact: true }).click();
	const [download] = await Promise.all([
		page.waitForEvent('download'),
		page.getByRole('button', { name: 'Download', exact: true }).click()
	]);
	return download;
}

test.describe('PDF to documents', () => {
	test('PDF to Word rebuilds headings, paragraphs and tables @smoke', async ({ page }) => {
		await page.goto('tools/pdf-to-word');
		await page
			.locator('input[type=file]')
			.first()
			.setInputFiles([pdfFile('report.pdf', await makeReportPdf())]);
		const download = await runAndSave(page, 'PDF to Word');
		expect(download.suggestedFilename()).toBe('report.docx');
		const parts = readZip(await downloaded(download));
		const xml = parts['word/document.xml']!.toString();
		expect(xml).toContain('w:val="Heading1"');
		expect(xml).toContain('Quarterly report');
		expect(xml).toContain('across all regions, led by our new stores');
		expect(xml).toContain('<w:tbl>');
		expect(xml).toContain('Delhi');
	});

	test('PDF to Markdown writes headings and a table', async ({ page }) => {
		await page.goto('tools/pdf-to-markdown');
		await page
			.locator('input[type=file]')
			.first()
			.setInputFiles([pdfFile('report.pdf', await makeReportPdf())]);
		const download = await runAndSave(page, 'PDF to Markdown');
		expect(download.suggestedFilename()).toBe('report.md');
		const md = (await downloaded(download)).toString();
		expect(md).toContain('# Quarterly report');
		expect(md).toContain('## Results by city');
		expect(md).toContain('| City | Revenue | Growth |');
		expect(md).toContain('| Pune | 1,200 | 12% |');
	});

	test('PDF to Excel finds the table and keeps amounts as numbers', async ({ page }) => {
		await page.goto('tools/pdf-to-excel');
		await page
			.locator('input[type=file]')
			.first()
			.setInputFiles([pdfFile('report.pdf', await makeReportPdf())]);
		const download = await runAndSave(page, 'PDF to Excel');
		expect(download.suggestedFilename()).toBe('report.xlsx');
		const parts = readZip(await downloaded(download));
		const sheet = parts['xl/worksheets/sheet1.xml']!.toString();
		// 1,200 is stored as the number 1200, not as text.
		expect(sheet).toMatch(/<c r="B2"[^>]*><v>1200<\/v>/);
		const strings = (parts['xl/sharedStrings.xml'] ?? Buffer.from('')).toString() + sheet;
		for (const text of ['City', 'Revenue', 'Pune', 'Delhi', '12%']) expect(strings).toContain(text);
	});

	test('PDF to CSV keeps the cells as printed', async ({ page }) => {
		await page.goto('tools/pdf-to-excel');
		await page
			.locator('input[type=file]')
			.first()
			.setInputFiles([pdfFile('report.pdf', await makeReportPdf())]);
		await page.getByRole('radio', { name: 'CSV' }).check();
		const download = await runAndSave(page, 'PDF to Excel');
		expect(download.suggestedFilename()).toBe('report.csv');
		expect((await downloaded(download)).toString()).toBe(
			'City,Revenue,Growth\r\nPune,"1,200",12%\r\nDelhi,950,8%\r\n'
		);
	});

	test('explains that scans need OCR first', async ({ page }) => {
		const { PDFDocument } = await import('@cantoo/pdf-lib');
		const doc = await PDFDocument.create();
		doc.addPage([300, 300]);
		await page.goto('tools/pdf-to-word');
		await page
			.locator('input[type=file]')
			.first()
			.setInputFiles([pdfFile('scan.pdf', Buffer.from(await doc.save()))]);
		await page.getByRole('button', { name: 'PDF to Word', exact: true }).click();
		await expect(page.getByRole('alert')).toContainText('looks like a scan');
		await expect(page.getByRole('alert')).toContainText('OCR PDF');
	});
});

test.describe('PDF page tools', () => {
	test('prints a six-up Letter handout and a duplex booklet', async ({ page }) => {
		const { PDFDocument } = await import('@cantoo/pdf-lib');
		const { makePdf } = await import('./fixtures');
		const notes = pdfFile('notes.pdf', await makePdf([...'ABCDEFG']));
		await page.goto('tools/pdf-pages-per-sheet');
		await page.locator('input[type=file]').first().setInputFiles(notes);
		await page.getByRole('radio', { name: '6', exact: true }).press('Space');
		await page.getByRole('radio', { name: 'US Letter' }).click();
		const handout = await runAndSave(page, 'PDF pages per sheet');
		expect(handout.suggestedFilename()).toBe('notes-6-up.pdf');
		const data = await downloaded(handout);
		const sheets = await PDFDocument.load(data);
		expect(sheets.getPageCount()).toBe(2);
		expect(sheets.getPage(0).getSize()).toEqual({ width: 792, height: 612 });
		expect((await pdfjsText(data)).replace(/\s/g, '')).toBe('ABCDEFG');

		await page.goto('tools/pdf-booklet-maker');
		await expect(page.getByText(/flip on the short edge/i)).toBeVisible();
		await page.locator('input[type=file]').first().setInputFiles(notes);
		const book = await runAndSave(page, 'PDF booklet maker');
		expect(book.suggestedFilename()).toBe('notes-booklet.pdf');
		const output = await downloaded(book);
		expect((await PDFDocument.load(output)).getPageCount()).toBe(4);
		expect((await pdfjsText(output)).replace(/\s/g, '')).toBe('ABGFCDE');
	});

	test('crops margins on every page', async ({ page }) => {
		const { PDFDocument } = await import('@cantoo/pdf-lib');
		const { makePdf } = await import('./fixtures');
		await page.goto('tools/crop-pdf');
		await page
			.locator('input[type=file]')
			.first()
			.setInputFiles([pdfFile('letter.pdf', await makePdf(['One', 'Two']))]);
		await expect(page.getByRole('region', { name: 'Crop preview' }).locator('img')).toHaveCount(2);
		await page.getByLabel(/^Top\b/).fill('20');
		await page.getByLabel(/^Top\b/).blur();
		const download = await runAndSave(page, 'Crop PDF');
		expect(download.suggestedFilename()).toBe('letter-cropped.pdf');
		const doc = await PDFDocument.load(await downloaded(download));
		const box = doc.getPage(1).getCropBox();
		expect(box.x).toBeCloseTo(28.35, 1);
		expect(box.width).toBeCloseTo(400 - 56.69, 1);
		expect(box.height).toBeCloseTo(560 - 28.35 - 56.69, 1);
	});

	test('crops to an area drawn on the preview', async ({ page }) => {
		const { PDFDocument } = await import('@cantoo/pdf-lib');
		const { makePdf } = await import('./fixtures');
		await page.goto('tools/crop-pdf');
		await page
			.locator('input[type=file]')
			.first()
			.setInputFiles([pdfFile('flyer.pdf', await makePdf(['Flyer']))]);
		await page.getByRole('radio', { name: 'Draw an area' }).click();
		const surface = page.getByRole('button', { name: /drag to draw the area/ });
		await expect(surface.locator('img')).toBeVisible();
		await dragAcross(page, surface, [0.25, 0.25], [0.75, 0.75]);
		await expect(page.getByText('No area yet')).toHaveCount(0);
		const download = await runAndSave(page, 'Crop PDF');
		const box = (await PDFDocument.load(await downloaded(download))).getPage(0).getCropBox();
		expect(box.width).toBeCloseTo(200, -1);
		expect(box.height).toBeCloseTo(280, -1);
	});

	test('compares two versions page by page and line by line', async ({ page }) => {
		const { makePdf } = await import('./fixtures');
		await page.goto('tools/compare-pdfs');
		await page
			.locator('input[type=file]')
			.first()
			.setInputFiles([
				pdfFile('v1.pdf', await makePdf(['Total 100', 'Same page'])),
				pdfFile('v2.pdf', await makePdf(['Total 120', 'Same page']))
			]);
		await page.getByRole('button', { name: 'Compare PDFs', exact: true }).click();
		const [txt] = await Promise.all([
			page.waitForEvent('download'),
			page.getByRole('button', { name: 'Download v1-vs-v2-changes.txt' }).click()
		]);
		const text = (await downloaded(txt)).toString();
		expect(text).toContain('@@ Page 1 @@\n- Total 100\n+ Total 120');
		const [report] = await Promise.all([
			page.waitForEvent('download'),
			page.getByRole('button', { name: 'Download v1-vs-v2.pdf' }).click()
		]);
		const { PDFDocument } = await import('@cantoo/pdf-lib');
		// A summary page plus one overlay for the changed page.
		expect((await PDFDocument.load(await downloaded(report))).getPageCount()).toBe(2);
	});

	test('a page corner can be dragged into place', async ({ page }) => {
		const { documentPhoto, pngFile } = await import('./fixtures');
		await page.goto('tools/scan-to-pdf');
		await page
			.locator('input[type=file]')
			.first()
			.setInputFiles([pngFile('receipt.png', documentPhoto())]);
		const corners = page.getByRole('region', { name: 'Page corners' });
		await expect(corners).toContainText('Page found');
		const handle = corners.getByRole('button', { name: /Top-left corner/ });
		await dragAcross(page, handle, [0.5, 0.5], [2.5, 2]);
		await expect(corners).toContainText('Adjusted');
	});

	test('scans a phone photo into a straightened PDF page', async ({ page }) => {
		const { documentPhoto, pngFile } = await import('./fixtures');
		const { PDFDocument } = await import('@cantoo/pdf-lib');
		await page.goto('tools/scan-to-pdf');
		await page
			.locator('input[type=file]')
			.first()
			.setInputFiles([pngFile('receipt.png', documentPhoto())]);
		const corners = page.getByRole('region', { name: 'Page corners' });
		await expect(corners).toContainText('Page found');
		await expect(corners.getByRole('button', { name: /Top-left corner/ })).toBeVisible();
		await page.getByRole('radio', { name: 'Black & white' }).click();
		const download = await runAndSave(page, 'Scan to PDF');
		expect(download.suggestedFilename()).toBe('scan.pdf');
		expect((await PDFDocument.load(await downloaded(download))).getPageCount()).toBe(1);
		await expect(page.getByText('page found and straightened')).toBeVisible();
	});

	test('prints a spreadsheet as a PDF table', async ({ page }) => {
		const { PDFDocument } = await import('@cantoo/pdf-lib');
		const csv =
			'City,Revenue\n' + Array.from({ length: 60 }, (_, i) => `City ${i},${i * 100}`).join('\n');
		await page.goto('tools/csv-to-pdf');
		await page
			.locator('input[type=file]')
			.first()
			.setInputFiles([{ name: 'sales.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) }]);
		const download = await runAndSave(page, 'CSV to PDF');
		expect(download.suggestedFilename()).toBe('sales.pdf');
		expect((await PDFDocument.load(await downloaded(download))).getPageCount()).toBe(2);
	});
});
