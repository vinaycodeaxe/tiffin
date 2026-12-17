import { describe, expect, it } from 'vitest';
import { checkCsv } from '../src/lib/csv-check';
import { expenseCsv, expenseReport, splitBill } from '../src/lib/daily-money';

describe('expense report', () => {
	const first = { date: '2024-02-29', category: 'Travel, rail', currency: 'USD', amount: '0.10' };
	it('reconciles each day, category and currency with exact entries and safe CSV cells', () => {
		const report = expenseReport([
			first,
			{ ...first, amount: '.20' },
			{ ...first, date: '2024-03-01', amount: '7' },
			{ ...first, amount: '10', category: ' =1+2 ' },
			{ ...first, amount: '150', currency: 'JPY' }
		]);
		expect(report.summary).toEqual([['USD', '17.30'], ['JPY', '150']]);
		const table = checkCsv(expenseCsv(report), ',');
		expect(table.problemCount).toBe(0);
		expect(table.rows).toContainEqual(['Expense', '2024-02-29', "'=1+2", 'USD', '10.00']);
		expect(table.rows).toContainEqual(['Category total', '', 'Travel, rail', 'USD', '7.30']);
		expect(table.rows).toContainEqual(['Day total', '2024-02-29', '', 'USD', '10.30']);
		expect(table.rows).toContainEqual(['Total', '', '', 'JPY', '150']);
	});
	it('does not publish a partial report with a bad line', () => {
		for (const bad of [{ date: '2025-02-29' }, { currency: 'XYZ' }, { category: ' ' }, { amount: '1.005' }, { amount: '-1' }, { currency: 'JPY', amount: '1.2' }])
			expect(() => expenseReport([first, { ...first, ...bad }])).toThrow();
		expect(() => expenseReport(Array(101).fill(first))).toThrow(/100/);
	});
});

describe('minor-unit bill splitting', () => {
	it('breaks ties in order, even when three components all have remainders', () => {
		for (const [base, tax, tip] of [['100.00', '0', '0'], ['99.98', '0.01', '0.01']] as const) {
			const split = splitBill('USD', base, tax, tip, 3);
			expect(split.rows.map((r) => r.total)).toEqual([3334, 3333, 3333]);
		}
		const yen = splitBill('JPY', '100', '0', '0', 3);
		expect(yen.rows.map((r) => r.total)).toEqual([34, 33, 33]);
	});
	it('balances all rows and columns for custom weights, tiny and large amounts', () => {
		const weighted = splitBill('INR', '80', '10', '10', ['0.5', '1', '0.5']);
		expect(weighted.rows[1]).toEqual({ subtotal: 4000, tax: 500, tip: 500, total: 5000 });
		for (const base of ['.01', '2.17', '9999999999.99']) {
			const split = splitBill('USD', base, '.01', '1.07', ['9999999999.999', '.001', '2500000000', '0']);
			expect(split.rows[3]!.total).toBe(0);
			for (const key of ['subtotal', 'tax', 'tip', 'total'] as const)
				expect(split.rows.reduce((sum, row) => sum + row[key], 0)).toBe(split.totals[key]);
			for (const row of split.rows) {
				expect(row.total).toBe(row.subtotal + row.tax + row.tip);
				expect(Object.values(row).every((n) => Number.isSafeInteger(n) && n >= 0)).toBe(true);
			}
		}
	});
	it('rejects excessive precision, unknown currencies, invalid amounts and unusable shares', () => {
		for (const n of ['', '1.001', '-0.01', '1e3', '10000000000']) expect(() => splitBill('USD', n, '0', '0', 2)).toThrow();
		for (const shares of [1, 31, 2.5, ['0', '0'], ['1', '-1'], ['1', '.0001']])
			expect(() => splitBill('USD', '10', '0', '0', shares)).toThrow();
		expect(() => splitBill('JPY', '10', '0', '.01', 2)).toThrow(/no decimals/);
		expect(() => splitBill('XXX', '10', '0', '0', 2)).toThrow(/currency/);
	});
});
