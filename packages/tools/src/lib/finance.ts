import { phrase, ToolError, uiLabel } from '@tiffin/core';
import { basisPoints, checkedTotal, divide, requireCurrency, units, whole } from './amounts';
import { addMonths, compareDates, dayNumber, parseISODate } from './dates';
import { cagr, MAX_YEARS, presentValue } from './invest';
import { whatPercent } from './percent';

export const PERIODS = { month: 12, quarter: 4, year: 1 };
export interface Plan {
	initial: string;
	rate: string;
	period: keyof typeof PERIODS;
	timing: 'start' | 'end';
}

function assumptions(code: string, input: Plan) {
	const { decimals } = requireCurrency(code);
	const initial = units(input.initial, decimals, 'Starting balance');
	const rate = basisPoints(input.rate, phrase('Rate per {period}', { period: phrase(input.period) }), -100, 100);
	const frequency = PERIODS[input.period];
	return { initial, rate, decimals, frequency, early: input.timing === 'start', limit: MAX_YEARS * frequency };
}
type Assumptions = ReturnType<typeof assumptions>;

// The payments form a geometric series. Keep its exact integer numerator for goal comparisons:
// even a tiny floating-point error at a boundary can add a cent or an entire month.
const SCALE = 10000n;
function factors(plan: Assumptions, count: number) {
	const n = BigInt(count);
	const r = BigInt(plan.rate);
	const scale = SCALE ** n;
	const growth = (SCALE + r) ** n;
	const deposits = r === 0n ? n * scale : (growth - scale) / r * (plan.early ? SCALE + r : SCALE);
	return { scale, growth, deposits };
}

function schedule(plan: Assumptions, count: number, payment: number) {
	const growth = SCALE + BigInt(plan.rate);
	let balance = BigInt(plan.initial);
	let scale = 1n;
	return Array.from({ length: count }, (_, i) => {
		const paid = checkedTotal(plan.initial + payment * (i + 1));
		balance = balance * growth + BigInt(payment) * scale * (plan.early ? growth : SCALE);
		scale *= SCALE;
		// Convert only for display and return metrics, never to carry into the next period.
		const compound = checkedTotal(Number(balance / scale) + Number(balance % scale * 1000000000000n / scale) / 1e12);
		return { period: i + 1, paid, compound };
	});
}

/** Equivalent yearly compound change, with the same cash flows (not CAGR on the sum of deposits). */
function annualChange(plan: Assumptions, count: number, payment: number, value: number) {
	const { initial, early, frequency } = plan;
	const lastPayment = early ? 0 : payment;
	if (value < lastPayment) return null;
	if (value === lastPayment) return -100;
	if (value === initial + payment * count) return 0;
	if (!payment) return cagr(initial, value, count / frequency);
	// With non-negative deposits the final balance increases monotonically with the growth factor.
	const finalAt = (factor: number) => {
		let balance = initial;
		for (let i = 0; i < count; i++) balance = early ? (balance + payment) * factor : balance * factor + payment;
		return balance;
	};
	let low = 0;
	let high = 2;
	while (finalAt(high) < value) high *= 2;
	for (let step = 0; step < 64; step++) {
		const middle = (low + high) / 2;
		if (finalAt(middle) < value) low = middle;
		else high = middle;
	}
	return (high ** frequency - 1) * 100;
}

export interface InvestmentInput extends Plan {
	periods: string;
	payment: string;
	actual: string;
}

export function investment(code: string, input: InvestmentInput) {
	const plan = assumptions(code, input);
	const count = whole(input.periods, uiLabel('Periods'), 1, plan.limit);
	const payment = units(input.payment, plan.decimals, uiLabel('Deposit'));
	let exposure = 0n;
	const rows = schedule(plan, count, payment).map((row) => {
		// Simple interest accrues only on capital actually held for this period.
		exposure += BigInt(plan.early ? row.paid : row.paid - payment);
		const simple = checkedTotal(Number(BigInt(row.paid) * SCALE + exposure * BigInt(plan.rate)) / 10000);
		return { ...row, simple };
	});
	const { paid, simple, compound } = rows.at(-1)!;
	const held = plan.initial > 0 || (payment > 0 && (plan.early || count > 1));
	// A long loss can leave less than a fraction of a cent. Use the known rate, not that displayed balance.
	const compoundRate = ((1 + plan.rate / 10000) ** plan.frequency - 1) * 100;
	const returns = (value: number, knownRate?: number) => ({
		value,
		gain: value - paid,
		roi: whatPercent(value - paid, paid),
		annual: held ? knownRate ?? annualChange(plan, count, payment, value) : null
	});
	return {
		rows, paid, simple: returns(simple), compound: returns(compound, compoundRate),
		actual: input.actual.trim() ? returns(units(input.actual, plan.decimals, uiLabel('Actual ending value'))) : null
	};
}

export interface SavingsInput extends Plan {
	goal: string;
	solve: 'payment' | 'time';
	periods: string;
	payment: string;
}

export function savingsGoal(code: string, input: SavingsInput) {
	const plan = assumptions(code, input);
	const goal = units(input.goal, plan.decimals, 'Savings goal');
	const gap = (f: ReturnType<typeof factors>) => BigInt(goal) * f.scale - BigInt(plan.initial) * f.growth;
	let payment: number;
	let count: number;
	if (input.solve === 'payment') {
		count = whole(input.periods, uiLabel('Periods'), 1, plan.limit);
		const f = factors(plan, count);
		const shortfall = gap(f);
		if (shortfall > 0n && !f.deposits)
			throw new ToolError('Unreachable goal: the loss consumes every deposit. Lower the loss, or make each deposit at the end of the period.');
		payment = shortfall <= 0n ? 0 : divide(shortfall, f.deposits, 'up');
	} else {
		payment = units(input.payment, plan.decimals, uiLabel('Deposit'));
		const reaches = (n: number) => {
			const f = factors(plan, n);
			return BigInt(payment) * f.deposits >= gap(f);
		};
		count = 0;
		if (goal > plan.initial) {
			if (!reaches(plan.limit)) {
				const addition = BigInt(payment) * BigInt(plan.early ? 10000 + plan.rate : 10000);
				if ((!payment && (!plan.initial || plan.rate <= 0)) ||
					(plan.rate < 0 && addition <= BigInt(goal) * BigInt(-plan.rate)))
					throw new ToolError('Unreachable goal: the balance cannot grow to that amount. Increase the deposit or change the rate.');
				throw new ToolError(phrase('This would take more than {MAX_YEARS} years. Try a larger deposit or a lower goal.', { MAX_YEARS }));
			}
			// Look for the first closing balance at or above the goal, not a rounded estimate of time.
			let low = 1;
			count = plan.limit;
			while (low < count) {
				const mid = Math.floor((low + count) / 2);
				if (reaches(mid)) count = mid;
				else low = mid + 1;
			}
		}
	}
	const rows = schedule(plan, count, payment);
	const value = rows.at(-1)?.compound ?? plan.initial;
	const paid = rows.at(-1)?.paid ?? plan.initial;
	return { count, payment, goal, value, paid, interest: value - paid, rows };
}

export function purchasingPower(code: string, cost: string, start: string, end: string, inflation: string) {
	const amount = units(cost, requireCurrency(code).decimals, 'Original cost');
	const from = parseISODate(start);
	const to = parseISODate(end);
	if (!from || !to) throw new ToolError('Enter valid dates for both the original cost and comparison.');
	const rate = basisPoints(inflation, uiLabel('Annual inflation'), -99.99, 100) / 100;
	const reverse = compareDates(from, to) > 0;
	const [a, b] = reverse ? [to, from] : [from, to];
	let wholeYears = b.y - a.y;
	if (compareDates(addMonths(a, 12 * wholeYears), b) > 0) wholeYears--;
	const anniversary = dayNumber(addMonths(a, 12 * wholeYears));
	const next = dayNumber(addMonths(a, 12 * (wholeYears + 1)));
	const years = (reverse ? -1 : 1) * (wholeYears + (dayNumber(b) - anniversary) / (next - anniversary));
	if (Math.abs(years) > 100) throw new ToolError('Choose dates no more than 100 years apart.');
	const change = checkedTotal(100 * Math.expm1(Math.log1p(rate / 100) * years));
	const equivalent = checkedTotal(presentValue(amount, rate, -years));
	const power = checkedTotal(presentValue(amount, rate, years));
	return { amount, years, change, equivalent, power, difference: equivalent - amount };
}
