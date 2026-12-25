import { describe, expect, it } from 'vitest';
import { PDFDocument } from '@cantoo/pdf-lib';
import { addMonths, age, dayNumber, eligibility, isLeapYear, parseISODate, toISODate, weekday, WEEKDAYS, type YMD } from '../src/lib/dates';
import { amortize, byYear, emi, instalmentDate, scheduleCsv } from '../src/lib/loan';
import { beforeGst2, GST_2_DATE, gst, gstRatesFor, invoice, isOutdatedRate } from '../src/lib/gst';
import { beforeChange, changeBy, percentChange, percentOf, tidy, wholeFromPart, whatPercent } from '../src/lib/percent';
import { cagr, lumpsum, presentValue, sip, sipFutureValue } from '../src/lib/invest';
import { belowAbsoluteZero, CATEGORIES, convert, formatValue, significant } from '../src/lib/units';
import { compactIndian, csvField, csvNumber, formatMoney, formatNumber, parseAmount, roundTo } from '../src/lib/money';
import { convertScale, inOnes, rupeesInWords, withDecimals, wordsIndian, wordsInternational } from '../src/lib/numwords';
import { tablePdf, winAnsi } from '../src/lib/report-pdf';
import { ctx, pdfLines } from './helpers';

const d = (s: string): YMD => parseISODate(s)!;

describe('dates & age', () => {
	it('knows leap years and rejects impossible dates', () => {
		expect([2000, 1900, 2024, 2023, 2100].map(isLeapYear)).toEqual([true, false, true, false, false]);
		expect(parseISODate('2024-02-29')).toEqual({ y: 2024, m: 2, d: 29 });
		expect(parseISODate('2023-02-29')).toBeNull();
		expect(parseISODate('2024-13-01')).toBeNull();
		expect(parseISODate('15/08/1995')).toBeNull();
		expect(toISODate({ y: 47, m: 8, d: 5 })).toBe('0047-08-05');
	});

	it('adds months with month-end clamping', () => {
		expect(toISODate(addMonths(d('2023-01-31'), 1))).toBe('2023-02-28');
		expect(toISODate(addMonths(d('2024-01-31'), 1))).toBe('2024-02-29');
		expect(toISODate(addMonths(d('2024-03-31'), -1))).toBe('2024-02-29');
		expect(toISODate(addMonths(d('2024-12-15'), 1))).toBe('2025-01-15');
	});

	it('computes exact age as on a cut-off date', () => {
		const a = age(d('1995-08-15'), d('2026-08-01'))!;
		expect([a.years, a.months, a.days]).toEqual([30, 11, 17]);
		expect(a.totalMonths).toBe(371);
		expect(a.totalDays).toBe(dayNumber(d('2026-08-01')) - dayNumber(d('1995-08-15')));
		expect(a.totalWeeks * 7 + a.weekDays).toBe(a.totalDays);
		expect(age(d('2000-01-01'), d('2000-12-31'))!.totalDays).toBe(365);
		expect(age(d('2026-01-02'), d('2026-01-01'))).toBeNull();
	});

	it('handles month ends and 29 February birthdays', () => {
		const feb = age(d('2023-01-31'), d('2023-02-28'))!;
		expect([feb.years, feb.months, feb.days]).toEqual([0, 1, 0]);
		const mar = age(d('2023-01-31'), d('2023-03-01'))!;
		expect([mar.years, mar.months, mar.days]).toEqual([0, 1, 1]);
		const leapMar = age(d('2024-01-31'), d('2024-03-01'))!;
		expect([leapMar.months, leapMar.days]).toEqual([1, 1]);

		const leapling = age(d('2000-02-29'), d('2001-02-28'))!;
		expect([leapling.years, leapling.months, leapling.days]).toEqual([1, 0, 0]);
		expect(leapling.isBirthday).toBe(true);
		const after = age(d('2000-02-29'), d('2001-03-01'))!;
		expect([after.years, after.months, after.days]).toEqual([1, 0, 1]);
		expect(toISODate(after.nextBirthday)).toBe('2002-02-28');
		expect(toISODate(age(d('2000-02-29'), d('2003-03-01'))!.nextBirthday)).toBe('2004-02-29');
	});

	it('finds the next birthday and the weekday of birth', () => {
		const a = age(d('1990-12-25'), d('2026-12-14'))!;
		expect(toISODate(a.nextBirthday)).toBe('2026-12-25');
		expect(a.daysToBirthday).toBe(11);
		expect(a.turning).toBe(36);
		const today = age(d('1990-12-14'), d('2026-12-14'))!;
		expect(today.isBirthday).toBe(true);
		expect(today.daysToBirthday).toBe(0);
		expect(today.turning).toBe(36);
		expect(weekday(d('1947-08-15'))).toBe(5); // Friday
		expect(weekday(d('2000-01-01'))).toBe(6); // Saturday
		expect(weekday(d('1970-01-01'))).toBe(4); // Thursday
		expect(WEEKDAYS[weekday(d('1995-08-15'))]).toBe('Tuesday');
	});

	it('checks exam age limits and the qualifying birth-date range', () => {
		const on = d('2026-08-01');
		const ok = eligibility(d('2000-01-01'), on, 21, 32)!;
		expect(ok.eligible).toBe(true);
		expect(toISODate(ok.bornOnOrBefore!)).toBe('2005-08-01');
		expect(toISODate(ok.bornOnOrAfter!)).toBe('1993-08-02');
		expect(eligibility(d('2005-08-01'), on, 21, 32)!.eligible).toBe(true);
		expect(eligibility(d('1993-08-02'), on, 21, 32)!.eligible).toBe(true);
		expect(eligibility(d('1993-08-01'), on, 21, 32)!.tooOld).toBe(true);
		const young = eligibility(d('2006-01-01'), on, 21, null)!;
		expect(young.tooYoung).toBe(true);
		expect(young.daysShort).toBe(153);
		expect(young.bornOnOrAfter).toBeNull();
		expect(toISODate(eligibility(d('2024-02-29'), d('2025-02-28'), 1)!.bornOnOrBefore!)).toBe('2024-02-29');
		expect(eligibility(d('2000-01-01'), on)).toBeNull();
	});
});

describe('loans', () => {
	it('computes EMIs like bank tables', () => {
		expect(Math.round(emi(1_000_000, 8.5, 240))).toBe(8678);
		expect(roundTo(emi(100_000, 12, 12), 2)).toBe(8884.88);
		expect(emi(120_000, 0, 12)).toBe(10_000);
		expect(emi(0, 10, 12)).toBe(0);
	});

	it('builds a schedule that repays exactly', () => {
		const r = amortize({ principal: 100_000, annualRate: 12, months: 12 });
		expect(r.rows).toHaveLength(12);
		expect(r.months).toBe(12);
		expect(r.rows.at(-1)!.closing).toBe(0);
		expect(r.rows.reduce((n, x) => n + x.principal, 0)).toBeCloseTo(100_000, 6);
		expect(r.totalInterest).toBeCloseTo(6618.55, 1);
		expect(r.totalPaid).toBeCloseTo(106_618.55, 1);
		expect(r.rows[0]!.interest).toBeCloseTo(1000, 6);
		expect(r.interestSaved).toBe(0);
	});

	it('shortens the loan with a prepayment (or lowers the EMI)', () => {
		const base = { principal: 1_000_000, annualRate: 8.5, months: 240 };
		const tenure = amortize({ ...base, prepayments: [{ month: 12, amount: 200_000 }] });
		expect(tenure.months).toBeLessThan(240);
		expect(tenure.monthsSaved).toBe(240 - tenure.months);
		expect(tenure.interestSaved).toBeGreaterThan(300_000);
		expect(tenure.rows[11]!.prepayment).toBe(200_000);
		expect(tenure.rows[12]!.emi).toBeCloseTo(tenure.emi, 6);
		expect(tenure.rows.reduce((n, x) => n + x.principal + x.prepayment, 0)).toBeCloseTo(1_000_000, 4);

		const lower = amortize({ ...base, prepayments: [{ month: 12, amount: 200_000 }], reduce: 'emi' });
		expect(lower.months).toBe(240);
		expect(lower.rows[12]!.emi).toBeLessThan(lower.emi - 1000);
		expect(lower.interestSaved).toBeLessThan(tenure.interestSaved);

		const extra = amortize({ ...base, extraMonthly: 2000 });
		expect(extra.months).toBeLessThan(200);
		expect(extra.rows.at(-1)!.closing).toBe(0);
	});

	it('exports the schedule as CSV, one line per instalment', () => {
		const r = amortize({ principal: 1_000_000, annualRate: 8.5, months: 240 });
		const lines = scheduleCsv(r.rows).split('\n');
		expect(lines.pop()).toBe('');
		expect(lines).toHaveLength(241);
		expect(lines[0]).toBe('EMI no.,Month,Opening balance,EMI,Principal,Interest,Prepayment,Closing balance');
		expect(lines[1]).toMatch(/^1,,1000000\.00,8678\.\d\d,1594\.\d\d,7083\.33,0\.00,998405\.\d\d$/);
		expect(lines.at(-1)).toMatch(/^240,,8\d{3}\.\d\d,.*,0\.00$/);
		const dated = scheduleCsv(r.rows.slice(0, 3), { year: 2026, month: 11 }).split('\n');
		expect(dated.slice(1, 4).map((l) => l.split(',')[1])).toEqual(['2026-11', '2026-12', '2027-01']);
	});

	it('rejects impossible loans', () => {
		expect(() => amortize({ principal: 0, annualRate: 9, months: 12 })).toThrow(/amount/);
		expect(() => amortize({ principal: 1000, annualRate: 9, months: 0 })).toThrow(/Tenure/);
		expect(() => amortize({ principal: 1000, annualRate: 120, months: 10 })).toThrow(/rate/);
	});

	it('groups by calendar year and dates instalments', () => {
		const r = amortize({ principal: 100_000, annualRate: 10, months: 24 });
		const years = byYear(r.rows, 100_000, { year: 2026, month: 11 });
		expect(years.map((y) => y.year)).toEqual([2026, 2027, 2028]);
		expect(years[0]!.emi).toBeCloseTo(r.emi * 2, 6);
		expect(years.reduce((n, y) => n + y.principal, 0)).toBeCloseTo(100_000, 6);
		expect(years.at(-1)!.paidShare).toBe(1);
		expect(byYear(r.rows, 100_000).map((y) => y.year)).toEqual([1, 2]);
		expect(instalmentDate(3, { year: 2026, month: 11 })).toEqual({ year: 2027, month: 1 });
	});
});

describe('GST', () => {
	it('knows which slabs applied on a date (GST 2.0 from 22 September 2025)', () => {
		expect(GST_2_DATE).toBe('2025-09-22');
		expect(beforeGst2('2025-09-21')).toBe(true);
		expect(beforeGst2('2025-09-22')).toBe(false);
		expect(gstRatesFor('2026-01-01').map((r) => r.rate)).toEqual([0, 0.25, 3, 5, 18, 40]);
		expect(gstRatesFor('2024-06-30').map((r) => r.rate)).toEqual([0, 0.25, 3, 5, 12, 18, 28]);
		expect(isOutdatedRate(12, '2026-01-01')).toBe(true);
		expect(isOutdatedRate(40, '2025-01-01')).toBe(true);
		expect(isOutdatedRate(28, '2025-01-01')).toBe(false);
		expect(isOutdatedRate(7.5, '2026-01-01')).toBe(false);
		expect(gstRatesFor('2025-03-31').map((r) => r.rate)).toContain(28);
		expect(gstRatesFor('2025-03-31').map((r) => r.rate)).not.toContain(40);
		expect(isOutdatedRate(28, '2026-03-31')).toBe(true);
	});

	it('adds and removes GST with the CGST/SGST or IGST split', () => {
		expect(gst(1000, 18, 'add')).toEqual({ base: 1000, tax: 180, total: 1180, cgst: 90, sgst: 90, igst: 0 });
		expect(gst(1180, 18, 'remove')).toMatchObject({ base: 1000, tax: 180, total: 1180 });
		expect(gst(999, 18, 'remove')).toEqual({ base: 846.61, tax: 152.39, total: 999, cgst: 76.2, sgst: 76.19, igst: 0 });
		expect(gst(1000, 18, 'add', 'inter')).toMatchObject({ cgst: 0, sgst: 0, igst: 180 });
		expect(gst(1000, 0.25, 'add').tax).toBe(2.5);
		expect(gst(50000, 3, 'add').tax).toBe(1500);
		expect(gst(100, 40, 'remove').base).toBe(71.43);
		expect(() => gst(Number.NaN, 18, 'add')).toThrow();
	});

	it('totals invoice lines by rate, in whole paise', () => {
		const inv = invoice(
			[
				{ description: 'Thali', qty: 2, price: 500, rate: 18, inclusive: false },
				{ description: 'Tiffin box', qty: 1, price: 1050, rate: 5, inclusive: true },
				{ description: 'Lassi', qty: 3, price: 99.99, rate: 18, inclusive: false }
			],
			'intra',
			true
		);
		expect(inv.byRate.map((r) => [r.rate, r.base, r.tax])).toEqual([
			[5, 1000, 50],
			[18, 1299.97, 233.99]
		]);
		expect(inv.totals).toMatchObject({ base: 2299.97, tax: 283.99, total: 2583.96 });
		expect(inv.totals.cgst + inv.totals.sgst).toBeCloseTo(inv.totals.tax, 9);
		expect(inv.roundOff).toBeCloseTo(0.04, 9);
		expect(inv.payable).toBe(2584);
		expect(invoice([{ description: '', qty: 1, price: Number.NaN, rate: 18, inclusive: false }], 'inter').lines).toHaveLength(0);
		const two = invoice(
			[
				{ description: '', qty: 1, price: 500, rate: 18, inclusive: false },
				{ description: '', qty: 1, price: 500, rate: 5, inclusive: false }
			],
			'intra'
		);
		expect(formatMoney(two.totals.total, 'INR', 2, true)).toBe('₹1,115.00');
		expect(formatMoney(gst(999, 18, 'remove', 'inter').igst, 'INR', 2, true)).toBe('₹152.39');
	});
});

describe('percentages', () => {
	it('answers the everyday questions', () => {
		expect(percentOf(20, 150)).toBe(30);
		expect(whatPercent(45, 60)).toBe(75);
		expect(whatPercent(1, 0)).toBeNull();
		expect(percentChange(50, 65)).toBeCloseTo(30, 9);
		expect(percentChange(80, 60)).toBe(-25);
		expect(percentChange(0, 5)).toBeNull();
		expect(changeBy(200, 15)).toBeCloseTo(230, 9);
		expect(changeBy(200, -15)).toBeCloseTo(170, 9);
		expect(wholeFromPart(30, 20)).toBe(150);
		expect(beforeChange(1180, 18)).toBeCloseTo(1000, 9);
		expect(beforeChange(1, -100)).toBeNull();
		expect(tidy(0.1 + 0.2)).toBe('0.3');
		expect(tidy(1234567.891)).toBe('12,34,567.891');
		expect(tidy(null)).toBe('—');
		expect(tidy(percentOf(20, 150))).toBe('30');
		expect(tidy(percentOf(12.5, 640))).toBe('80');
		expect(tidy(beforeChange(1180, 18))).toBe('1,000');
	});
});

describe('investments', () => {
	it('matches the standard SIP formula', () => {
		const r = sip(10_000, 12, 10);
		expect(r.invested).toBe(1_200_000);
		expect(r.value).toBeCloseTo(2_323_390.76, 1);
		expect(r.value).toBeCloseTo(sipFutureValue(10_000, 12, 120), 4);
		expect(r.yearly).toHaveLength(10);
		expect(r.gains).toBeCloseTo(r.value - r.invested, 6);
		expect(sip(5000, 0, 2).value).toBeCloseTo(120_000, 6);
	});

	it('steps the SIP up every year', () => {
		const r = sip(10_000, 12, 2, 10);
		expect(r.invested).toBeCloseTo(120_000 + 132_000, 6);
		const expected = sipFutureValue(10_000, 12, 12) * Math.pow(1.01, 12) + sipFutureValue(11_000, 12, 12);
		expect(r.value).toBeCloseTo(expected, 4);
		expect(() => sip(1000, 12, 0)).toThrow(/Period/);
	});

	it('compounds a lump sum yearly and adjusts for inflation', () => {
		expect(lumpsum(100_000, 12, 10).value).toBeCloseTo(310_584.82, 1);
		expect(formatMoney(lumpsum(100_000, 12, 10).value, 'INR', 0)).toBe('₹3,10,585');
		const r = sip(10_000, 12, 10);
		expect([formatMoney(r.value, 'INR', 0), formatMoney(r.invested, 'INR', 0)]).toEqual(['₹23,23,391', '₹12,00,000']);
		expect(presentValue(100, 6, 1)).toBeCloseTo(94.34, 2);
		expect(cagr(100, 200, 6)).toBeCloseTo(12.246, 2);
		expect(cagr(0, 200, 6)).toBeNull();
	});
});

describe('units', () => {
	it('converts with exact definitions', () => {
		expect(significant(convert(1, 'length', 'in', 'cm'))).toBe(2.54);
		expect(significant(convert(1, 'length', 'mi', 'km'))).toBe(1.609344);
		expect(significant(convert(1, 'mass', 'tola', 'g'))).toBe(11.6638038);
		expect(significant(convert(1, 'area', 'acre', 'guntha'))).toBe(40);
		expect(significant(convert(1, 'area', 'acre', 'cent'))).toBe(100);
		expect(significant(convert(1, 'area', 'yd2', 'ft2'))).toBe(9);
		expect(significant(convert(1, 'data', 'GiB', 'MB'))).toBe(1073.741824);
		expect(convert(1, 'energy', 'kWh', 'J')).toBe(3.6e6);
		expect(significant(convert(1, 'pressure', 'atm', 'psi'), 6)).toBe(14.6959);
		expect(significant(convert(36, 'speed', 'kmh', 'mps'))).toBe(10);
	});

	it('converts temperatures', () => {
		expect(convert(100, 'temperature', 'c', 'f')).toBe(212);
		expect(convert(-40, 'temperature', 'f', 'c')).toBe(-40);
		expect(significant(convert(0, 'temperature', 'k', 'c'))).toBe(-273.15);
		expect(belowAbsoluteZero(-300, 'c')).toBe(true);
		expect(belowAbsoluteZero(0, 'k')).toBe(false);
		expect(formatValue(convert(1, 'mass', 'kg', 'lb'))).toBe('2.204623');
		expect(formatValue(convert(1, 'mass', 'lb', 'kg'))).toBe('0.45359237');
		expect(formatValue(convert(100, 'temperature', 'f', 'c'))).toBe('37.777778');
	});

	it('has unique unit ids and formats results', () => {
		for (const c of CATEGORIES) expect(new Set(c.units.map((x) => x.id)).size, c.id).toBe(c.units.length);
		expect(significant(0.1 + 0.2)).toBe(0.3);
		expect(formatValue(1e-9)).toBe('1e-9');
		expect(formatValue(1234567.5)).toBe('12,34,567.5');
		expect(() => convert(1, 'nope', 'a', 'b')).toThrow();
	});
});

describe('money & numbers', () => {
	it('formats rupees with lakh/crore grouping', () => {
		expect(formatMoney(500_000)).toBe('₹5,00,000');
		expect(formatMoney(10_624.567)).toBe('₹10,624.57');
		expect(formatMoney(1250, 'USD')).toBe('$1,250');
		expect(formatMoney(12.5, 'INR', 2, true)).toBe('₹12.50');
		expect(compactIndian(1_234_567)).toBe('12.35 lakh');
		expect(compactIndian(25_000_000)).toBe('2.5 crore');
		expect(compactIndian(45_000)).toBe('45,000');
	});

	it('rounds half away from zero without float surprises', () => {
		expect(roundTo(1.005, 2)).toBe(1.01);
		expect(roundTo(2.675, 2)).toBe(2.68);
		expect(roundTo(-2.5, 0)).toBe(-3);
		expect(roundTo(0, 2)).toBe(0);
		expect(csvNumber(-0.001)).toBe('0.00');
	});

	it('reads amounts the way people type them', () => {
		expect(parseAmount('₹ 5,00,000')).toBe(500_000);
		expect(parseAmount('50 lakh')).toBe(5_000_000);
		expect(parseAmount('1.2 cr')).toBe(12_000_000);
		expect(parseAmount('10k')).toBe(10_000);
		expect(parseAmount('Rs. 900')).toBe(900);
		expect(parseAmount('2.5 million')).toBe(2_500_000);
		expect(parseAmount('-12.5')).toBe(-12.5);
		expect(parseAmount('abc')).toBeNull();
		expect(parseAmount('12 apples')).toBeNull();
		expect(parseAmount('')).toBeNull();
	});

	it('spells numbers in the Indian and international systems', () => {
		expect(wordsIndian(12_345_678)).toBe('one crore twenty-three lakh forty-five thousand six hundred seventy-eight');
		expect(wordsIndian(100_000)).toBe('one lakh');
		expect(wordsIndian(1050)).toBe('one thousand fifty');
		expect(wordsIndian(12_340_000_000)).toBe('one thousand two hundred thirty-four crore');
		expect(wordsIndian(0)).toBe('zero');
		expect(wordsInternational(12_345_678)).toBe('twelve million three hundred forty-five thousand six hundred seventy-eight');
		expect(wordsInternational(1_000_000_001)).toBe('one billion one');
		expect(rupeesInWords(1_234_567.5)).toBe('Rupees Twelve Lakh Thirty-Four Thousand Five Hundred Sixty-Seven and Fifty Paise Only');
		expect(rupeesInWords(0)).toBe('Rupees Zero Only');
		expect(withDecimals(3.14, wordsIndian)).toBe('three point one four');
		expect(withDecimals(-0.5, wordsInternational)).toBe('minus zero point five');
		expect(() => wordsIndian(1e20)).toThrow(RangeError);
	});

	it('converts between lakh/crore and million/billion', () => {
		expect(convertScale(2.5, 'crore', 'million')).toBe(25);
		expect(convertScale(1, 'billion', 'arab')).toBe(1);
		expect(convertScale(10, 'lakh', 'million')).toBe(1);
		expect(inOnes(2.5, 'crore')).toBe(25_000_000);
		expect(formatNumber(inOnes(2.5, 'crore'), 'en-IN', 4)).toBe('2,50,00,000');
		expect(withDecimals(inOnes(2.5, 'crore'), wordsIndian)).toBe('two crore fifty lakh');
		expect(() => convertScale(1, 'zillion', 'one')).toThrow(/zillion/);
	});

	it('makes spreadsheet-safe CSV fields', () => {
		expect(csvField('=1+1')).toBe("'=1+1");
		expect(csvField('a,b')).toBe('"a,b"');
		expect(csvField('-5')).toBe('-5');
		expect(csvField("-1+cmd|' /C calc'!A0")).toBe("'-1+cmd|' /C calc'!A0");
		expect(csvField('say "hi"')).toBe('"say ""hi"""');
	});
});

describe('PDF reports', () => {
	it('draws a paginated table with only WinAnsi characters', async () => {
		expect(winAnsi('₹5,00,000 − 2 · €3 ✓')).toBe('Rs 5,00,000 - 2 · €3 ?');
		const rows = Array.from({ length: 120 }, (_, i) => [String(i + 1), `Row ${i + 1}`, '₹1,000']);
		const bytes = await tablePdf({ title: 'EMI schedule', subtitle: 'Loan of ₹10,00,000', summary: [['EMI', '₹8,678']], columns: ['#', 'Month', 'EMI'], rows });
		const doc = await PDFDocument.load(bytes);
		expect(doc.getPageCount()).toBeGreaterThanOrEqual(2);
		expect(doc.getTitle()).toBe('EMI schedule');
	});

	it('prints ₹ and India’s scripts when Tiffin’s fonts are available', { timeout: 60_000 }, async () => {
		const bytes = await tablePdf({ title: 'EMI schedule', subtitle: 'गृह ऋण ₹10,00,000', summary: [['मासिक EMI', '₹8,678']], columns: ['#', 'Month', 'EMI'], rows: [['1', 'जनवरी 2026', '₹8,678']] }, ctx());
		const text = (await pdfLines(bytes))[0]!.join('\n');
		for (const t of ['गृह ऋण ₹10,00,000', 'मासिक EMI', '₹8,678', 'जनवरी 2026']) expect(text).toContain(t);
	});
});
