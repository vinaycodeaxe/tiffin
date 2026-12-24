import { PDFDocument } from '@cantoo/pdf-lib';
import { beforeAll, describe, expect, it } from 'vitest';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { Lok, OfficeError, reserveThreads, SPARE_THREADS, watchThreads, type ConvertJob, type Soffice } from '../src/office/lok';
import type { PageSetup } from '../src/lib/office-layout';
import { loadSoffice } from './office-runtime';
import { makeDocx, makePptx, makeXlsx } from './office-fixtures';
import { writePptx } from '../src/lib/pptx';

// LibreOffice itself (the runtime the app downloads), driven like the browser worker drives it.

const auto: PageSetup = { orientation: 'auto', paper: 'auto', fit: 'auto', gridlines: false, noHeaders: false, defaultPaper: 'a4' };

async function pdfText(bytes: Uint8Array): Promise<string[]> {
	const task = getDocument({ data: bytes.slice(), useSystemFonts: false });
	const doc = await task.promise;
	const pages: string[] = [];
	for (let i = 1; i <= doc.numPages; i++) {
		const content = await (await doc.getPage(i)).getTextContent();
		pages.push(content.items.map((it) => ('str' in it ? it.str : '')).join(' ').replace(/\s+/g, ' ').trim());
	}
	await task.destroy();
	return pages;
}

async function pageSizes(bytes: Uint8Array): Promise<[number, number][]> {
	const doc = await PDFDocument.load(bytes, { updateMetadata: false });
	return doc.getPages().map((p) => {
		const { width, height } = p.getSize();
		return [Math.round(width), Math.round(height)];
	});
}

const A4 = [595, 842];
const A4_LANDSCAPE = [842, 595];
const LETTER = [612, 792];

describe('LibreOffice engine', { timeout: 120_000 }, () => {
	let lok: Lok;
	let M: Soffice;
	const convert = (job: ConvertJob) => lok.convert(job);
	beforeAll(async () => {
		const loaded = await loadSoffice();
		M = loaded.M;
		lok = new Lok(M, { memory: loaded.memory });
	});

	it('keeps started threads in reserve, however many LibreOffice holds on to', async () => {
		const pool = M.PThread!;
		expect(pool, 'the glue exports its thread pool').toBeDefined();
		// Each kind of document leaves a thread running: without a reserve, the fourth kind would need a thread
		// that a browser can't start while LibreOffice blocks the engine's worker.
		const inputs: [string, Uint8Array][] = [
			['a.docx', await makeDocx(['One', 'Text'])],
			['b.xlsx', await makeXlsx([{ name: 'S', rows: [['x', 1]] }])],
			['c.pptx', await makePptx(['Slide'])],
			['d.csv', new TextEncoder().encode('a,b\n1,2\n')]
		];
		let short = 0;
		watchThreads(M, () => short++);
		for (const [name, input] of inputs) {
			await reserveThreads(M);
			expect(pool.unusedWorkers.length, name).toBeGreaterThanOrEqual(SPARE_THREADS);
			convert({ name, input, to: 'pdf', layout: auto });
		}
		expect(short, 'threads LibreOffice asked for beyond the reserve').toBe(0);
	});

	it('converts Word, Excel and PowerPoint files to PDF with their text', async () => {
		const docx = await makeDocx(['Quarterly report', 'Revenue grew in every region.']);
		const word = convert({ name: 'report.docx', input: docx, to: 'pdf', layout: auto });
		expect(word.kind).toBe('text');
		expect((await pdfText(word.bytes)).join(' ')).toContain('Revenue grew in every region.');

		const xlsx = await makeXlsx([
			{ name: 'Sales', rows: [['Region', 'Revenue'], ['North', 1200], ['South', 950]] },
			{ name: 'Notes', rows: [['Second sheet']] }
		]);
		const sheet = convert({ name: 'sales.xlsx', input: xlsx, to: 'pdf', layout: auto });
		expect(sheet.kind).toBe('spreadsheet');
		const sheetText = await pdfText(sheet.bytes);
		expect(sheetText.join(' ')).toMatch(/North 1200/);
		expect(sheetText.join(' ')).toContain('Second sheet');
		// No paper size in the workbook: the reader's default paper (A4 here), not OOXML's US Letter.
		expect((await pageSizes(sheet.bytes))[0]).toEqual(A4);

		const pptx = await makePptx(['First slide', 'Second slide']);
		const deck = convert({ name: 'deck.pptx', input: pptx, to: 'pdf' });
		expect(deck.kind).toBe('presentation');
		expect(await pdfText(deck.bytes)).toEqual(['First slide', 'Second slide']);
	});

	it('opens the presentations PDF to PowerPoint writes, at the size of the page', async () => {
		const run = (text: string, more = {}) => ({ text, size: 20, font: 'Arial', color: '#112233', ...more });
		const text = (y: number, runs: ReturnType<typeof run>[], more = {}) => ({ kind: 'text' as const, x: 40, y, w: 500, h: 30, paragraphs: [{ runs }], ...more });
		const image = { type: 'image/png' as const, data: Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0)) };
		const input = writePptx({
			width: 595, height: 842,
			slides: [
				{ background: { image }, items: [text(40, [run('A & B'), run(' link', { link: 'https://example.org/' })], { title: true }), { kind: 'picture', x: 40, y: 200, w: 100, h: 80, image, alt: 'Red' }] },
				{ background: { color: '#ffeecc' }, items: [text(300, [run('Turned', { spacing: 1, underline: true })], { rotate: 90 })] }
			]
		});
		const out = convert({ name: 'from-pdf.pptx', input, to: 'pdf' });
		expect(await pdfText(out.bytes)).toEqual(['A & B link', 'Turned']);
		expect(await pageSizes(out.bytes)).toEqual([A4, A4]);
	});

	it('applies orientation, paper and fit-to-width to documents and sheets', async () => {
		const docx = await makeDocx(['Landscape please', 'Body text.']);
		const word = convert({ name: 'r.docx', input: docx, to: 'pdf', layout: { ...auto, orientation: 'landscape', paper: 'a4' } });
		expect(await pageSizes(word.bytes)).toEqual([A4_LANDSCAPE]);
		const letter = convert({ name: 'r.docx', input: docx, to: 'pdf', layout: { ...auto, paper: 'letter' } });
		expect(await pageSizes(letter.bytes)).toEqual([LETTER]);

		// 40 wide columns: several pages across unless fitted to the page width.
		const wide = await makeXlsx([{ name: 'Wide', rows: [Array.from({ length: 40 }, (_, i) => `Column ${i + 1}`)] }]);
		const spread = convert({ name: 'wide.xlsx', input: wide, to: 'pdf', layout: auto });
		expect((await pageSizes(spread.bytes)).length).toBeGreaterThan(2);
		const fitted = convert({ name: 'wide.xlsx', input: wide, to: 'pdf', layout: { ...auto, orientation: 'landscape', fit: 'width' } });
		expect(await pageSizes(fitted.bytes)).toEqual([A4_LANDSCAPE]);
		expect((await pdfText(fitted.bytes))[0]).toContain('Column 40');
	});

	it('reads CSV with its separator and encoding, without page headers', async () => {
		const latin1 = new Uint8Array([...new TextEncoder().encode('Name;Amount\nRen'), 0xe9, ...new TextEncoder().encode(';"1.234,50"\n')]);
		const sheet = convert({ name: 'export.csv', input: latin1, to: 'pdf', layout: auto });
		const text = (await pdfText(sheet.bytes))[0];
		expect(text).toContain('René 1.234,50');
		// LibreOffice would add the sheet name and "Page 1": spreadsheets from CSV have no headers.
		expect(text).not.toContain('Page 1');

		const xlsx = convert({ name: 'export.csv', input: latin1, to: 'xlsx' });
		const back = convert({ name: 'again.xlsx', input: xlsx.bytes, to: 'csv' });
		expect(new TextDecoder().decode(back.bytes)).toMatch(/^Name,Amount\r?\nRené,"1.234,50"/);
	});

	it('converts between Office formats both ways', async () => {
		const docx = await makeDocx(['Round trip', 'Through every format.']);
		for (const via of ['doc', 'odt', 'rtf'] as const) {
			const legacy = convert({ name: 'a.docx', input: docx, to: via });
			const again = convert({ name: `a.${via}`, input: legacy.bytes, to: 'pdf' });
			expect((await pdfText(again.bytes)).join(' '), via).toContain('Through every format.');
		}
		const xlsx = await makeXlsx([{ name: 'S', rows: [['Total', 42]] }]);
		for (const via of ['xls', 'ods'] as const) {
			const other = convert({ name: 'b.xlsx', input: xlsx, to: via });
			expect(new TextDecoder().decode(convert({ name: `b.${via}`, input: other.bytes, to: 'csv' }).bytes), via).toMatch(/^Total,42/);
		}
		const pptx = await makePptx(['Deck']);
		for (const via of ['ppt', 'odp'] as const) {
			const other = convert({ name: 'c.pptx', input: pptx, to: via });
			expect(await pdfText(convert({ name: `c.${via}`, input: other.bytes, to: 'pdf' }).bytes), via).toEqual(['Deck']);
		}
	});

	it('writes PDF/A when asked', async () => {
		const docx = await makeDocx(['Archive copy']);
		const plain = new TextDecoder('latin1').decode(convert({ name: 'a.docx', input: docx, to: 'pdf' }).bytes);
		const archived = new TextDecoder('latin1').decode(convert({ name: 'a.docx', input: docx, to: 'pdf', pdf: { pdfa: true } }).bytes);
		expect(plain).not.toMatch(/pdfaid:part/);
		expect(archived).toMatch(/pdfaid:part(>|=")2/);
	});

	it('explains files it cannot convert', async () => {
		const xlsx = await makeXlsx([{ name: 'S', rows: [['x']] }]);
		expect(() => convert({ name: 'b.xlsx', input: xlsx, to: 'docx' })).toThrow(
			expect.objectContaining({ code: 'wrong-kind', message: expect.stringMatching(/spreadsheet, which can't be saved as DOCX/) })
		);
		const junk = new Uint8Array([0x50, 0x4b, 3, 4, 1, 2, 3, 4, 5, 6, 7, 8]);
		expect(() => convert({ name: 'broken.docx', input: junk, to: 'pdf' })).toThrow(OfficeError);
		// The engine keeps working afterwards.
		const docx = await makeDocx(['Still fine']);
		expect((await pdfText(convert({ name: 'ok.docx', input: docx, to: 'pdf' }).bytes))[0]).toContain('Still fine');
	});
});
