/** Reducing-balance loans: EMI, amortisation schedules and prepayments. */
import { csvField, csvNumber } from './money';

export interface Prepayment {
	/** Paid together with this instalment (1 = the first EMI). */
	month: number;
	amount: number;
}

export interface LoanInput {
	principal: number;
	/** Annual interest rate in percent (8.5 = 8.5% a year, charged monthly). */
	annualRate: number;
	months: number;
	/** Paid on top of every EMI. */
	extraMonthly?: number;
	prepayments?: Prepayment[];
	/** What a prepayment lowers: the number of EMIs (banks' default) or the EMI amount. */
	reduce?: 'tenure' | 'emi';
}

export interface ScheduleRow {
	month: number;
	opening: number;
	/** Regular instalment (EMI) paid this month; the last one can be smaller. */
	emi: number;
	interest: number;
	principal: number;
	/** Extra amount paid this month (monthly extra + one-off prepayments). */
	prepayment: number;
	closing: number;
}

export interface LoanResult {
	/** The EMI at the start of the loan. */
	emi: number;
	rows: ScheduleRow[];
	totalInterest: number;
	/** Everything paid: principal + interest. */
	totalPaid: number;
	/** Number of instalments actually paid. */
	months: number;
	/** The same loan without prepayments, for comparison. */
	baseInterest: number;
	baseMonths: number;
	interestSaved: number;
	monthsSaved: number;
}

export const MAX_MONTHS = 600;
const EPS = 0.005;

/** EMI = P·r·(1+r)^n / ((1+r)^n − 1), with r the monthly rate; a 0% loan is simply P / n. */
export function emi(principal: number, annualRate: number, months: number): number {
	if (!(principal > 0) || !(months > 0)) return 0;
	const r = annualRate / 12 / 100;
	if (r === 0) return principal / months;
	const f = Math.pow(1 + r, months);
	return (principal * r * f) / (f - 1);
}

function validate(input: LoanInput): void {
	if (!(input.principal > 0)) throw new RangeError('Enter a loan amount above zero.');
	if (!(input.annualRate >= 0) || input.annualRate > 100) throw new RangeError('Interest rate must be between 0% and 100%.');
	if (!Number.isInteger(input.months) || input.months < 1 || input.months > MAX_MONTHS)
		throw new RangeError(`Tenure must be between 1 and ${MAX_MONTHS} months.`);
}

function schedule(input: LoanInput, withPrepayments: boolean): { rows: ScheduleRow[]; first: number } {
	const r = input.annualRate / 12 / 100;
	const n = input.months;
	let instalment = emi(input.principal, input.annualRate, n);
	const first = instalment;
	const extra = withPrepayments ? Math.max(0, input.extraMonthly ?? 0) : 0;
	const lumps = new Map<number, number>();
	if (withPrepayments)
		for (const p of input.prepayments ?? [])
			if (p.amount > 0 && p.month >= 1) lumps.set(Math.floor(p.month), (lumps.get(Math.floor(p.month)) ?? 0) + p.amount);

	const rows: ScheduleRow[] = [];
	let balance = input.principal;
	for (let month = 1; balance > EPS && month <= MAX_MONTHS; month++) {
		const opening = balance;
		const interest = opening * r;
		let principal = Math.min(instalment - interest, opening);
		// The last EMI (or one that leaves less than half a paisa) clears the remainder.
		if (month >= n || opening - principal < EPS) principal = opening;
		if (principal < 0) principal = 0;
		const paid = principal + interest;
		balance = opening - principal;
		let prepayment = Math.min(balance, extra + (lumps.get(month) ?? 0));
		if (prepayment > 0 && balance - prepayment < EPS) prepayment = balance;
		balance -= prepayment;
		rows.push({ month, opening, emi: paid, interest, principal, prepayment, closing: balance });
		if (prepayment > 0 && input.reduce === 'emi' && balance > 0) {
			const left = n - month;
			instalment = left > 0 ? emi(balance, input.annualRate, left) : balance * (1 + r);
		}
	}
	return { rows, first };
}

export function amortize(input: LoanInput): LoanResult {
	validate(input);
	const base = schedule(input, false);
	const actual = schedule(input, true);
	const sum = (rows: ScheduleRow[]) => rows.reduce((n, row) => n + row.interest, 0);
	const totalInterest = sum(actual.rows);
	const baseInterest = sum(base.rows);
	return {
		emi: actual.first,
		rows: actual.rows,
		totalInterest,
		totalPaid: input.principal + totalInterest,
		months: actual.rows.length,
		baseInterest,
		baseMonths: base.rows.length,
		interestSaved: Math.max(0, baseInterest - totalInterest),
		monthsSaved: Math.max(0, base.rows.length - actual.rows.length)
	};
}

export interface YearRow {
	/** Calendar year (when a start month is given) or loan year 1, 2, … */
	year: number;
	emi: number;
	interest: number;
	principal: number;
	prepayment: number;
	closing: number;
	/** Share of the loan repaid by the end of this year, 0–1. */
	paidShare: number;
}

/**
 * Group monthly rows by calendar year (first EMI in `startMonth` of `startYear`, months 1–12)
 * or, without a start date, by loan year.
 */
export function byYear(rows: ScheduleRow[], principal: number, start?: { year: number; month: number }): YearRow[] {
	const out: YearRow[] = [];
	for (const row of rows) {
		const year = start ? start.year + Math.floor((start.month - 1 + row.month - 1) / 12) : Math.ceil(row.month / 12);
		let y = out.at(-1);
		if (!y || y.year !== year) {
			y = { year, emi: 0, interest: 0, principal: 0, prepayment: 0, closing: 0, paidShare: 0 };
			out.push(y);
		}
		y.emi += row.emi;
		y.interest += row.interest;
		y.principal += row.principal;
		y.prepayment += row.prepayment;
		y.closing = row.closing;
		y.paidShare = principal > 0 ? 1 - row.closing / principal : 1;
	}
	return out;
}

/** Calendar month (1–12) and year of instalment `n` when the first EMI falls in `start`. */
export function instalmentDate(n: number, start: { year: number; month: number }): { year: number; month: number } {
	const index = start.year * 12 + (start.month - 1) + (n - 1);
	return { year: Math.floor(index / 12), month: (index % 12) + 1 };
}

/** The schedule as CSV, one line per instalment; each is dated (YYYY-MM) when the first EMI's month is known. */
export function scheduleCsv(rows: ScheduleRow[], start?: { year: number; month: number }): string {
	const head = ['EMI no.', 'Month', 'Opening balance', 'EMI', 'Principal', 'Interest', 'Prepayment', 'Closing balance'];
	const lines = rows.map((row) => {
		const date = start && instalmentDate(row.month, start);
		return [
			String(row.month),
			date ? `${date.year}-${String(date.month).padStart(2, '0')}` : '',
			...[row.opening, row.emi, row.principal, row.interest, row.prepayment, row.closing].map((v) => csvNumber(v))
		]
			.map(csvField)
			.join(',');
	});
	return [head.join(','), ...lines].join('\n') + '\n';
}
