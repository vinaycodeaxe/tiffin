import { describe, expect, it } from 'vitest';
import { daysByYear, fixedDeposit, recurringDeposit, type FixedInput } from '../src/lib/deposits';
import { parseISODate } from '../src/lib/dates';

const fd = (over: Partial<FixedInput> = {}) =>
	fixedDeposit('INR', {
		amount: '100000', rate: '7', years: '1', months: '', days: '', start: '2025-04-01',
		interest: 'reinvest', compounding: 'quarter', payout: 'month', ...over
	});
const rd = (amount: string, rate: string, months: string, start = '2025-04-01') => recurringDeposit('INR', { amount, rate, months, start });

describe('fixed deposits', () => {
	it('compounds completed periods: 1,00,000 at 7% for a year becomes 1,07,185.90 quarterly', () => {
		const year = fd();
		expect(year).toMatchObject({ maturity: 10718590, interest: 718590, end: '2026-04-01', extraDays: 0, effective: '7.19' });
		expect(year.rows.map((r) => r.balance)).toEqual([10175000, 10353063, 10534241, 10718590]);
		expect(fd({ years: '5', rate: '6.5' }).maturity).toBe(13804198);
		const by = (compounding: FixedInput['compounding']) => fd({ compounding }).maturity;
		expect([by('month'), by('half'), by('year'), by('none')]).toEqual([10722901, 10712250, 10700000, 10700000]);
	});

	it('adds simple interest for the days left, counting completed quarters by the calendar', () => {
		const special = fd({ years: '', days: '444' });
		expect(special).toMatchObject({ end: '2026-06-19', extraDays: 79 });
		expect(special.rows).toHaveLength(5);
		expect(special.maturity).toBe(Math.round(10000000 * 1.0175 ** 4 * (1 + (0.07 * 79) / 365)));
		expect(special.rows.reduce((n, r) => n + r.interest, 0)).toBe(special.interest);
	});

	it('counts leap-year days as 1/366 of a year and keeps month-end dates', () => {
		expect(daysByYear(parseISODate('2023-12-01')!, parseISODate('2024-03-01')!)).toEqual({ common: 31, leap: 60 });
		const short = fd({ years: '', days: '91', start: '2023-12-01', compounding: 'none' });
		expect(short.end).toBe('2024-03-01');
		expect(short.interest).toBe(Math.round(10000000 * 0.07 * (31 / 365 + 60 / 366)));
		expect(fd({ start: '2024-02-29' }).end).toBe('2025-02-28');
		expect(fd({ years: '4', start: '2024-02-29' }).end).toBe('2028-02-29');
		expect(fd({ years: '', months: '6', start: '2025-08-31' })).toMatchObject({ end: '2026-02-28', extraDays: 0 });
	});

	it('pays quarterly interest in full and monthly interest at the discounted rate', () => {
		const quarterly = fd({ interest: 'payout', payout: 'quarter' });
		expect(quarterly).toMatchObject({ payout: 175000, interest: 700000, maturity: 10000000, effective: null });
		const monthly = fd({ interest: 'payout', months: '1', days: '10' });
		expect(monthly).toMatchObject({ payout: 57994, extraDays: 10, end: '2026-05-11' });
		expect(monthly.interest).toBe(13 * 57994 + Math.round((10000000 * 0.07 * 10) / 365));
		expect(monthly.maturity).toBe(10000000 + Math.round((10000000 * 0.07 * 10) / 365));
		// Three monthly payouts reinvested at the same rate come back to the quarterly one.
		const m = 0.07 / 12;
		expect(579.94376 * ((1 + m) ** 2 + (1 + m) + 1)).toBeCloseTo(1750, 2);
	});

	it('stays exact for large amounts and other currencies, and at 0%', () => {
		expect(fd({ amount: '9999999999.99', years: '20', rate: '0' }).maturity).toBe(999999999999);
		expect(fixedDeposit('JPY', { amount: '1000', rate: '1', years: '1', months: '', days: '', start: '2025-01-01', interest: 'reinvest', compounding: 'year', payout: 'month' }).maturity).toBe(1010);
	});

	it('explains what is missing', () => {
		expect(() => fd({ years: '' })).toThrow(/at least one day/);
		expect(() => fd({ years: '20', days: '1' })).toThrow(/20 years/);
		expect(() => fd({ start: '2025-02-29' })).toThrow(/start date/);
		expect(() => fd({ rate: '51' })).toThrow(/50%/);
		expect(() => fd({ amount: '0' })).toThrow(/above zero/);
	});
});

describe('recurring deposits', () => {
	it('matches the maturity India Post published: 6,969.67 for 100 a month over five years at 5.8%', () => {
		expect(rd('100', '5.8', '60')).toMatchObject({ maturity: 696967, paid: 600000, interest: 96967, end: '2030-04-01' });
		expect(rd('5000', '6.7', '60').maturity).toBe(35682914);
	});

	it('follows M = R[(1+i)^n − 1] ÷ [1 − (1+i)^(−1/3)], also between quarters', () => {
		for (const [rate, months] of [[7, 12], [6.25, 7], [9.1, 1], [8, 240]] as const) {
			const i = rate / 400;
			const expected = (1000 * ((1 + i) ** (months / 3) - 1)) / (1 - (1 + i) ** (-1 / 3));
			expect(rd('1000', String(rate), String(months)).maturity / 100).toBeCloseTo(expected, 1);
		}
	});

	it('lists each quarter and a shorter last one, adding up to the total', () => {
		const seven = rd('1000', '6', '7', '2025-08-31');
		expect(seven.rows.map((r) => [r.date, r.paid])).toEqual([['2025-11-30', 300000], ['2026-02-28', 300000], ['2026-03-31', 100000]]);
		expect(seven.rows.reduce((n, r) => n + r.interest, 0)).toBe(seven.interest);
		let balance = 0;
		for (const row of seven.rows) expect(row.balance).toBe((balance += row.paid! + row.interest));
		expect(rd('1000', '0', '6').interest).toBe(0);
	});
});
