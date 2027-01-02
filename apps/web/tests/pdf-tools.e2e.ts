import { readFileSync } from 'node:fs';
import type { Download, Page } from '@playwright/test';
import {
	PDFArray,
	PDFDict,
	PDFDocument,
	PDFName,
	PDFRawStream,
	PDFString,
	StandardFonts
} from '@cantoo/pdf-lib';
import {
	downloaded,
	dragAcross,
	expect,
	holdFrames,
	makeReportPdf,
	pdfFile,
	readZip,
	test
} from './fixtures';
import { imagePixels, pdfInside, pdfjsText } from './formats';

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

test.describe('PDFs for other people', () => {
	const n = PDFName.of;

	test('a redacted page leaves nothing in the file, whatever other pages share with it @smoke', async ({
		page
	}) => {
		const doc = await PDFDocument.create();
		const font = await doc.embedFont(StandardFonts.Helvetica);
		const [first, second, third, fourth] = [0, 1, 2, 3].map(() => doc.addPage([400, 300]));
		first!.drawText('Public notes', { x: 30, y: 240, size: 18, font });
		second!.drawText('Write to asha@example.com', { x: 30, y: 240, size: 18, font });
		third!.drawText('Appendix', { x: 30, y: 240, size: 18, font });
		// Two answers of one person, on two pages.
		const box = { x: 30, y: 100, width: 200, height: 24 };
		const city = doc.getForm().createTextField('person.city');
		city.setText('Pune');
		city.addToPage(first!, box);
		const code = doc.getForm().createTextField('person.code');
		code.setText('Private code 7431');
		code.addToPage(second!, box);
		// Only the answer tells an address here.
		fourth!.drawText('Contact', { x: 30, y: 240, size: 18, font });
		const contact = doc.getForm().createTextField('person.contact');
		contact.setText('ravi@example.com');
		contact.addToPage(fourth!, box);
		// One set of pictures for all pages.
		const { context } = doc;
		const hidden = context.register(
			context.stream('Private picture', {
				Type: 'XObject',
				Subtype: 'Image',
				Width: 1,
				Height: 1,
				ColorSpace: 'DeviceGray',
				BitsPerComponent: 8
			})
		);
		for (const p of [first!, second!, third!]) p.node.setXObject(n('Card'), hidden);
		first!.node.addAnnot(
			context.register(
				context.obj({
					Type: 'Annot',
					Subtype: 'Link',
					Rect: [30, 230, 200, 260],
					Dest: [second!.ref, 'Fit']
				})
			)
		);
		// A stamp on a page of its own.
		const look = context.stream('BT /F 14 Tf 10 20 Td (Seen by Meera) Tj ( Iyer) Tj ET', {
			Type: 'XObject',
			Subtype: 'Form',
			BBox: [0, 0, 200, 50],
			Resources: { Font: { F: font.ref } }
		});
		const stamped = doc.addPage([300, 300]);
		stamped.node.addAnnot(
			context.register(
				context.obj({
					Type: 'Annot',
					Subtype: 'Stamp',
					Rect: [50, 100, 250, 150],
					AP: { N: context.register(look) }
				})
			)
		);
		const source = Buffer.from(await doc.save());
		const secret = /(?:asha|ravi)@example\.com|Private code|Private picture|Seen by Meera/g;
		expect(new Set((await pdfInside(source)).match(secret)).size).toBe(5);

		await page.goto('tools/redact-pdf');
		await page.locator('input[type=file]').first().setInputFiles(pdfFile('notes.pdf', source));
		await page.getByLabel(/words/i).first().fill('Meera Iyer');
		await expect(page.getByRole('region', { name: 'Redaction preview' })).toContainText('3 found');
		const download = await runAndSave(page, 'Redact PDF');
		expect(download.suggestedFilename()).toBe('notes-redacted.pdf');
		const data = await downloaded(download);
		expect((await pdfInside(data)).match(secret)).toBeNull();
		expect((await pdfjsText(data)).split('\n').filter(Boolean)).toEqual([
			'Public notes',
			'Appendix'
		]);
		const pages = (await PDFDocument.load(data)).getPages();
		const links = pages[0]!.node.Annots()!.asArray();
		const link = links
			.map((_, i) => pages[0]!.node.Annots()!.lookup(i, PDFDict))
			.find((note) => note.has(n('Dest')));
		expect(link!.lookup(n('Dest'), PDFArray).get(0)).toBe(pages[1]!.ref);

		// A page that doesn't say it's a page: some readers count it, and others don't.
		const damaged = Buffer.from(await doc.save({ useObjectStreams: false }))
			.toString('latin1')
			.replace('/Type /Page\n', '/Kind /Page\n');
		await page.getByRole('button', { name: 'Clear', exact: true }).click();
		await page
			.locator('input[type=file]')
			.first()
			.setInputFiles(pdfFile('damaged.pdf', Buffer.from(damaged, 'latin1')));
		await expect(page.getByRole('region', { name: 'Redaction preview' })).toContainText('3 found');
		const safe = await downloaded(await runAndSave(page, 'Redact PDF'));
		expect((await pdfInside(safe)).match(secret)).toBeNull();
		expect((await PDFDocument.load(safe)).getPageCount()).toBe(5);
		expect(await pdfjsText(safe)).toContain('Appendix');
	});

	test('a signed PDF can be redacted and filled in, with what its signature shows', async ({
		page
	}) => {
		const signed = pdfFile(
			'notice.pdf',
			readFileSync('../../packages/tools/test/fixtures/signed.pdf')
		);
		const note = page.getByText(/In the copy you save, the signature can’t be verified any more/);
		await page.goto('tools/redact-pdf');
		await page.locator('input[type=file]').first().setInputFiles(signed);
		await page.getByLabel(/words/i).first().fill('Meera');
		await expect(page.getByRole('region', { name: 'Redaction preview' })).toContainText('1 found');
		const redacted = await downloaded(await runAndSave(page, 'Redact PDF'));
		await expect(note).toBeVisible();
		// The name was in the signature's certificate, too.
		expect(await pdfInside(signed.buffer)).toMatch(/Meera Iyer/);
		expect(await pdfInside(redacted)).not.toMatch(/Meera|ByteRange/);

		await page.goto('tools/fill-sign-pdf');
		await page.locator('input[type=file]').first().setInputFiles(signed);
		await expect(note).toBeVisible();
		await page.getByRole('button', { name: 'Tick', exact: true }).click();
		await page.getByRole('region', { name: 'Page 1' }).click({ position: { x: 40, y: 90 } });
		const [download] = await Promise.all([
			page.waitForEvent('download'),
			page.getByRole('button', { name: 'Save PDF' }).click()
		]);
		const filled = await downloaded(download);
		expect(await pdfInside(filled)).not.toMatch(/ByteRange/);
		expect(await pdfjsText(filled)).toMatch(/Digitally signed by Meera Iyer/);
	});

	test('the redaction preview searches again without an error, but draws its pages only once', async ({
		page
	}) => {
		const { held, release } = await holdFrames(page);
		await page.goto('tools/redact-pdf');
		await page
			.locator('input[type=file]')
			.first()
			.setInputFiles(pdfFile('report.pdf', await makeReportPdf()));
		await expect.poll(held).toBeGreaterThan(0);
		await page.getByLabel(/words/i).first().fill('Delhi');
		await release();
		const preview = page.getByRole('region', { name: 'Redaction preview' });
		await expect(preview).toContainText('2 found');
		// What was found shows before the page is drawn.
		await expect(preview.getByRole('img').first()).toBeVisible();
		const drawn = () =>
			preview.getByRole('img').evaluateAll((all: HTMLImageElement[]) => all.map((i) => i.src));
		const first = await drawn();
		await page.getByLabel(/words/i).first().fill('');
		await expect(preview).toContainText('0 found');
		expect(await drawn()).toEqual(first);
		// An error would be the only one.
		await expect(preview.getByRole('paragraph')).toHaveCount(0);
	});

	test('compressing keeps a photo the way up the page shows it', async ({ page }) => {
		await page.goto('tools/compress-pdf');
		// Red on the left, blue on the right, with a grain that makes it large enough to compress.
		const plain = Buffer.from(
			await page.evaluate(async () => {
				const canvas = new OffscreenCanvas(900, 600);
				const g = canvas.getContext('2d')!;
				for (let x = 0; x < 900; x += 4)
					for (let y = 0; y < 600; y += 4) {
						const light = Math.random() * 60;
						g.fillStyle = x < 450 ? `rgb(200 ${light} ${light})` : `rgb(${light} ${light} 200)`;
						g.fillRect(x, y, 4, 4);
					}
				const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.95 });
				return [...new Uint8Array(await blob.arrayBuffer())];
			})
		);
		// What a phone adds: that the photo needs a quarter turn. PDF readers show it as it is.
		const turn = Buffer.from(
			'ffe1002245786966000049492a0008000000010012010300010000000600000000000000',
			'hex'
		);
		const photo = Buffer.concat([plain.subarray(0, 2), turn, plain.subarray(2)]);
		const doc = await PDFDocument.create();
		doc.addPage([450, 300]).drawImage(await doc.embedJpg(photo), {
			x: 0,
			y: 0,
			width: 450,
			height: 300
		});
		await page
			.locator('input[type=file]')
			.first()
			.setInputFiles(pdfFile('photo.pdf', Buffer.from(await doc.save())));
		const out = await PDFDocument.load(await downloaded(await runAndSave(page, 'Compress PDF')));
		const [picture] = out.context
			.enumerateIndirectObjects()
			.map(([, object]) => object)
			.filter((object) => object instanceof PDFRawStream && object.dict.has(n('Width')));
		const small = Buffer.from((picture as PDFRawStream).contents);
		expect(small.length).toBeLessThan(photo.length * 0.8);
		const { pixels, ...size } = await imagePixels(page, small, [
			[60, 540],
			[840, 60],
			[840, 540]
		]);
		expect(size).toEqual({ width: 900, height: 600 });
		const colour = ([red, , blue]: number[]) => (red! > 120 ? 'red' : blue! > 120 ? 'blue' : '?');
		expect(pixels.map(colour)).toEqual(['red', 'blue', 'blue']);
	});

	test('a PDF’s author and history leave the file, not only its index', async ({ page }) => {
		const doc = await PDFDocument.create();
		doc.addPage([400, 300]).drawText('Kept', { x: 30, y: 240, size: 18 });
		doc.setAuthor('Private author');
		const { context } = doc;
		doc.catalog.set(
			n('Metadata'),
			context.register(
				context.stream('<x:xmpmeta>Private history</x:xmpmeta>', {
					Type: 'Metadata',
					Subtype: 'XML'
				})
			)
		);
		context.register(context.obj({ Draft: PDFString.of('Private draft') }));
		const source = pdfFile('report.pdf', Buffer.from(await doc.save()));
		expect(new Set((await pdfInside(source.buffer)).match(/Private \w+/g)).size).toBe(3);
		for (const [slug, action] of [
			['remove-hidden-metadata', 'Remove hidden metadata'],
			['compress-pdf', 'Compress PDF']
		] as const) {
			await page.goto(`tools/${slug}`);
			await page.locator('input[type=file]').first().setInputFiles(source);
			const data = await downloaded(await runAndSave(page, action));
			expect(await pdfInside(data), action).not.toContain('Private');
			expect(await pdfjsText(data)).toContain('Kept');
		}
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
