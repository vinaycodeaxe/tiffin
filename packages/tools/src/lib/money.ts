/** Number and money formatting shared by the calculators (Indian lakh/crore grouping by default). */
import { safeCell } from './formula-guard';

export interface Currency {
	code: string;
	label: string;
	/** Locale whose digit grouping and symbol placement to use. */
	locale: string;
}

export const CURRENCIES: Currency[] = [
	{ code: 'INR', label: '₹ Indian rupee', locale: 'en-IN' },
	{ code: 'USD', label: '$ US dollar', locale: 'en-US' },
	{ code: 'EUR', label: '€ Euro', locale: 'en-IE' },
	{ code: 'GBP', label: '£ British pound', locale: 'en-GB' },
	{ code: 'AED', label: 'د.إ UAE dirham', locale: 'en-AE' },
	{ code: 'SGD', label: 'S$ Singapore dollar', locale: 'en-SG' },
	{ code: 'AUD', label: 'A$ Australian dollar', locale: 'en-AU' },
	{ code: 'CAD', label: 'C$ Canadian dollar', locale: 'en-CA' },
	{ code: 'NPR', label: 'रू Nepalese rupee', locale: 'en-IN' },
	{ code: 'BDT', label: '৳ Bangladeshi taka', locale: 'en-IN' },
	{ code: 'LKR', label: 'Rs Sri Lankan rupee', locale: 'en-IN' }
];

export const currency = (code: string): Currency => CURRENCIES.find((c) => c.code === code) ?? CURRENCIES[0]!;

const cache = new Map<string, Intl.NumberFormat>();
/** Making a formatter takes a phone about a millisecond, and a page of figures needs the same one again and again. */
export function numberFormat(locale: string, opts: Intl.NumberFormatOptions): Intl.NumberFormat {
	const key = locale + JSON.stringify(opts);
	let f = cache.get(key);
	if (!f) {
		f = new Intl.NumberFormat(locale, opts);
		cache.set(key, f);
	}
	return f;
}

/** ₹5,00,000 · ₹10,624.57 · $1,250 — up to `decimals` fraction digits (fixed when `fixed`). */
export function formatMoney(value: number, code = 'INR', decimals = 2, fixed = false): string {
	if (!Number.isFinite(value)) return '—';
	const c = currency(code);
	return numberFormat(c.locale, {
		style: 'currency',
		currency: c.code,
		currencyDisplay: 'narrowSymbol',
		minimumFractionDigits: fixed ? decimals : 0,
		maximumFractionDigits: decimals
	}).format(value === 0 ? 0 : value);
}

/** 12,34,567.89 in the Indian system (`en-IN`) or another locale's grouping. */
export function formatNumber(value: number, locale = 'en-IN', maxDecimals = 2): string {
	if (!Number.isFinite(value)) return '—';
	return numberFormat(locale, { maximumFractionDigits: maxDecimals }).format(value === 0 ? 0 : value);
}

/** Round half away from zero at `digits` decimals, without binary floating-point surprises (1.005 → 1.01). */
export function roundTo(value: number, digits = 2): number {
	if (!Number.isFinite(value)) return value;
	const sign = value < 0 ? -1 : 1;
	const [m, e] = Math.abs(value).toExponential().split('e') as [string, string];
	const shifted = Math.round(Number(`${m}e${Number(e) + digits}`));
	const [m2, e2] = shifted.toExponential().split('e') as [string, string];
	return sign * Number(`${m2}e${Number(e2) - digits}`) || 0;
}

/** "12.35 lakh", "1.2 crore", "45,000" — the way amounts are spoken in India. */
export function compactIndian(value: number, digits = 2, tr: (unit: string) => string = (s) => s): string {
	const abs = Math.abs(value);
	const sign = value < 0 ? '-' : '';
	const fmt = (v: number) => formatNumber(roundTo(v, digits), 'en-IN', digits);
	if (abs >= 1e7) return `${sign}${fmt(abs / 1e7)} ${tr('crore')}`;
	if (abs >= 1e5) return `${sign}${fmt(abs / 1e5)} ${tr('lakh')}`;
	return `${sign}${formatNumber(roundTo(abs, digits), 'en-IN', digits)}`;
}

const SUFFIX: [RegExp, number][] = [
	[/^(?:k|thousands?)$/, 1e3],
	[/^(?:l|lacs?|lakhs?|lakh)$/, 1e5],
	[/^(?:cr|crores?)$/, 1e7],
	[/^(?:m|mn|millions?)$/, 1e6],
	[/^(?:b|bn|billions?)$/, 1e9],
	[/^(?:arab|arabs)$/, 1e9]
];

/**
 * Read a typed amount: "5,00,000", "₹ 1,250.50", "Rs. 900", "50 lakh", "1.2 cr", "10k", "2.5 million".
 * Returns null for anything that isn't a number.
 */
export function parseAmount(input: string): number | null {
	let s = input
		.trim()
		.toLowerCase()
		.replace(/^(?:rs\.?|inr|usd|eur|gbp)\s*/, '')
		.replace(/[₹$€£\s,_]/g, '');
	if (!s) return null;
	let mult = 1;
	const m = /^([-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?)([a-z]*)$/.exec(s);
	if (!m) return null;
	s = m[1]!;
	const suffix = m[2]!;
	if (suffix) {
		const hit = SUFFIX.find(([re]) => re.test(suffix));
		if (!hit) return null;
		mult = hit[1];
	}
	const n = Number(s) * mult;
	return Number.isFinite(n) ? n : null;
}

/** Plain decimal for CSV cells: no grouping, fixed decimals, no "-0". */
export function csvNumber(value: number, decimals = 2): string {
	const r = roundTo(value, decimals);
	return (r === 0 ? 0 : r).toFixed(decimals);
}

/** Quote a CSV field when needed (RFC 4180) and neutralise spreadsheet formulas. */
export function csvField(value: string): string {
	const v = safeCell(value);
	return /[",\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}
