/** Indian GST maths: add or remove GST, CGST/SGST vs IGST, and multi-line invoices (in paise, so totals add up). */

export type Supply = 'intra' | 'inter';

/** Current slabs since GST 2.0 (22 September 2025), plus the special 3% and 0.25% rates. */
export const GST_RATES = [5, 18, 40, 3, 0.25, 0];
/** Slabs merged away on 22 September 2025 — still needed for older invoices. */
export const OLD_GST_RATES = [12, 28];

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
