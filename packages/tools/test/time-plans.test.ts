import { describe, expect, it } from 'vitest';
import { ToolError } from '@tiffin/core';
import { weekRange, workingDays } from '../src/lib/datetime';
import { clockText, durationTotal, elapsedText } from '../src/lib/duration';
import { clockPlan, clockReading, pacePlan } from '../src/lib/time-plans';

describe('duration arithmetic', () => {
	it('carries across 24 hours without treating the answer as a clock time', () => {
		const sum = durationTotal('23:59:59.950 + 100ms');
		expect(elapsedText(sum.total)).toBe('24:00:00.050');
		expect(sum.iso).toBe('PT24H0.05S');
		expect(sum.seconds).toBe('86400.05');
		const negative = durationTotal('1.25h\r\n- 1d\n+ 14:59.999999999');
		expect(elapsedText(negative.total)).toBe('-22:30:00.000000001');
		expect(negative.iso).toBe('-PT22H30M0.000000001S');
		expect(durationTotal('0.1s + 0.2s - 300ms').iso).toBe('PT0S');
		expect(durationTotal('999999999999h + 1ns').seconds).toBe('3599999999996400.000000001');
		expect(durationTotal('.5min + 1.2ms + 25us').iso).toBe('PT30.001225S');
	});

	it('rejects invalid fields, unsupported precision and excessive work', () => {
		for (const input of ['1:60', '1:99:23', '1:2', '1:00:12.1234567890', '8', '1e4s', '1:30 +', '-+3s', '1.5ns', '', '1h\n'.repeat(101)])
			expect(() => durationTotal(input), input).toThrow(ToolError);
	});
});

describe('pace and clocks', () => {
	it('allocates a fractional last leg without losing a millisecond at the finish', () => {
		const plan = pacePlan('10.5', '55:00', '1');
		expect(plan.seconds).toBe('2200/7');
		expect(clockText(plan.paceMs)).toBe('00:05:14.286');
		expect(plan.rows).toHaveLength(11);
		expect(plan.rows.at(-1)).toEqual({ distance: '0.5', mark: '10.5', ms: 157143, at: 3300000 });
		expect(plan.rows.reduce((sum, row) => sum + row.ms, 0)).toBe(3300000);
		expect(pacePlan('0.3', '1s', '0.1').rows.map((r) => r.ms)).toEqual([333, 334, 333]);
		expect(pacePlan('1', '1:00:00', '5').rows[0]?.distance).toBe('1');
		expect(() => pacePlan('501', '55min', '1')).toThrow(/500/);
		expect(() => pacePlan('0', '55min', '1')).toThrow(/positive/);
		expect(() => pacePlan('1', '1ns', '1')).toThrow(/millisecond/);
	});

	it('jumps to the actual phase, never adds a final rest, and stops at zero', () => {
		const plan = clockPlan('rounds', '2s', '1s', '4');
		expect(clockReading(plan, 2000)).toEqual({ label: 'Rest time · round 1 of 4', ms: 1000, done: false });
		expect(clockReading(plan, 9500)).toEqual({ label: 'Focus time · round 4 of 4', ms: 1500, done: false });
		expect(clockReading(plan, 11000)).toMatchObject({ ms: 0, done: true });
		expect(clockReading(clockPlan('countdown', '5s', '', ''), 99999)).toMatchObject({ ms: 0, done: true });
		expect(clockReading(clockPlan('stopwatch', '', '', ''), 99999)).toMatchObject({ ms: 99999, done: false });
		expect(() => clockPlan('rounds', '1s', '2s', '101')).toThrow(/rounds/);
		expect(() => clockPlan('rounds', '1s', '0s', '2')).toThrow(/Rest/);
		expect(() => clockPlan('countdown', '169h', '', '')).toThrow(/168/);
	});
});

describe('ISO weeks and working days', () => {
	it('supports the two ISO directions and excludes each weekday holiday once', () => {
		const range = { week: '2020-W53', start: '2020-12-28', end: '2021-01-03' };
		expect(weekRange('2021-01-01')).toEqual(range);
		expect(weekRange('2020-W53')).toEqual(range);
		expect(weekRange('2024-12-30').week).toBe('2025-W01');
		expect(weekRange('0001-01-01')).toEqual({ week: '0001-W01', start: '0001-01-01', end: '0001-01-07' });
		expect(workingDays(range.start, range.end, true, '2021-01-01,2021-01-01\n2021-01-02\n2021-01-04'))
			.toEqual({ weekdays: 5, excluded: 1, working: 4 });
	});

	it('counts calendar dates across DST with explicit end rules and no assumed holidays', () => {
		expect(workingDays('2024-03-08', '2024-03-11', true, '').working).toBe(2);
		expect(workingDays('2024-03-08', '2024-03-11', false, '2024-03-11').working).toBe(1);
		expect(workingDays('2021-01-01', '2021-01-01', true, '').working).toBe(1);
		expect(workingDays('2021-01-01', '2021-01-01', false, '').working).toBe(0);
		for (const bad of ['2021-W53', '2021-W00', '2021-02-29', '0000-W01', '2024-01-32'])
			expect(() => weekRange(bad)).toThrow(ToolError);
		expect(() => workingDays('2021-01-02', '2021-01-01', true, '')).toThrow(/end date/);
		expect(() => workingDays('2021-01-01', '2021-01-02', true, '2020-02-30')).toThrow(/Holiday/);
		expect(() => workingDays('2021-01-01', '2021-01-02', true, '2021-01-01\n'.repeat(1001))).toThrow(/1000/);
	});
});
