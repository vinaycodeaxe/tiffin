/**
 * Fixed and recurring deposits, the way Indian banks describe them (the Indian Banks' Association convention):
 * - a reinvested deposit compounds over each completed period, then earns simple interest for the days left;
 * - days count as 1/365 of a year, or 1/366 when they fall in a leap year;
 * - monthly payouts use a discounted rate, as they arrive before the quarter is over;
 * - each recurring instalment earns (1 + rate/400) to the power of the months it is held ÷ 3.
 * Amounts stay exact (big integers) until each one is rounded, once, to the currency's smallest unit.
 */
import { phrase, ToolError, uiLabel } from '@tiffin/core';
import { basisPoints, checkedTotal, requireCurrency, units, whole } from './amounts';
import { addDays, addMonths, compareDates, dayNumber, isLeapYear, parseISODate, toISODate, type YMD } from './dates';
import { decimal, rounded } from './rational';

export const MAX_DEPOSIT_MONTHS = 240;
const MAX_RATE = 50;

export type Compounding = 'month' | 'quarter' | 'half' | 'year' | 'none';
export type Payout = 'month' | 'quarter';
const MONTHS_IN = { month: 1, quarter: 3, half: 6, year: 12 };

export interface FixedInput {
	amount: string;
	rate: string;
	years: string;
	months: string;
	days: string;
	start: string;
	interest: 'reinvest' | 'payout';
	compounding: Compounding;
	payout: Payout;
}

export interface DepositRow {
	date: string;
	/** Instalments paid in since the row before (recurring deposits). */
	paid?: number;
	/** Interest added (or paid out) at this date. */
	interest: number;
	balance: number;
}

export interface Deposit {
	/** Everything the person puts in. */
	paid: number;
	interest: number;
	/** What the bank hands over on the last day. */
	maturity: number;
	end: string;
	rows: DepositRow[];
	/** Days after the last completed period, which earn simple interest. */
	extraDays: number;
	/** Yearly rate that compounding works out to, in percent. */
	effective: string | null;
	/** Each regular payout, for a deposit that pays interest out. */
	payout: number | null;
}

const minor = (n: bigint, d: bigint) => checkedTotal(Number(rounded({ n, d })));

function startDate(text: string): YMD {
	const date = parseISODate(text);
	if (!date || date.y < 1950 || date.y > 2150) throw new ToolError('Enter a start date from 1950 to 2150.');
	return date;
}

/** Nights between two dates, split by whether they fall in a leap year. */
export function daysByYear(from: YMD, to: YMD): { common: number; leap: number } {
	const days = { common: 0, leap: 0 };
	for (let y = from.y; y <= to.y; y++) {
		const first = Math.max(dayNumber(from), dayNumber({ y, m: 1, d: 1 }));
		const last = Math.min(dayNumber(to), dayNumber({ y: y + 1, m: 1, d: 1 }));
		if (last > first) days[isLeapYear(y) ? 'leap' : 'common'] += last - first;
	}
	return days;
}

/** Simple interest on 1 for these dates, as a numerator over DAYS. The rate is in hundredths of a percent. */
const DAYS = 10000n * 365n * 366n;
function dailyInterest(rate: bigint, from: YMD, to: YMD): bigint {
	const { common, leap } = daysByYear(from, to);
	return rate * (366n * BigInt(common) + 365n * BigInt(leap));
}

export function fixedDeposit(code: string, input: FixedInput): Deposit {
	const { decimals } = requireCurrency(code);
	const principal = units(input.amount, decimals, uiLabel('Deposit amount'));
	if (!principal) throw new ToolError('Enter a deposit amount above zero.');
	const rate = BigInt(basisPoints(input.rate, uiLabel('Yearly interest rate (%)'), 0, MAX_RATE));
	const part = (text: string, label: string, max: number) => (text.trim() ? whole(text, label, 0, max) : 0);
	const months = 12 * part(input.years, uiLabel('Years'), 20) + part(input.months, uiLabel('Months'), MAX_DEPOSIT_MONTHS);
	const days = part(input.days, uiLabel('Days'), 7305);
	const start = startDate(input.start);
	const end = addDays(addMonths(start, months), days);
	if (compareDates(end, start) <= 0) throw new ToolError('Enter how long the deposit runs, at least one day.');
	if (compareDates(end, addMonths(start, MAX_DEPOSIT_MONTHS)) > 0) throw new ToolError('Use a period of up to 20 years.');

	const P = BigInt(principal);
	const paysOut = input.interest === 'payout';
	const every = paysOut ? input.payout : input.compounding;
	const step = every === 'none' ? 0 : MONTHS_IN[every];
	// Completed periods by the calendar, so 444 days still contains four quarters.
	let periods = 0;
	while (step && compareDates(addMonths(start, step * (periods + 1)), end) <= 0) periods++;
	const from = addMonths(start, step * periods);
	const extraDays = dayNumber(end) - dayNumber(from);
	const extra = dailyInterest(rate, from, end);
	const rows: DepositRow[] = [];

	if (paysOut) {
		// Three discounted monthly payouts, each reinvested for the rest of the quarter, equal one quarterly payout.
		const m = 120000n + rate;
		const base = 120000n;
		const payout = input.payout === 'month'
			? minor(P * rate * base * base, 40000n * (m * m + m * base + base * base))
			: minor(P * rate, 40000n);
		for (let i = 1; i <= periods; i++)
			rows.push({ date: toISODate(addMonths(start, step * i)), interest: payout, balance: principal });
		const last = extraDays ? minor(P * extra, DAYS) : 0;
		if (extraDays) rows.push({ date: toISODate(end), interest: last, balance: principal });
		const interest = checkedTotal(payout * periods + last);
		return {
			paid: principal, interest, maturity: principal + last, end: toISODate(end), rows, extraDays,
			effective: null, payout: periods ? payout : null
		};
	}

	const perYear = step ? BigInt(12 / step) : 1n;
	const base = 10000n * perYear;
	let growth = 1n;
	let scale = 1n;
	let balance = principal;
	const close = (date: YMD, value: number) => {
		rows.push({ date: toISODate(date), interest: value - balance, balance: value });
		balance = value;
	};
	for (let i = 1; i <= periods; i++) {
		growth *= base + rate;
		scale *= base;
		close(addMonths(start, step * i), minor(P * growth, scale));
	}
	if (extraDays) close(end, minor(P * growth * (DAYS + extra), scale * DAYS));
	return {
		paid: principal, interest: balance - principal, maturity: balance, end: toISODate(end), rows, extraDays,
		effective: step ? decimal({ n: 100n * ((base + rate) ** perYear - base ** perYear), d: base ** perYear }, 2, true) : null,
		payout: null
	};
}

export interface RecurringInput {
	amount: string;
	rate: string;
	months: string;
	start: string;
}

/** Fixed-point digits for the cube root in recurring deposits: far beyond any rounding of money. */
const PRECISION = 10n ** 40n;

/** The largest whole number whose cube is at most n. */
function cubeRoot(n: bigint): bigint {
	let x = 1n << BigInt(Math.ceil(n.toString(2).length / 3));
	for (;;) {
		const y = (2n * x + n / (x * x)) / 3n;
		if (y >= x) return x;
		x = y;
	}
}

export function recurringDeposit(code: string, input: RecurringInput): Deposit {
	const { decimals } = requireCurrency(code);
	const instalment = units(input.amount, decimals, uiLabel('Monthly instalment'));
	if (!instalment) throw new ToolError('Enter a monthly instalment above zero.');
	const rate = BigInt(basisPoints(input.rate, uiLabel('Yearly interest rate (%)'), 0, MAX_RATE));
	const months = whole(input.months, uiLabel('Number of monthly instalments'), 1, MAX_DEPOSIT_MONTHS);
	const start = startDate(input.start);
	// Growth over one month: three of them make a quarter at rate/4.
	const monthly = cubeRoot(((40000n + rate) * PRECISION ** 3n) / 40000n);
	const rows: DepositRow[] = [];
	let power = PRECISION;
	let sum = 0n;
	let paid = 0;
	let balance = 0;
	for (let i = 1; i <= months; i++) {
		power = (power * monthly) / PRECISION;
		sum += power;
		if (i % 3 && i !== months) continue;
		const added = instalment * i - paid;
		const value = minor(BigInt(instalment) * sum, PRECISION);
		rows.push({ date: toISODate(addMonths(start, i)), paid: added, interest: value - balance - added, balance: value });
		paid += added;
		balance = value;
	}
	return {
		paid, interest: balance - paid, maturity: balance, end: rows.at(-1)!.date, rows,
		extraDays: 0, effective: null, payout: null
	};
}
