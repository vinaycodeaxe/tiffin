import { describe, expect, it } from 'vitest';
import type { PageText, TextRun } from '../src/lib/pdf-layout';
import { cellValue, pdfLines, pdfTables, toCsv } from '../src/lib/pdf-tables';

const run = (text: string, x: number, y: number, extra: Partial<TextRun> = {}): TextRun => ({ text, x, y, w: text.length * 5.5, size: 11, ...extra });
const row = (y: number, cells: string[]) => cells.map((c, i) => run(c, 72 + i * 160, y));
const page = (runs: TextRun[]): PageText => ({ width: 600, height: 800, runs });

describe('PDF tables', () => {
	const first = page([
		run('Statement', 72, 60, { size: 18, bold: true }),
		...row(120, ['Date', 'Details', 'Amount']),
		...row(134, ['01-04-2025', 'Opening balance', '1,23,456.78']),
		...row(148, ['02-04-2025', 'Rent', '(25,000.00)'])
	]);
	const second = page([...row(80, ['Date', 'Details', 'Amount']), ...row(94, ['03-04-2025', 'Salary', '85,000.00']), ...row(108, ['04-04-2025', 'Fee', '450-'])]);

	it('joins a table that continues on the next page, without its repeated header', () => {
		const tables = pdfTables([first, second]);
		expect(tables).toHaveLength(1);
		expect(tables[0]!.page).toBe(1);
		expect(tables[0]!.rows).toEqual([
			['Date', 'Details', 'Amount'],
			['01-04-2025', 'Opening balance', '1,23,456.78'],
			['02-04-2025', 'Rent', '(25,000.00)'],
			['03-04-2025', 'Salary', '85,000.00'],
			['04-04-2025', 'Fee', '450-']
		]);
	});

	it('can take every line instead, split at wide gaps', () => {
		const lines = pdfLines([first]);
		expect(lines[0]!.rows[0]).toEqual(['Statement']);
		expect(lines[0]!.rows[1]).toEqual(['Date', 'Details', 'Amount']);
	});

	it('turns amounts into numbers, in Indian or international grouping', () => {
		expect(cellValue('1,23,456.78')).toBe(123456.78);
		expect(cellValue('1,234,567.5')).toBe(1234567.5);
		expect(cellValue('(25,000.00)')).toBe(-25000);
		expect(cellValue('450-')).toBe(-450);
		expect(cellValue(' -12 ')).toBe(-12);
		expect(cellValue('411001')).toBe(411001);
	});

	it('keeps codes, dates and malformed numbers as text', () => {
		expect(cellValue('007')).toBe('007');
		expect(cellValue('01-04-2025')).toBe('01-04-2025');
		expect(cellValue('12,34')).toBe('12,34');
		expect(cellValue('(450')).toBe('(450');
		expect(cellValue('Rent')).toBe('Rent');
	});

	it('writes CSV with quoting where needed', () => {
		expect(toCsv([['a', 'b, c'], ['say "hi"', ' pad']])).toBe('a,"b, c"\r\n"say ""hi"""," pad"\r\n');
	});
});
