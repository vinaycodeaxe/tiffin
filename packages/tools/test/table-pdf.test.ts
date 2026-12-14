import { PDFDocument } from '@cantoo/pdf-lib';
import { describe, expect, it } from 'vitest';
import { cellText, columnWidths, layoutTable, wrap, type Measure } from '../src/lib/table-pdf';
import { run as toPdf } from '../src/data/to-pdf.run';
import { ctx, file, pdfLines } from './helpers';

const measure: Measure = (t, size) => t.length * size * 0.5;

describe('table layout', () => {
	it('wraps words and splits words that are too long', () => {
		expect(wrap('one two three four', 40, 10, measure)).toEqual(['one two', 'three', 'four']);
		expect(wrap('abcdefghij', 20, 10, measure)).toEqual(['abcd', 'efgh', 'ij']);
		expect(wrap('a\nb', 100, 10, measure)).toEqual(['a', 'b']);
		expect(wrap('', 100, 10, measure)).toEqual(['']);
	});

	it('keeps narrow columns and squeezes wide ones', () => {
		expect(columnWidths([50, 50], 200)).toEqual([100, 100]);
		const w = columnWidths([40, 400, 600], 500);
		expect(w.reduce((s, x) => s + x, 0)).toBeCloseTo(500);
		expect(w[0]).toBeCloseTo(40, 0);
		expect(w[1]).toBeCloseTo(w[2]!, 0);
	});

	it('paginates rows and repeats the header', () => {
		const rows = Array.from({ length: 120 }, (_, i) => [`Item ${i}`, `${i * 10}`]);
		const layout = layoutTable(['Name', 'Price'], rows, { pageWidth: 300, pageHeight: 400, margin: 20, fontSize: 10, padding: 4, measure, titleHeight: 30, footerHeight: 20 });
		expect(layout.header.cells).toEqual([['Name'], ['Price']]);
		expect(layout.pages.length).toBeGreaterThan(3);
		expect(layout.pages.flat()).toHaveLength(120);
		const rowHeight = 10 * 1.25 + 8;
		expect(layout.pages[0]!.length).toBe(Math.floor((400 - 40 - 20 - 30 - rowHeight) / rowHeight));
		expect(layout.pages[1]!.length).toBe(Math.floor((400 - 40 - 20 - rowHeight) / rowHeight));
	});

	it('prints dates and empty cells sensibly', () => {
		expect(cellText(new Date(Date.UTC(2025, 2, 14)))).toBe('2025-03-14');
		expect(cellText(new Date(Date.UTC(2025, 2, 14, 9, 30)))).toBe('2025-03-14 09:30');
		expect(cellText(null)).toBe('');
		expect(cellText(42)).toBe('42');
	});

	it('turns a CSV into a paged PDF table', async () => {
		const csv = 'City,Revenue\n' + Array.from({ length: 80 }, (_, i) => `City ${i},₹${i * 100}`).join('\n');
		const logs: string[] = [];
		const [pdf] = await toPdf([file('sales.csv', 'text/csv', csv)], { orientation: 'auto', pageSize: 'a4', fontSize: 9, title: true, zebra: true }, ctx(logs));
		expect(pdf!.name).toBe('sales.pdf');
		const doc = await PDFDocument.load(new Uint8Array(await pdf!.blob.arrayBuffer()));
		expect(doc.getPageCount()).toBe(3);
		expect(logs[0]).toMatch(/80 rows × 2 columns → 3 pages \(portrait\)/);
	});

	it('prints India’s scripts and ₹ as typed, searchable', { timeout: 60_000 }, async () => {
		const rows = [
			['नाम', 'शहर', 'राशि'],
			['प्रिया क्षत्रिय', 'पुणे', '₹1,200'],
			['தமிழ்ச்செல்வி', 'சென்னை', '₹99'],
			['ਗੁਰਪ੍ਰੀਤ', 'ਅੰਮ੍ਰਿਤਸਰ', '₹5,000']
		];
		const logs: string[] = [];
		const [pdf] = await toPdf([file('लोग.csv', 'text/csv', rows.map((r) => r.map((v) => `"${v}"`).join(',')).join('\n'))], { orientation: 'portrait', pageSize: 'a4', fontSize: 9, title: true }, ctx(logs));
		const lines = (await pdfLines(new Uint8Array(await pdf!.blob.arrayBuffer())))[0]!;
		expect(lines[0]).toBe('लोग.csv');
		// A row's cells share a baseline: pdf.js reads them as one line.
		expect(lines.slice(1, 5)).toEqual(rows.map((r) => r.join(' ')));
		expect(logs.join('\n')).not.toMatch(/empty boxes/);
	});
});
