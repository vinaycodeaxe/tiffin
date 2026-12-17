import { describe, expect, it } from 'vitest';
import { investment, purchasingPower, savingsGoal, type InvestmentInput, type SavingsInput } from '../src/lib/finance';

const plan: InvestmentInput = {
	initial: '1000', payment: '100', rate: '1', period: 'month', periods: '12', timing: 'end', actual: ''
};

describe('cash flows and annual change', () => {
	it('credits only held deposits and does not compound the simple interest', () => {
		const end = investment('USD', plan);
		expect(end.rows[0]).toMatchObject({ paid: 110000, simple: 111000, compound: 111000 });
		expect(end.simple.value).toBe(238600);
		expect(end.compound.value / 100).toBeCloseTo(2395.07533145, 8);
		expect(end.compound.annual).toBeCloseTo(12.682503, 5);
		const start = investment('USD', { ...plan, timing: 'start' });
		expect(start.compound.value / 100).toBeCloseTo(2407.75783446, 8);
		expect(start.simple.value).toBe(239800);
		expect(start.compound.annual).toBeCloseTo(end.compound.annual!, 8);
	});
	it('distinguishes a total loss, partial loss, no return and no capital', () => {
		const cash = { ...plan, period: 'year' as const, payment: '0', periods: '2', rate: '-10', actual: '0' };
		const result = investment('INR', cash);
		expect(result.compound).toMatchObject({ value: 81000, roi: -19 });
		expect(result.compound.annual).toBeCloseTo(-10);
		expect(result.actual).toMatchObject({ roi: -100, annual: -100 });
		expect(investment('USD', { ...cash, rate: '0' }).simple).toMatchObject({ gain: 0, roi: 0, annual: 0 });
		expect(investment('USD', { ...cash, initial: '0' }).compound).toMatchObject({ value: 0, roi: null, annual: null });
		expect(investment('USD', { ...plan, initial: '0', periods: '1' }).compound.annual).toBeNull();
		expect(investment('USD', { ...cash, rate: '-100' }).simple).toMatchObject({ roi: -200, annual: null });
		expect(investment('USD', { ...cash, initial: '.01', rate: '-50', periods: '60' }).compound.annual).toBe(-50);
	});
	it('rejects results outside the stated bounds instead of returning infinity', () => {
		for (const patch of [{ rate: '-101' }, { rate: 'Infinity' }, { periods: '721' }, { periods: '720', rate: '100' }])
			expect(() => investment('JPY', { ...plan, ...patch })).toThrow();
	});
});

describe('saving for a target', () => {
	const goal: SavingsInput = { ...plan, goal: '3000', solve: 'payment' };
	it('rounds up in the chosen currency and finds the first whole closing period', () => {
		for (const [rate, timing, cents] of [['1', 'end', 14770], ['1', 'start', 14624], ['0', 'end', 16667], ['-1', 'end', 18604]] as const) {
			const result = savingsGoal('INR', { ...goal, rate, timing });
			expect(result.payment).toBe(cents);
			expect(result.value).toBeGreaterThanOrEqual(300000);
			const time = { ...goal, rate, timing, solve: 'time' as const };
			expect(savingsGoal('INR', { ...time, payment: String(cents / 100) }).count).toBe(12);
			expect(savingsGoal('INR', { ...time, payment: String((cents - 1) / 100) }).count).toBe(13);
		}
		expect(savingsGoal('JPY', goal).payment).toBe(148);
		expect(savingsGoal('USD', { ...goal, periods: '1', goal: '1010.01' }).payment).toBe(1);
	});
	it('handles money already saved, unreachable and asymptotic targets, and finite horizons', () => {
		const time = { ...goal, solve: 'time' as const, payment: '0' };
		expect(savingsGoal('USD', { ...time, goal: '1000' })).toMatchObject({ count: 0, value: 100000 });
		expect(savingsGoal('USD', { ...time, goal: '1010' }).count).toBe(1);
		expect(savingsGoal('USD', { ...goal, goal: '1000' }).payment).toBe(0);
		expect(() => savingsGoal('USD', { ...time, rate: '0' })).toThrow(/Unreachable/);
		expect(() => savingsGoal('USD', { ...time, rate: '-1', payment: '30' })).toThrow(/Unreachable/);
		expect(() => savingsGoal('USD', { ...goal, rate: '-100', timing: 'start' })).toThrow(/Unreachable/);
		expect(() => savingsGoal('USD', { ...time, rate: '0', payment: '1' })).toThrow(/60 years/);
	});
});

it('compares prices both ways using calendar anniversaries, not a fixed 365-day year', () => {
	const power = (a: string, b: string, rate = '10') => purchasingPower('GBP', '100', a, b, rate);
	const forward = power('2024-02-29', '2026-02-28');
	expect(forward.years).toBe(2);
	expect(forward.equivalent).toBeCloseTo(12100);
	expect(power('2026-02-28', '2024-02-29').equivalent).toBeCloseTo(forward.power);
	expect(power('2024-01-01', '2024-07-02', '21').equivalent).toBeCloseTo(11000);
	expect(power('2024-01-01', '2025-01-01', '-5').equivalent).toBeCloseTo(9500);
	expect(power('2024-01-01', '2024-01-01').change).toBe(0);
	expect(() => power('2023-02-29', '2024-02-28')).toThrow(/dates/);
	expect(() => power('2023-01-01', '2024-01-01', '-100')).toThrow(/inflation/);
});
