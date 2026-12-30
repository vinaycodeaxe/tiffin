import { readFileSync } from 'node:fs';
import { PDFDocument } from '@cantoo/pdf-lib';
import {
	downloaded,
	expect,
	makePdf,
	makePng,
	pageCount,
	pdfFile,
	pngFile,
	printedPage,
	readZip,
	test,
	textImage
} from './fixtures';
import { pdfjsPieces } from './formats';

// Asset URLs (vendored engines, AI models) that a base path could break: CI runs these under /tiffin.
const BASE = { tag: '@base' };

const QUESTIONS = [
	'Which gas do plants need?',
	'What is the unit of force?',
	'Which metal is liquid?',
	'Where is the Red Fort?',
	'Which planet is largest?',
	'What do bees collect?'
];
/** Their cells are centred. */
const PRICES: [number: number, item: number, price: number, ...cells: string[]][] = [
	[140, 505, 960, 'No.', 'Item', 'Price'],
	[153, 457, 950, '1', 'Basmati rice', '540.00'],
	[153, 481, 950, '2', 'Toor dal', '165.50'],
	[153, 508, 957, '3', 'Tea', '92.00']
];
const SHEET: [width: number, height: number] = [1240, 960];
/**
 * A question paper in two columns, the right one a little lower, and a table with borders below: each text at its place, and
 * how it's read.
 */
const PAPER: [text: string, x: number, y: number][] = [
	['Unit Test', 565, 70],
	...QUESTIONS.flatMap((question, i): [string, number, number][] => {
		const [x, y] = [i < 3 ? 60 : 680, 150 + (i % 3) * 170 + (i < 3 ? 0 : 20)];
		return [
			[`${i + 1}.`, x, y],
			[question, x + 50, y],
			[`[${(i % 3) + 1}]`, x + 460, y],
			['(a) River', x + 50, y + 40],
			['(b) Stone', x + 260, y + 40],
			['(c) Forest', x + 50, y + 80],
			['(d) Window', x + 260, y + 80]
		];
	}),
	...PRICES.flatMap(([a, b, c, ...cells], i) =>
		[a, b, c].map((x, n): [string, number, number] => [cells[n]!, x, 746 + i * 50])
	)
];
const BORDERS: [x: number, y: number, width: number, height: number][] = [
	...[0, 1, 2, 3, 4].map((n): [number, number, number, number] => [60, 710 + n * 50, 1120, 3]),
	...[60, 260, 800, 1177].map((x): [number, number, number, number] => [x, 710, 3, 200])
];
const PAPER_LINES = [
	'Unit Test',
	...QUESTIONS.flatMap((question, i) => [
		`${i + 1}. ${question} [${(i % 3) + 1}]`,
		'(a) River (b) Stone',
		'(c) Forest (d) Window'
	]),
	...PRICES.map(([, , , ...cells]) => cells.join(' '))
];

test.describe('PDF tools', () => {
	test('merge two PDFs in order @smoke', async ({ page }) => {
		await page.goto('tools/merge-pdf');
		await page
			.locator('input[type=file]')
			.first()
			.setInputFiles([
				pdfFile('a.pdf', await makePdf(['A1', 'A2'])),
				pdfFile('b.pdf', await makePdf(['B1']))
			]);
		await page.getByRole('button', { name: 'Merge PDF', exact: true }).click();
		const [download] = await Promise.all([
			page.waitForEvent('download'),
			page.getByRole('button', { name: 'Download', exact: true }).click()
		]);
		expect(download.suggestedFilename()).toBe('merged.pdf');
		expect(await pageCount(await downloaded(download))).toBe(3);
	});

	test('fill a form field and keep it editable', async ({ page }) => {
		await page.addInitScript(() => {
			localStorage.setItem('tiffin:stats', JSON.stringify({ keptLocal: 100 * 2 ** 20 - 1 }));
		});
		await page.goto('tools/fill-sign-pdf');
		await page
			.locator('input[type=file]')
			.first()
			.setInputFiles([pdfFile('form.pdf', await makePdf(['Application'], { form: true }))]);
		await page.getByLabel('full_name', { exact: true }).fill('Priya Kulkarni');
		await page.getByLabel('agree', { exact: true }).check();
		await page.getByLabel('Lock answers (flatten form)').uncheck();
		const [download] = await Promise.all([
			page.waitForEvent('download'),
			page.getByRole('button', { name: 'Save PDF' }).click()
		]);
		// Without a result card, a milestone is a message. This reaches two, and names the last.
		await expect(page.locator('.toast')).toContainText(['100 MB kept off', 'Signed copy saved']);
		const form = (await PDFDocument.load(await downloaded(download))).getForm();
		expect(form.getTextField('full_name').getText()).toBe('Priya Kulkarni');
		expect(form.getCheckBox('agree').isChecked()).toBe(true);
	});

	test('protect then unlock a PDF', async ({ page }) => {
		await page.goto('tools/protect-pdf');
		await page
			.locator('input[type=file]')
			.first()
			.setInputFiles([pdfFile('secret.pdf', await makePdf(['top secret']))]);
		await page
			.getByLabel(/^Password/)
			.first()
			.fill('tiffin-e2e');
		await page.getByRole('button', { name: 'Protect PDF', exact: true }).click();
		const [download] = await Promise.all([
			page.waitForEvent('download'),
			page.getByRole('button', { name: 'Download', exact: true }).click()
		]);
		const locked = await downloaded(download);
		await expect(PDFDocument.load(locked)).rejects.toThrow();
		expect((await PDFDocument.load(locked, { password: 'tiffin-e2e' })).getPageCount()).toBe(1);
	});
});

test.describe('image tools', () => {
	test('compress a PNG @smoke', async ({ page }) => {
		await page.goto('tools/compress-image');
		const input = makePng(900, 600);
		await page
			.locator('input[type=file]')
			.first()
			.setInputFiles([pngFile('banner.png', input)]);
		await page.getByRole('button', { name: 'Compress image', exact: true }).click();
		const [download] = await Promise.all([
			page.waitForEvent('download'),
			page.getByRole('button', { name: 'Download', exact: true }).click()
		]);
		const out = await downloaded(download);
		expect(out.length).toBeGreaterThan(100);
		expect(out.length).toBeLessThan(input.length);
	});

	test('remove the background with on-device AI', BASE, async ({ page, browserName }) => {
		test.skip(browserName !== 'chromium', 'AI models are exercised once, in Chromium');
		test.setTimeout(240_000);
		await page.goto('tools/remove-background');
		await page
			.locator('input[type=file]')
			.first()
			.setInputFiles([pngFile('product.png', makePng(480, 360))]);
		await page.getByRole('button', { name: 'Remove background', exact: true }).click();
		const [download] = await Promise.all([
			page.waitForEvent('download', { timeout: 200_000 }),
			page.getByRole('button', { name: 'Download', exact: true }).click({ timeout: 200_000 })
		]);
		const out = await downloaded(download);
		expect(out.subarray(1, 4).toString()).toBe('PNG');
		expect(out[25]).toBe(6); // RGBA — the background is transparent
	});

	test('read text from an image (OCR)', BASE, async ({ page, browserName }) => {
		test.skip(browserName !== 'chromium', 'OCR engine is exercised once, in Chromium');
		test.setTimeout(240_000);
		await page.goto('tools/image-to-text-ocr');
		const img = await textImage(page, 'HELLO TIFFIN 2025');
		await page
			.locator('input[type=file]')
			.first()
			.setInputFiles([pngFile('note.png', img)]);
		await page.getByRole('button', { name: 'Image to text (OCR)', exact: true }).click();
		await expect(page.getByRole('region', { name: 'Results' })).toContainText(/HELLO\s+TIFFIN/i, {
			timeout: 200_000
		});
	});

	test('save the text of two photos as one Word document (OCR)', async ({ page, browserName }) => {
		test.skip(browserName !== 'chromium', 'OCR engine is exercised once, in Chromium');
		test.setTimeout(240_000);
		await page.goto('tools/image-to-text-ocr');
		const first = await textImage(page, 'HELLO TIFFIN 2025');
		const second = await textImage(page, 'SECOND PAGE');
		await page
			.locator('input[type=file]')
			.first()
			.setInputFiles([pngFile('one.png', first), pngFile('two.png', second)]);
		await page.getByRole('radio', { name: 'Word (.docx)', exact: true }).click();
		// Together they make one file, so the button doesn't count them.
		await page.getByRole('button', { name: 'Image to text (OCR)', exact: true }).click();
		const [download] = await Promise.all([
			page.waitForEvent('download', { timeout: 200_000 }),
			page.getByRole('button', { name: 'Download', exact: true }).click({ timeout: 200_000 })
		]);
		expect(download.suggestedFilename()).toBe('photos.docx');
		const xml = readZip(await downloaded(download))['word/document.xml']!.toString();
		expect(xml).toMatch(/HELLO TIFFIN.*w:type="page".*SECOND PAGE/s);
	});

	test('read a question paper in two columns and a table, everything in its place (OCR)', async ({
		page,
		browserName
	}) => {
		test.skip(browserName !== 'chromium', 'OCR engine is exercised once, in Chromium');
		test.setTimeout(240_000);
		await page.goto('tools/image-to-text-ocr');
		const paper = await printedPage(page, SHEET, PAPER, BORDERS);
		await page
			.locator('input[type=file]')
			.first()
			.setInputFiles([pngFile('paper.png', paper)]);
		for (const format of ['Text (.txt)', 'Word (.docx)']) {
			await page.getByRole('radio', { name: format, exact: true }).click();
			await page.getByRole('button', { name: 'Image to text (OCR)', exact: true }).click();
			const [download] = await Promise.all([
				page.waitForEvent('download', { timeout: 200_000 }),
				page.getByRole('button', { name: 'Download', exact: true }).click({ timeout: 200_000 })
			]);
			const file = await downloaded(download);
			const text = format.includes('txt')
				? file.toString()
				: readZip(file)
						['word/document.xml']!.toString()
						.replace(/<w:br\/>|<\/w:p>/g, '\n')
						.replace(/<[^>]+>/g, '');
			expect(text.trim().split('\n').filter(Boolean)).toEqual(PAPER_LINES);
		}
	});

	test('make a scan searchable, with its words in order and in place (OCR PDF)', async ({
		page,
		browserName
	}) => {
		test.skip(browserName !== 'chromium', 'OCR engine is exercised once, in Chromium');
		test.setTimeout(240_000);
		await page.goto('tools/ocr-pdf');
		const scan = await printedPage(page, SHEET, PAPER, BORDERS, 1.5);
		const doc = await PDFDocument.create();
		const size = { width: SHEET[0] / 2, height: SHEET[1] / 2 };
		doc
			.addPage([size.width, size.height])
			.drawImage(await doc.embedPng(scan), { x: 0, y: 0, ...size });
		await page
			.locator('input[type=file]')
			.first()
			.setInputFiles([pdfFile('scan.pdf', Buffer.from(await doc.save()))]);
		await page.getByRole('button', { name: 'OCR PDF', exact: true }).click();
		const [download] = await Promise.all([
			page.waitForEvent('download', { timeout: 200_000 }),
			page.getByRole('button', { name: 'Download', exact: true }).click({ timeout: 200_000 })
		]);
		const pieces = await pdfjsPieces(await downloaded(download));
		expect(pieces.map(({ text }) => text).join(' ')).toBe(PAPER_LINES.join(' '));
		// Where the first word of each text was drawn, turned with the sheet.
		const [sin, cos] = [Math.sin((1.5 * Math.PI) / 180), Math.cos((1.5 * Math.PI) / 180)];
		for (const [text, left, top] of PAPER) {
			const [x, y] = [left - size.width, top - size.height];
			const [right, down] = [size.width + x * cos - y * sin, size.height + x * sin + y * cos];
			const nearest = pieces
				.filter((piece) => text.startsWith(piece.text))
				.map((piece) => Math.hypot(piece.x - right / 2, piece.y - (size.height - down / 2)));
			// In points: half a line. The engine takes some words for taller than they are.
			expect(Math.min(...nearest), text).toBeLessThan(10);
		}
	});
});

test.describe('media tools', () => {
	test('transcribe speech on the device (Whisper), and show how far it is', async ({
		page,
		browserName
	}) => {
		test.skip(browserName !== 'chromium', 'AI models are exercised once, in Chromium');
		test.setTimeout(240_000);
		/** Everything the card says meanwhile. */
		await page.addInitScript(() => {
			const said: string[] = [];
			Object.assign(window, { said });
			new MutationObserver(() => {
				const card = document.querySelector<HTMLElement>('[aria-label="Work in progress"]');
				if (card) said.push(card.innerText.replaceAll('\n', ' '));
			}).observe(document, { childList: true, characterData: true, subtree: true });
		});
		await page.clock.install();
		await page.goto('tools/transcribe-audio-video');
		// "Hello world. This is a test.", spoken by Kokoro (tests/assets/hello-world.wav, 16 kHz), again and again:
		// Whisper hears 30 seconds at a time, so these 35 take two windows.
		const hello = readFileSync(new URL('./assets/hello-world.wav', import.meta.url));
		const speech = Buffer.concat([hello, ...Array.from({ length: 12 }, () => hello.subarray(44))]);
		speech.writeUInt32LE(speech.length - 8, 4);
		speech.writeUInt32LE(speech.length - 44, 40);
		await page
			.locator('input[type=file]')
			.first()
			.setInputFiles([{ name: 'hello.wav', mimeType: 'audio/wav', buffer: speech }]);
		await page.getByRole('radio', { name: 'Text (.txt)' }).click();
		await page.getByRole('button', { name: 'Transcribe audio & video', exact: true }).click();
		// The card comes after a second. By then a fast machine has the model already.
		await page.clock.runFor(1000);
		await expect(page.getByRole('region', { name: 'Results' })).toContainText(
			/hello,? world[.,]? this is a test/i,
			{ timeout: 200_000 }
		);
		const said = await page.evaluate(() => (window as unknown as { said: string[] }).said);
		const all = said.join('\n');
		expect(all).toMatch(/Speech recognition model · only this once.* \d+ of 45 MB/);
		expect(all).toMatch(/Listening….* 0:00 of 0:35/);
		expect(all).toMatch(/50%.* 0:25 of 0:35.* 0:\d\d hello,? world/i);
		// With one jump to go by, nobody can tell how long it still takes.
		expect(all).not.toMatch(/ left/);
	});
});
