import { describe, expect, it } from 'vitest';
import { gratuity, type GratuityInput } from '../src/lib/gratuity';

const work = (over: Partial<GratuityInput> = {}) =>
	gratuity({ basic: '26000', listed: '', fund: '', other: '', job: 'regular', died: false, start: '2017-01-01', end: '2026-12-31', limit: '2000000', ...over });
const rupees = (paise: number | undefined) => (paise ?? NaN) / 100;

describe('gratuity under the Code on Social Security, 2020', () => {
	it('pays 15 of 26 days of the last wages for each year (section 53(2), Explanation 3)', () => {
		expect(work()).toMatchObject({ wages: 2_600_000, half: false, years: 10, part: 'none', amount: 15_000_000, taxed: 0, due: '2027-01-30' });
		expect(rupees(work({ basic: '45,000', start: '2019-04-01' }).amount)).toBe(207692.31);
	});

	it('counts at least half of all pay as wages: the ministry’s example 9 has 30,000 of 60,000', () => {
		expect(work({ basic: '20000', listed: '40000' })).toMatchObject({ pay: 6_000_000, wages: 3_000_000, half: true, named: null });
		// The employer's PF is part of all pay (FAQ of 16 March 2026, 1).
		expect(work({ basic: '30000', listed: '15000', fund: '3000', other: '42000' })).toMatchObject({ pay: 9_000_000, wages: 4_500_000 });
		// At exactly half, nothing is added.
		expect(work({ basic: '30000', listed: '30000' })).toMatchObject({ wages: 3_000_000, half: false });
	});

	it('shows what allowances the Code doesn’t name would add if they count in full', () => {
		const { wages, named } = work({ basic: '30000', listed: '15000', fund: '3000', other: '42000', start: '2019-04-01' });
		expect(rupees(wages)).toBe(45_000);
		// 72,000 a month instead: all but the house rent and the PF.
		expect(rupees(named!)).toBe(332_307.69);
		// Half of all pay counts at least, so with enough of the named payments both readings agree.
		expect(work({ basic: '20000', listed: '70000', other: '10000' })).toMatchObject({ wages: 5_000_000, named: null });
		expect(work({ other: '1000', start: '2024-01-01' }).named).toBeNull();
	});

	it.each([
		// Exactly six months isn't "in excess of six months".
		['2019-07-01', '2026-12-31', 7, 'dropped', { years: 7, months: 6, days: 0 }],
		['2019-06-30', '2026-12-31', 8, 'counts', { years: 7, months: 6, days: 2 }],
		['2020-02-29', '2026-02-28', 6, 'dropped', { years: 6, months: 0, days: 1 }],
		['2020-02-29', '2026-08-28', 6, 'dropped', { years: 6, months: 6, days: 0 }],
		['2020-02-29', '2026-08-29', 7, 'counts', { years: 6, months: 6, days: 1 }],
		['2019-08-31', '2026-02-27', 6, 'dropped', { years: 6, months: 6, days: 0 }],
		['2020-04-01', '2026-03-31', 6, 'none', { years: 6, months: 0, days: 0 }]
	] as const)('from %s to %s pays for %i years', (start, end, years, part, service) => {
		expect(work({ start, end })).toMatchObject({ years, part, service });
	});

	it('needs five years, or three as a working journalist', () => {
		expect(work({ start: '2022-01-01', end: '2026-12-30' })).toMatchObject({ needed: 5, years: 0, full: 0, amount: 0, from: '2026-12-31' });
		expect(work({ start: '2022-01-01' })).toMatchObject({ years: 5, from: null, deemed: null });
		expect(work({ start: '2023-07-01', job: 'journalist' })).toMatchObject({ needed: 3, years: 3 });
		expect(work({ start: '2024-06-01', job: 'journalist' })).toMatchObject({ amount: 0, from: '2027-05-31' });
	});

	it('says what a fifth year with 240 days would give, and nothing with fewer', () => {
		// 1 January to 28 August are 240 days.
		expect(work({ start: '2022-01-01', end: '2026-08-28' })).toMatchObject({ amount: 0, deemed: 7_500_000 });
		expect(work({ start: '2022-01-01', end: '2026-08-27' }).deemed).toBeNull();
		expect(work({ start: '2023-01-01', end: '2026-12-15' }).deemed).toBeNull();
		expect(work({ job: 'fixed', start: '2026-01-01', end: '2026-12-15' }).deemed).toBeNull();
	});

	it('needs one year for a fixed term: eleven months aren’t enough (ministry’s answer 76)', () => {
		expect(work({ job: 'fixed', start: '2025-12-01', end: '2026-10-31' })).toMatchObject({ needed: 1, amount: 0, from: '2026-11-30' });
		expect(rupees(work({ job: 'fixed', basic: '29000', start: '2025-12-01', end: '2026-11-30' }).amount)).toBe(16730.77);
		expect(work({ job: 'fixed', start: '2025-03-01', end: '2026-10-31' })).toMatchObject({ years: 2, part: 'counts' });
		// “Pro rata” here too, but only once there's enough service.
		expect(work({ job: 'fixed', start: '2025-07-27', end: '2026-12-26' })).toMatchObject({ years: 1, amount: 1_500_000, prorata: 2_128_767 });
		expect(work({ job: 'fixed', start: '2026-02-01' }).prorata).toBeNull();
	});

	it('needs no time after a death, and shows the exact share of a year as well', () => {
		expect(work({ died: true, start: '2026-05-01' })).toMatchObject({ needed: 0, years: 1, amount: 1_500_000, prorata: Math.round((1_500_000 * 245) / 365) });
		expect(work({ died: true, start: '2026-11-01' })).toMatchObject({ years: 0, amount: 0, prorata: Math.round((1_500_000 * 61) / 365) });
		expect(work({ died: true }).prorata).toBeNull();
	});

	it('stops at the limit, which a contract can raise. Tax starts at 20 lakh either way', () => {
		const long = { basic: '200000', start: '1997-01-01' };
		expect(work({ ...long, other: '50000', died: true })).toMatchObject({ full: 346_153_846, amount: 200_000_000, taxed: 0, named: null, prorata: null });
		expect(work({ ...long, limit: '30,00,000' })).toMatchObject({ amount: 300_000_000, taxed: 100_000_000 });
		// Without a limit, everything is paid.
		expect(work({ ...long, limit: ' ' })).toMatchObject({ full: 346_153_846, amount: 346_153_846, taxed: 146_153_846 });
	});

	it('shows how much is free of tax if the tax Act’s old name doesn’t mean the Code (section 19(1), entry 6)', () => {
		// Half of the basic pay for seven completed years, not of the wages that count for eight.
		expect(work({ basic: '30000', listed: '60000', start: '2019-04-01' })).toMatchObject({ years: 8, other: 10_500_000 });
		expect(work({ died: true, start: '2026-05-01' })).toMatchObject({ years: 1, other: 0 });
		// Both ways reach the limit, or nothing is paid yet.
		expect(work({ basic: '200000', start: '1997-01-01' }).other).toBeNull();
		expect(work({ start: '2024-01-01' }).other).toBeNull();
	});

	it('refuses what it can’t answer', () => {
		expect(() => work({ end: '2025-11-20' })).toThrow('21 November 2025');
		expect(work({ end: '2025-11-21' }).amount).toBeGreaterThan(0);
		expect(() => work({ basic: '' })).toThrow('basic pay');
		expect(() => work({ basic: '-5' })).toThrow('Basic pay and dearness allowance');
		expect(() => work({ start: '2026-02-30' })).toThrow('start date');
		expect(() => work({ start: '2027-01-02' })).toThrow('on or after');
	});
});
