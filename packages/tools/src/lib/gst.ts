/** Indian GST: the rate slabs (shared catalogue), and the maths to add or remove GST, split CGST/SGST vs IGST, and total multi-line invoices (in paise, so totals add up). */

export type Supply = 'intra' | 'inter';

export interface GstRate {
	rate: number;
	label: string;
	note: string;
}

/** GST 2.0: slabs rationalised to 5%, 18% and 40% from this date. */
export const GST_2_DATE = '2025-09-22';

/** Rates in force since GST 2.0, including the special and nil rates. */
export const GST_RATES: GstRate[] = [
	{ rate: 0, label: '0%', note: 'Nil-rated and exempt supplies' },
	{ rate: 0.25, label: '0.25%', note: 'Rough diamonds and precious stones' },
	{ rate: 3, label: '3%', note: 'Gold, silver and jewellery' },
	{ rate: 5, label: '5%', note: 'Merit rate — essentials, most former 12% items' },
	{ rate: 18, label: '18%', note: 'Standard rate' },
	{ rate: 40, label: '40%', note: 'Luxury and sin goods' }
];

/** Slabs merged away on 22 September 2025 — still needed for older invoices. */
export const OLD_GST_RATES: GstRate[] = [
	{ rate: 12, label: '12%', note: 'Before 22 September 2025' },
	{ rate: 28, label: '28%', note: 'Before 22 September 2025' }
];

export const DEFAULT_GST_RATE = 18;

/** Is this ISO date (YYYY-MM-DD) before GST 2.0? */
export const beforeGst2 = (isoDate: string): boolean => isoDate < GST_2_DATE;

/** The slabs that applied on a date: 12% and 28% (no 40%) before GST 2.0. */
export function gstRatesFor(isoDate: string): GstRate[] {
	if (!beforeGst2(isoDate)) return GST_RATES;
	return [...GST_RATES.filter((r) => r.rate !== 40), ...OLD_GST_RATES].sort((a, b) => a.rate - b.rate);
}

/** A known slab that didn't apply on that date (e.g. 12% after 22 September 2025). Custom rates are never "outdated". */
export function isOutdatedRate(rate: number, isoDate: string): boolean {
	const known = [...GST_RATES, ...OLD_GST_RATES].some((r) => r.rate === rate);
	return known && !gstRatesFor(isoDate).some((r) => r.rate === rate);
}

const toPaise = (rupees: number) => Math.round(rupees * 100 + (rupees >= 0 ? 1e-7 : -1e-7));
/** Rate as an integer number of 1/10 000ths of a percent (18% → 180 000), so 0.25% stays exact. */
const rateUnits = (rate: number) => Math.round(rate * 10_000);
const SCALE = 1_000_000; // 100% in rate units

export interface GstSplit {
	cgst: number;
	sgst: number;
	igst: number;
}

export interface GstAmount extends GstSplit {
	/** Taxable value (before GST). */
	base: number;
	tax: number;
	/** Base + GST. */
	total: number;
}

function splitPaise(taxPaise: number, supply: Supply): { cgst: number; sgst: number; igst: number } {
	if (supply === 'inter') return { cgst: 0, sgst: 0, igst: taxPaise };
	const cgst = Math.round(taxPaise / 2);
	return { cgst, sgst: taxPaise - cgst, igst: 0 };
}

function linePaise(amountPaise: number, rate: number, inclusive: boolean): { base: number; tax: number } {
	const u = rateUnits(rate);
	if (inclusive) {
		const base = Math.round((amountPaise * SCALE) / (SCALE + u));
		return { base, tax: amountPaise - base };
	}
	return { base: amountPaise, tax: Math.round((amountPaise * u) / SCALE) };
}

/**
 * GST on one amount. `add`: the amount excludes GST. `remove`: the amount already includes GST
 * (find the taxable value inside it). Results are in rupees, rounded to the paisa.
 */
export function gst(amount: number, rate: number, mode: 'add' | 'remove', supply: Supply = 'intra'): GstAmount {
	if (!Number.isFinite(amount) || !Number.isFinite(rate) || rate < 0) throw new RangeError('Enter an amount and a GST rate.');
	const { base, tax } = linePaise(toPaise(amount), rate, mode === 'remove');
	const s = splitPaise(tax, supply);
	return { base: base / 100, tax: tax / 100, total: (base + tax) / 100, cgst: s.cgst / 100, sgst: s.sgst / 100, igst: s.igst / 100 };
}

export interface InvoiceLine {
	description: string;
	qty: number;
	/** Unit price (excluding or including GST, see `inclusive`). */
	price: number;
	rate: number;
	inclusive: boolean;
}

export interface InvoiceLineResult extends GstAmount {
	line: InvoiceLine;
}

export interface RateSummary extends GstAmount {
	rate: number;
}

export interface Invoice {
	lines: InvoiceLineResult[];
	byRate: RateSummary[];
	totals: GstAmount;
	/** Rounding to the nearest rupee (when requested). */
	roundOff: number;
	payable: number;
}

/** Totals for an invoice with several lines and rates, grouped by rate like a GST tax summary. */
export function invoice(lines: InvoiceLine[], supply: Supply, roundToRupee = false): Invoice {
	const results: InvoiceLineResult[] = [];
	const rates = new Map<number, { base: number; tax: number; cgst: number; sgst: number; igst: number }>();
	const sum = { base: 0, tax: 0, cgst: 0, sgst: 0, igst: 0 };
	for (const line of lines) {
		if (!Number.isFinite(line.qty) || !Number.isFinite(line.price) || !Number.isFinite(line.rate) || line.rate < 0) continue;
		const { base, tax } = linePaise(toPaise(line.qty * line.price), line.rate, line.inclusive);
		const s = splitPaise(tax, supply);
		results.push({ line, base: base / 100, tax: tax / 100, total: (base + tax) / 100, cgst: s.cgst / 100, sgst: s.sgst / 100, igst: s.igst / 100 });
		const r = rates.get(line.rate) ?? { base: 0, tax: 0, cgst: 0, sgst: 0, igst: 0 };
		r.base += base;
		r.tax += tax;
		r.cgst += s.cgst;
		r.sgst += s.sgst;
		r.igst += s.igst;
		rates.set(line.rate, r);
		sum.base += base;
		sum.tax += tax;
		sum.cgst += s.cgst;
		sum.sgst += s.sgst;
		sum.igst += s.igst;
	}
	const totalPaise = sum.base + sum.tax;
	const payablePaise = roundToRupee ? Math.round(totalPaise / 100) * 100 : totalPaise;
	const rupees = (o: { base: number; tax: number; cgst: number; sgst: number; igst: number }): GstAmount => ({
		base: o.base / 100,
		tax: o.tax / 100,
		total: (o.base + o.tax) / 100,
		cgst: o.cgst / 100,
		sgst: o.sgst / 100,
		igst: o.igst / 100
	});
	return {
		lines: results,
		byRate: [...rates.entries()].sort((a, b) => a[0] - b[0]).map(([rate, o]) => ({ rate, ...rupees(o) })),
		totals: rupees(sum),
		roundOff: (payablePaise - totalPaise) / 100,
		payable: payablePaise / 100
	};
}
