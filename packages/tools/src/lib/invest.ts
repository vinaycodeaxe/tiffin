/** Investment growth: monthly SIP, step-up SIP and lump sum (the conventions Indian fund calculators use). */

export interface YearPoint {
	year: number;
	/** Total put in by the end of this year. */
	invested: number;
	/** Estimated value at the end of this year. */
	value: number;
}

export interface Growth {
	invested: number;
	value: number;
	gains: number;
	yearly: YearPoint[];
}

export const MAX_YEARS = 60;

function check(amount: number, annualRate: number, years: number) {
	if (!(amount >= 0) || !Number.isFinite(amount)) throw new RangeError('Enter an amount of zero or more.');
	if (!Number.isFinite(annualRate) || annualRate < -50 || annualRate > 100) throw new RangeError('Expected return must be between -50% and 100%.');
	if (!Number.isInteger(years) || years < 1 || years > MAX_YEARS) throw new RangeError(`Period must be 1 to ${MAX_YEARS} whole years.`);
}

/**
 * Monthly SIP paid at the start of each month, compounded monthly at annualRate/12
 * (FV = P × ((1+i)^n − 1) / i × (1+i)). `stepUp` raises the instalment by that percent every year.
 */
export function sip(monthly: number, annualRate: number, years: number, stepUp = 0): Growth {
	check(monthly, annualRate, years);
	if (!Number.isFinite(stepUp) || stepUp < 0 || stepUp > 100) throw new RangeError('Step-up must be between 0% and 100% a year.');
	const i = annualRate / 12 / 100;
	let value = 0;
	let invested = 0;
	const yearly: YearPoint[] = [];
	for (let y = 0; y < years; y++) {
		const instalment = monthly * Math.pow(1 + stepUp / 100, y);
		for (let m = 0; m < 12; m++) {
			value = (value + instalment) * (1 + i);
			invested += instalment;
		}
		yearly.push({ year: y + 1, invested, value });
	}
	return { invested, value, gains: value - invested, yearly };
}

/** Closed-form future value of a level monthly SIP (used to cross-check `sip`). */
export function sipFutureValue(monthly: number, annualRate: number, months: number): number {
	const i = annualRate / 12 / 100;
	if (i === 0) return monthly * months;
	return monthly * ((Math.pow(1 + i, months) - 1) / i) * (1 + i);
}

/** One-time investment compounded yearly: FV = P × (1 + r)^t. */
export function lumpsum(amount: number, annualRate: number, years: number): Growth {
	check(amount, annualRate, years);
	const yearly: YearPoint[] = [];
	for (let y = 1; y <= years; y++) yearly.push({ year: y, invested: amount, value: amount * Math.pow(1 + annualRate / 100, y) });
	const value = yearly.at(-1)!.value;
	return { invested: amount, value, gains: value - amount, yearly };
}

/** What a future amount is worth in today's money at a steady inflation rate. */
export function presentValue(future: number, inflation: number, years: number): number {
	return future / Math.pow(1 + inflation / 100, years);
}

/** Compound annual growth rate between two values over `years`, in percent. */
export function cagr(start: number, end: number, years: number): number | null {
	if (!(start > 0) || !(end > 0) || !(years > 0)) return null;
	return (Math.pow(end / start, 1 / years) - 1) * 100;
}
