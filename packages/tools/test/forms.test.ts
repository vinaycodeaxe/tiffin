import { inflateSync } from 'node:zlib';
import { PDFDict, PDFDocument, PDFName, PDFRawStream } from '@cantoo/pdf-lib';
import { describe, expect, it } from 'vitest';
import { handwrite, inkOn, INKS, MAX_SHEETS, sheetFor, unwritable, type HandwritingOptions } from '../src/lib/handwriting';
import { handwritingPdf, inkMask, inkSteps } from '../src/lib/handwriting-pdf';
import { dateText, fitPixels, sizeRange, stripLayout, type StripOptions } from '../src/lib/name-date';
import { rentReceipts, type RentDetails } from '../src/lib/rent-receipt';
import { rentReceiptPdf } from '../src/lib/rent-receipt-pdf';
import { ctx, pdfLines } from './helpers';

const rent = (over: Partial<RentDetails> = {}) =>
	rentReceipts({
		tenant: 'Asha Verma', landlord: 'R. Mehta', address: 'Flat 4, Example Apartments, Pune', rent: '15000', pan: '', method: 'UPI',
		day: '31', fromYear: 2025, fromMonth: 11, toYear: 2026, toMonth: 2, stamp: false, ...over
	});

describe('rent receipts', () => {
	it('makes one per month across a year end, on a day each month has', () => {
		const sheet = rent();
		expect(sheet.receipts.map((r) => [r.number, r.month, r.paidOn])).toEqual([
			[1, 'November 2025', '30 November 2025'], [2, 'December 2025', '31 December 2025'],
			[3, 'January 2026', '31 January 2026'], [4, 'February 2026', '28 February 2026']
		]);
		expect(sheet.receipts[3]!.period).toBe('1 February 2026 to 28 February 2026');
		expect(sheet.until).toEqual({ y: 2026, m: 2, d: 28 });
		expect(sheet).toMatchObject({ amount: '15,000.00', words: 'Rupees Fifteen Thousand Only', total: '60,000.00' });
		expect(rent({ fromYear: 2028, fromMonth: 2, toYear: 2028, toMonth: 2 }).receipts[0]!.paidOn).toBe('29 February 2028');
	});

	it('checks the details without inventing any', () => {
		expect(rent({ pan: ' abcde1234f ' }).pan).toBe('ABCDE1234F');
		expect(() => rent({ pan: 'ABCD1234EF' })).toThrow(/PAN/);
		expect(() => rent({ tenant: ' ' })).toThrow(/tenant/);
		expect(() => rent({ rent: '0' })).toThrow(/above zero/);
		expect(() => rent({ toYear: 2025, toMonth: 10 })).toThrow(/last month/);
		expect(() => rent({ toYear: 2028, toMonth: 11 })).toThrow(/36 months/);
	});

	it('prints three to a page in the built-in fonts, with the optional parts only when asked', async () => {
		const pdf = await rentReceiptPdf(rent({ pan: 'ABCDE1234F', stamp: true }), ctx());
		const pages = await pdfLines(pdf);
		expect(pages.map((lines) => lines.filter((l) => l.startsWith('RENT RECEIPT')).length)).toEqual([3, 1]);
		expect(pages[1]).toEqual([
			'RENT RECEIPT Receipt 4 of 4', 'Date: 28 February 2026', 'Received from Asha Verma', 'Amount Rs. 15,000.00',
			'In words Rupees Fifteen Thousand Only', 'Rent for February 2026 (1 February 2026 to 28 February 2026)',
			'Property Flat 4, Example Apartments, Pune', 'Paid by UPI on 28 February 2026', 'Landlord R. Mehta', 'Landlord PAN ABCDE1234F',
			'Revenue', 'stamp', 'Landlord’s signature'
		]);
		expect(pdf.length).toBeLessThan(15_000);
		const plain = (await pdfLines(await rentReceiptPdf(rent(), ctx()))).flat().join('\n');
		expect(plain).not.toMatch(/PAN|Revenue/);
	});

	it('prints names in Indian scripts, and refuses characters it cannot print', { timeout: 60_000 }, async () => {
		const pdf = await rentReceiptPdf(rent({ tenant: 'आशा वर्मा', address: 'पुणे, महाराष्ट्र' }), ctx());
		const text = (await pdfLines(pdf)).flat().join('\n');
		expect(text).toContain('आशा वर्मा');
		expect(text).toContain('पुणे, महाराष्ट्र');
		await expect(rentReceiptPdf(rent({ tenant: 'Asha 🏠 वर्मा' }), ctx())).rejects.toThrow(/🏠/);
	});

	it('sets long details smaller to keep them on the receipt', async () => {
		const name = 'Venkatanarasimharajuvaripeta Satyanarayana Subrahmanyam Lakshminarayana Iyer';
		const address = 'Flat 1204, Tower B, Example Residency, Survey No. 112/3 and 113/4, Behind the Old Municipal Market, Near the Railway Station, Shivajinagar, Pune, Maharashtra 411005, India';
		const pages = await pdfLines(await rentReceiptPdf(rent({ tenant: name, landlord: name, address, rent: '1234567.89', pan: 'ABCDE1234F', stamp: true }), ctx()));
		expect(pages[1]!.join(' ')).toContain(address);
	});
});

describe('photo name and date', () => {
	const measure = (text: string, px: number, bold: boolean) => [...text].length * px * (bold ? 0.62 : 0.55);
	const strip = (over: Partial<StripOptions> = {}, width = 413, height = 531) =>
		stripLayout(width, height, { name: 'ASHA VERMA', date: '05-04-2026', place: 'over', size: 'medium', dark: false, ...over }, measure);

	it('writes the date in the order the form asks for', () => {
		expect(['DD-MM-YYYY', 'DD/MM/YYYY', 'DD.MM.YYYY', 'D Month YYYY'].map((f) => dateText('2028-02-09', f as never))).toEqual(['09-02-2028', '09/02/2028', '09.02.2028', '9 February 2028']);
		expect(dateText('2027-02-29', 'DD-MM-YYYY')).toBe('');
	});

	it('fits a long name on a small photo at the whole-pixel size it is drawn at', () => {
		const line = strip({ name: 'MOHAMMAD RAJENDRA DESHMUKH' }, 160, 200).lines[0]!;
		expect(line.text).toHaveLength(26);
		expect(measure(line.text, Math.round(line.px), true)).toBeLessThanOrEqual(160);
	});

	it('covers the bottom without changing the photo size, or adds the strip below', () => {
		const over = strip();
		expect(over).toMatchObject({ width: 413, height: 531, photo: 531 });
		expect(over.top + over.depth).toBe(531);
		const below = strip({ place: 'below' });
		expect(below).toMatchObject({ top: 531, photo: 531, height: 531 + below.depth });
		for (const s of [over, below])
			for (const line of s.lines) {
				expect(measure(line.text, line.px, line.bold)).toBeLessThanOrEqual(413 * 0.94 + 0.01);
				expect(line.middle - line.px / 2).toBeGreaterThanOrEqual(s.top);
				expect(line.middle + line.px / 2).toBeLessThanOrEqual(s.top + s.depth);
			}
	});

	it('puts a long name on two lines rather than shrinking it away', () => {
		const lines = strip({ name: 'Venkatanarasimharajuvaripeta Satyanarayana Subrahmanyam' }).lines;
		expect(lines.map((l) => l.bold)).toEqual([true, true, false]);
		expect(strip({ name: '' }).lines.map((l) => l.text)).toEqual(['05-04-2026']);
		expect(strip({ date: '' }).lines).toHaveLength(1);
	});

	it('needs some text, and a photo large enough to read it on', () => {
		expect(() => strip({ name: ' ', date: '' })).toThrow(/name, a date/);
		expect(() => strip({}, 60, 60)).toThrow(/too small/);
	});

	it('keeps under the limit in either meaning of KB and leaves small photos alone', () => {
		expect(sizeRange('20', '50')).toEqual({ min: 20, max: 50 });
		expect(sizeRange('', '100')).toEqual({ min: 0, max: 100 });
		for (const [min, max] of [['50', '50'], ['60', '50'], ['0', '4'], ['x', '50']]) expect(() => sizeRange(min!, max!)).toThrow();
		expect(fitPixels(413, 531, 50)).toEqual({ width: 413, height: 531 });
		const phone = fitPixels(3000, 4000, 50);
		expect(phone.width / phone.height).toBeCloseTo(0.75, 2);
		expect(phone.width * phone.height).toBeLessThanOrEqual(560_000);
		// Sizes that forms commonly ask for keep their pixels.
		expect(fitPixels(413, 531, 20)).toEqual({ width: 413, height: 531 });
		expect(fitPixels(600, 800, 50)).toEqual({ width: 600, height: 800 });
		expect(Math.max(...Object.values(fitPixels(3000, 4000, 5000)))).toBe(2400);
	});
});

describe('handwriting', () => {
	const options: HandwritingOptions = { style: 'neat', paper: 'ruled', sheet: 'a4', size: 'medium', variation: 'natural' };
	const measure = (text: string) => [...text].length * 0.5;
	const read = (text: string, over: Partial<HandwritingOptions> = {}) => handwrite(text, { ...options, ...over }, measure);

	it('writes every word in order inside the paper, in both scripts', () => {
		const text = 'The river is quiet today. नदी आज शांत है। '.repeat(60);
		for (const over of [{}, { style: 'flowing' }, { paper: 'plain', sheet: 'a5', size: 'large' }, { variation: 'loose' }] as Partial<HandwritingOptions>[]) {
			const { sheet, pages } = read(text, over);
			expect(pages.length).toBeGreaterThan(1);
			expect(pages.flat().map((s) => s.text).join('')).toBe(text.replace(/\s/g, ''));
			for (const s of pages.flat()) {
				expect(s.x).toBeGreaterThanOrEqual(sheet.left - 0.01);
				expect(s.x).toBeLessThan(sheet.width);
				expect(s.y).toBeLessThan(sheet.height);
			}
		}
	});

	it('never splits Devanagari words into loose letters, and draws a page the same way twice', () => {
		const { pages } = read('क्षत्रिय hi');
		expect(pages[0]!.map((s) => s.text)).toEqual(['क्षत्रिय', 'h', 'i']);
		expect(read('क्षत्रिय hi').pages).toEqual(pages);
		expect(read('hi', { variation: 'even' }).pages[0]).toEqual([expect.objectContaining({ text: 'hi', angle: 0, press: 1 })]);
		expect(new Set(read('hi नमस्ते', { style: 'flowing' }).pages[0]!.map((s) => s.family)).size).toBe(2);
	});

	it('keeps blank lines and indents, breaks very long words and limits the pages', () => {
		const gap = sheetFor(options).gap;
		const [first, second] = read('a\n\n    b', { variation: 'even' }).pages[0]!;
		expect(second!.y - first!.y).toBeCloseTo(2 * gap);
		expect(second!.x).toBeGreaterThan(first!.x);
		expect(read('x'.repeat(500)).pages[0]!.length).toBe(500);
		expect(() => read('word\n'.repeat(2000))).toThrow(new RegExp(`up to ${MAX_SHEETS}`));
	});

	it('names characters the handwriting fonts lack', () => {
		// Accents typed as separate marks and non-breaking hyphens are changed to forms the fonts have.
		expect(unwritable('Café ₹5 – “ok” क़लम ॐ, Cafe\u0301 co\u2011op, saṭ')).toEqual([]);
		expect(unwritable('hi 😀 → π ≤ ऎक 5 + 5')).toEqual(['😀', '→', 'π', '≤', 'ऎ']);
		const [strokes] = handwrite('co\u2011op', { ...options, variation: 'even' }, measure).pages;
		expect(strokes!.map((s) => s.text)).toEqual(['co-op']);
	});

	it('packs ink into 16 steps and draws it over the paper on each PDF page', async () => {
		const rgba = new Uint8ClampedArray(3 * 2 * 4).fill(255);
		[255, 0, 128, 17, 255, 8].forEach((alpha, i) => (rgba[i * 4 + 3] = alpha));
		expect([...inkSteps(rgba, 3, 2)]).toEqual([0xf0, 0x80, 0x1f, 0x00]);
		// Half as much ink is a darker grey here and a paler blue on the page.
		expect([...inkSteps(new Uint8ClampedArray([128, 128, 128, 255]), 1, 1)]).toEqual([0x80]);
		expect([1, 0.5, 0].map(inkOn('#1f3f9e', '#ffffff'))).toEqual(['rgb(31 63 158)', 'rgb(143 159 207)', 'rgb(255 255 255)']);
		const mask = await inkMask(rgba, 3, 2);
		const sheet = sheetFor({ ...options, sheet: 'a5' });
		const bytes = await handwritingPdf(sheet, '#fcf6e4', INKS.blue.colour, [mask, { ...mask, packed: false, bytes: inkSteps(rgba, 3, 2) }]);
		const doc = await PDFDocument.load(bytes);
		expect(doc.getPageCount()).toBe(2);
		expect(doc.getPage(0).getWidth()).toBeCloseTo((148 * 72) / 25.4);
		const images = doc.context.enumerateIndirectObjects().flatMap(([, o]) => (o instanceof PDFRawStream && o.dict instanceof PDFDict && String(o.dict.get(PDFName.of('Width'))) === '3' ? [o] : []));
		expect(images.map((o) => [...inflateSync(o.contents)])).toEqual([[0xf0, 0x80, 0x1f, 0x00], [0xf0, 0x80, 0x1f, 0x00]]);
	});
});
