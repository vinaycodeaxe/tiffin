import { describe, expect, it } from 'vitest';
import { checkCsv, MAX_INPUT } from '../src/lib/csv-check';
import { sampleData, sampleFields } from '../src/lib/sample-data';
import { rowsToDelimited } from '../src/lib/table';
import { chartSeries, numberList, statistics } from '../src/lib/table-analysis';

const csv = '\uFEFFcode,place,note,value\r\n001,Pune,"first\r\nsecond",13\r\n002,दिल्ली,"say ""yes""",-2\r\n003,東京,,7\r\n';

describe('original delimited records', () => {
	it('keeps codes, Unicode, quoted newlines, escaped quotes, empty ends and the original headings', () => {
		const sheet = checkCsv(csv, ',');
		expect(sheet.problemCount).toBe(0);
		expect(sheet.rows).toEqual([
			['001', 'Pune', 'first\r\nsecond', '13'],
			['002', 'दिल्ली', 'say "yes"', '-2'],
			['003', '東京', '', '7']
		]);
		expect(checkCsv(' A ;a;b\r"one;two";;\r', ';')).toEqual({
			headers: [' A ', 'a', 'b'], rows: [['one;two', '', '']], problems: [], problemCount: 0
		});
		expect(checkCsv('x\ty\n"one\ttwo"\t', '\t').rows).toEqual([['one\ttwo', '']]);
	});

	it('reports all defects by logical record, without repairing the headings or dropping blank rows', () => {
		const bad = checkCsv('a, a ,\n"two\nlines",b,c\n\n1,2,3,4\n5,6,"unfinished', ',');
		expect(bad.headers).toEqual(['a', ' a ', '']);
		expect(bad.problems.map((p) => p.record)).toEqual([1, 1, 3, 4, 5]);
		expect(bad.problems.map((p) => p.message)).toEqual([
			expect.stringContaining('duplicate heading'), expect.stringContaining('empty heading'),
			'Expected 3 fields, found 1.', 'Expected 3 fields, found 4.', expect.stringContaining('unclosed quote')
		]);
		expect(checkCsv('a,b\nun"quoted,x\n"end"!,y', ',').problems.map((p) => p.record)).toEqual([2, 3]);
	});

	it('counts even undisplayed issues, and refuses oversized, empty and binary inputs', () => {
		const bad = checkCsv('a,b\n' + 'x\n'.repeat(130), ',');
		expect(bad.problemCount).toBe(130);
		expect(bad.problems).toHaveLength(100);
		for (const text of ['', 'x\0y', 'é'.repeat(MAX_INPUT / 2 + 1), ','.repeat(128), 'x\n'.repeat(10_002)])
			expect(() => checkCsv(text, ',')).toThrow();
	});
});

describe('table chart and statistics', () => {
	it('places negative and positive values around zero and keeps gaps at their own row positions', () => {
		const sheet = checkCsv(csv + '004,London,,\r\n005,,,+oops', ',');
		const chart = chartSeries(sheet, 0, 3);
		expect(chart.points.map((p) => p.label)).toEqual(['001', '002', '003', '004', '005']);
		expect(chart.points.map((p) => p.value)).toEqual([13, -2, 7, null, null]);
		expect(chart).toMatchObject({ min: -2, max: 13, missing: 2 });
		expect(chartSeries(numberList('0,0', ''), -1, 0)).toMatchObject({ min: 0, max: 1 });
		expect(chartSeries(numberList('-10,-20', ''), -1, 0)).toMatchObject({ min: -20, max: 0 });
		expect(() => chartSeries(sheet, 1, 2)).toThrow(/No numeric/);
		expect(() => chartSeries(numberList('1 '.repeat(201), ''), -1, 0)).toThrow(/200 rows/);
	});

	it('matches the numeric column and list, with inclusive percentiles and both variances', () => {
		const result = statistics(checkCsv(csv, ','), 3);
		expect(result).toEqual(statistics(numberList('13, -2\n7', ''), 0));
		expect(result.stats).toMatchObject({
			count: 3, total: 18, mean: 6, q1: 2.5, median: 7, q3: 10, min: -2, max: 13, populationVariance: 38, sampleVariance: 57
		});
		expect(statistics(numberList('1000000000000000 1000000000000001', ''), 0).stats?.populationVariance).toBe(0.25);
		expect(statistics(numberList('1e16, 1, -1e16', ''), 0).stats?.total).toBe(1);
	});

	it('keeps reliability-weighted percentiles and spread invariant when the weight scale changes', () => {
		for (const w of ['1,2,3', '.1,.2,.3', '1e-50,2e-50,3e-50', '1e50,2e50,3e50']) {
			const result = statistics(numberList('0,10,20', w), 0, 1).stats!;
			expect(result.median).toBe(15);
			expect(result.q1).toBe(10);
			expect(result.q3).toBe(20);
			expect(result.mean).toBeCloseTo(80 / 6);
			expect(result.populationVariance).toBeCloseTo(500 / 9);
			expect(result.sampleVariance).toBeCloseTo(1000 / 11);
		}
		const equal = statistics(numberList('13,-2,7', '2,2,2'), 0, 1).stats!;
		expect(equal).toMatchObject({ q1: 2.5, median: 7, sampleVariance: 57 });
		// For two distinct values the corrected sample variance is half the squared difference.
		expect(statistics(numberList('0,1.3', '1,1e80'), 0, 1).stats?.sampleVariance).toBeCloseTo(0.845);
	});

	it('distinguishes exclusions, a missing sample variance and no usable values', () => {
		const result = statistics(numberList('3,,0x10,4,6,7', '2,1,2,0,-1,no'), 0, 1);
		expect(result.excluded).toEqual({ blank: 1, invalid: 1, zeroWeight: 1, badWeight: 2 });
		expect(result.stats).toMatchObject({ count: 1, mean: 3, populationVariance: 0, sampleVariance: null });
		expect(statistics(numberList('NaN,Infinity,1e999,1e-999', ''), 0).stats).toBeNull();
		expect(statistics(numberList('1,2', '0,0'), 0, 1).stats).toBeNull();
		expect(() => numberList('1,2', '2')).toThrow(/one weight/);
	});
});

it('generates fictional, repeatable typed records with identical CSV and JSON values', () => {
	const fields = sampleFields.map((f) => f.key);
	const rows = sampleData(25, 0, fields);
	expect(sampleData(25, 0, fields)).toEqual(rows);
	expect(sampleData(25, 1, fields)).not.toEqual(rows);
	expect(sampleData(25, 0, ['email'])).toEqual(rows.map(({ email }) => ({ email })));
	expect(rows.every((r) => String(r.email).endsWith('@example.invalid'))).toBe(true);
	const csv = checkCsv(rowsToDelimited(rows, ',', true), ',');
	expect(csv.headers).toEqual(fields);
	expect(csv.rows).toEqual(rows.map((r) => fields.map((k) => String(r[k]))));
	expect(() => sampleData(1, -1, fields)).toThrow(/seed/);
	expect(() => sampleData(2001, 42, fields)).toThrow(/records/);
	expect(() => sampleData(10, 42, [])).toThrow(/field/);
});
