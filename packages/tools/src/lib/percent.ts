/** Everyday percentage maths. Every function returns null when the answer is undefined (e.g. ÷ 0). */

const finite = (n: number) => (Number.isFinite(n) ? n : null);

// Multiply before dividing by 100 so whole-number answers stay exact (20% of 150 is 30, not 30.000000000000004).

/** What is `p`% of `x`? */
export const percentOf = (p: number, x: number): number | null => finite((p * x) / 100);

/** `x` is what percent of `y`? (marks obtained out of total, share of a whole) */
export const whatPercent = (x: number, y: number): number | null => (y === 0 ? null : finite((x * 100) / y));

/** Percent change from `from` to `to` (positive = increase). */
export const percentChange = (from: number, to: number): number | null => (from === 0 ? null : finite(((to - from) * 100) / Math.abs(from)));

/** `x` increased by `p`% (use a negative `p` to decrease). */
export const changeBy = (x: number, p: number): number | null => finite((x * (100 + p)) / 100);

/** `x` is `p`% of what number? */
export const wholeFromPart = (x: number, p: number): number | null => (p === 0 ? null : finite((x * 100) / p));

/** The value before a `p`% increase (or decrease, with negative `p`) that resulted in `x`, e.g. price before tax. */
export const beforeChange = (x: number, p: number): number | null => (p === -100 ? null : finite((x * 100) / (100 + p)));

/** Tidy display: up to `digits` decimals, no trailing zeros, no "-0", Indian digit grouping. */
export function tidy(n: number | null, digits = 4): string {
	if (n === null || !Number.isFinite(n)) return '—';
	const r = Number(n.toFixed(digits));
	return (r === 0 ? 0 : r).toLocaleString('en-IN', { maximumFractionDigits: digits });
}
