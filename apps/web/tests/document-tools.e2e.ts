import { PDFDocument, StandardFonts } from '@cantoo/pdf-lib';
import type { Page } from '@playwright/test';
import {
	downloaded,
	expect,
	makeDocx,
	makePdf,
	makePng,
	makeZip,
	pageCount,
	pdfFile,
	readZip,
	test
} from './fixtures';
import { expectAccessible, pdfjsText } from './formats';
import { keepShelf, narrow } from './publishing';

// Split PDF, blank page removal, PDF to PowerPoint, Compress Office files and WhatsApp chat to PDF.

const input = (page: Page) => page.locator('main input[type=file]').first();
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const results = (page: Page) => page.getByRole('region', { name: 'Results', exact: true });

async function save(page: Page, name: string) {
	const [file] = await Promise.all([page.waitForEvent('download'), button(page, name).click()]);
	return { name: file.suggestedFilename(), data: await downloaded(file) };
}

/** Nothing went onto the shelf, though the visitor keeps one. */
const shelved = (page: Page) => page.evaluate(() => sessionStorage.getItem('test:shelf-write'));

test.beforeEach(async ({ page, isMobile }) => {
	await narrow({ page, isMobile });
	await keepShelf(page);
});

async function withBlankPage() {
	const doc = await PDFDocument.create();
	const font = await doc.embedFont(StandardFonts.Helvetica);
	for (const label of ['First', '', 'Last']) {
		const page = doc.addPage([400, 560]);
		if (label) page.drawText(label, { x: 40, y: 480, size: 24, font });
	}
	return pdfFile('minutes.pdf', Buffer.from(await doc.save()));
}

test('Split PDF: at blank pages and bookmarks, with the parts shown first', async ({ page }) => {
	await page.goto('tools/split-pdf');
	await button(page, 'Try a sample').click();
	const plan = page.getByRole('region', { name: 'Files to make' }).getByRole('status');
	const by = page.getByRole('combobox', { name: 'Split by', exact: true });
	await by.selectOption('bookmarks');
	await expect(plan).toHaveText('Makes 3 files');
	await by.selectOption('blank');
	await expect(plan).toHaveText('Makes 3 files · Left out: 3, 6');
	await expectAccessible(page);
	await button(page, 'Split PDF').click();
	await expect(results(page)).toContainText('3 files ready');
	const all = await save(page, 'Download all (.zip)');
	const counts = await Promise.all(Object.values(readZip(all.data)).map(pageCount));
	expect(counts).toEqual([2, 2, 1]);
	expect(await shelved(page)).toBeNull();
});

test('Organize pages removes blank pages and says which', async ({ page }) => {
	await page.goto('tools/organize-pages');
	await input(page).setInputFiles(await withBlankPage());
	await page.getByRole('combobox', { name: 'Action', exact: true }).selectOption('blank');
	await expect(button(page, 'Change the selection')).toBeVisible();
	await button(page, 'Organize pages').click();
	await expect(page.getByText('removed 1 blank page(s), 2. Kept 2.')).toBeVisible();
	expect(await pageCount((await save(page, 'Download')).data)).toBe(2);
	// As fixed page numbers, the blank page of this PDF would be a written one of the next.
	await input(page).setInputFiles(pdfFile('letter.pdf', await makePdf(['One', 'Two', 'Three'])));
	await expect(page.getByText('1 blank page(s) to remove: 2')).toBeVisible();
	await expect(button(page, 'Change the selection')).toHaveCount(0);
});

test('PDF to PowerPoint: text to edit, a separate picture, and word about scans', async ({
	page
}) => {
	await page.goto('tools/pdf-to-powerpoint');
	await button(page, 'Try a sample').click();
	await expect(page.getByText('Makes 3 slides · 33.9 × 19.1 cm · 16:9')).toBeVisible();
	await expectAccessible(page);
	await button(page, 'PDF to PowerPoint').click();
	const deck = await save(page, 'Download');
	expect(deck.name).toBe('balcony-garden-talk.pptx');
	const parts = readZip(deck.data);
	const slide = (n: number) => parts[`ppt/slides/slide${n}.xml`]!.toString();
	expect(parts['ppt/presentation.xml']!.toString()).toContain('cx="12192000" cy="6858000"');
	expect(slide(1)).toMatch(/type="title".*<a:t>Grow food on a balcony<\/a:t>/);
	expect(slide(2)).toContain('descr="Picture from page 2"');
	expect(slide(3)).toContain('<a:hlinkClick ');

	const scan = await PDFDocument.create();
	const picture = await scan.embedPng(makePng(300, 400));
	scan.addPage([300, 400]).drawImage(picture, { x: 0, y: 0, width: 300, height: 400 });
	await button(page, 'Clear sample').click();
	await input(page).setInputFiles(pdfFile('scan.pdf', Buffer.from(await scan.save())));
	await expect(page.getByText('This PDF has no text to edit')).toBeVisible();
	await button(page, 'Open in OCR PDF').click();
	await expect(page).toHaveURL(/ocr-pdf$/);
	await expect(page.getByText('scan.pdf').first()).toBeVisible();
	expect(await shelved(page)).toBeNull();
});

test('Compress Office files: smaller pictures, the same text, signed files left alone', async ({
	page
}) => {
	await page.goto('tools/compress-office-files');
	await button(page, 'Try a sample').click();
	const contents = page.getByRole('region', { name: 'What takes the space' });
	await expect(contents).toContainText('Pictures (2)');
	await expectAccessible(page);
	await button(page, 'Compress Office files').click();
	const small = await save(page, 'Download');
	expect(small.name).toBe('garden-album-compressed.pptx');
	expect(small.data.length).toBeLessThan(600_000);
	const slide = readZip(small.data)['ppt/slides/slide1.xml']!.toString();
	expect(slide).toContain('<a:t>The garden in June</a:t>');

	const signed = makeZip({ ...readZip(makeDocx()), '_xmlsignatures/origin.sigs': 'x' });
	await button(page, 'Clear sample').click();
	await input(page).setInputFiles({ name: 'contract.docx', mimeType: '', buffer: signed });
	await expect(contents).toContainText('“contract.docx” is digitally signed');
	expect(await shelved(page)).toBeNull();
});

test('Compress Office files says so when its code for pictures can’t load', async ({
	page,
	guard,
	browserName
}) => {
	test.skip(browserName !== 'chromium', 'What a worker loads can only be blocked in Chromium.');
	guard.allow(/^Failed to load resource|wasm/);
	await page.route(/\.wasm$/, (route) => route.abort());
	await page.goto('tools/compress-office-files');
	await button(page, 'Try a sample').click();
	await button(page, 'Compress Office files').click();
	await expect(page.getByRole('alert')).toContainText("This tool couldn't load.");
});

test('WhatsApp chat to PDF: readable, without phone numbers, and gone afterwards', async ({
	page
}) => {
	const chat = [
		'12/08/2023, 21:41 - Meera created group "Trip"',
		'13/08/2023, 09:05 - Meera: Tickets are booked! 🎉',
		'Call me on +91 98765 43210, or Ravi-9876543210',
		'13/08/2023, 09:06 - +91 98765 43210: नमस्ते, मैं आ रहा हूँ',
		'13/08/2023, 09:07 - Meera: IMG-20230813-WA0001.png (file attached)',
		'14/08/2023, 10:00 - Meera: Another day'
	].join('\n');
	const buffer = makeZip({
		// Marks around a name, and a colon in one, are fine in a ZIP that's only read.
		'WhatsApp Chat with \u202aTrip\u202c.txt': chat,
		'00000005-Agenda 10:30.pdf': 'x',
		'IMG-20230813-WA0001.png': makePng(120, 90)
	});
	await page.goto('tools/whatsapp-chat-to-pdf');
	await expect(page.getByText('Tiffin isn’t connected with WhatsApp.').first()).toBeVisible();
	await input(page).setInputFiles({
		name: 'WhatsApp Chat with Trip.zip',
		mimeType: 'application/zip',
		buffer
	});
	await expect(page.getByText('5 messages from 2 people')).toBeVisible();
	const order = page.getByRole('combobox', { name: 'Dates are written', exact: true });
	await order.selectOption('ymd');
	await expect(page.getByRole('alert')).toContainText('Choose another date order');
	await order.selectOption('dmy');
	await page.getByRole('combobox', { name: 'Your messages', exact: true }).selectOption('Meera');
	await page.getByRole('checkbox', { name: 'Hide phone numbers' }).check();
	await page.getByLabel('End date', { exact: true }).fill('2023-08-13');
	await expect(page.getByText('4 messages selected')).toBeVisible();
	await button(page, 'Make the PDF').click();
	await expect(page.getByRole('img', { name: 'Page 1', exact: true })).toBeVisible();
	await expectAccessible(page);
	const pdf = await save(page, 'Download PDF');
	expect(pdf.name).toBe('Trip.pdf');
	const text = (await pdfjsText(pdf.data)).replace(/\s+/g, ' ');
	for (const words of [
		'Tickets are booked!',
		'Call me on Person 1, or Ravi-[number hidden]',
		'नमस्ते, मैं आ रहा हूँ'
	])
		expect(text).toContain(words);
	expect(text).not.toMatch(/98765|Another day/);

	expect(await shelved(page)).toBeNull();
	const kept = await page.evaluate(() => JSON.stringify([{ ...localStorage }, location.href]));
	expect(kept).not.toMatch(/Meera|Tickets|98765|Trip/);
	await page.reload();
	await expect(page.getByText('Select an exported chat')).toBeVisible();
});

test('a file that isn’t a chat is refused with a way forward', async ({ page }) => {
	await page.goto('tools/whatsapp-chat-to-pdf');
	await input(page).setInputFiles({
		name: 'list.txt',
		mimeType: 'text/plain',
		buffer: Buffer.from('milk\nbread')
	});
	await expect(page.getByRole('alert')).toContainText('No WhatsApp messages found');
	await input(page).setInputFiles(pdfFile('a.pdf', await makePdf(['x'])));
	await expect(page.getByRole('alert')).toBeVisible();
});
