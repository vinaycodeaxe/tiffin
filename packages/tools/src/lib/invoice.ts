/** Invoice / quotation / receipt model: GST maths, amount in words and validation (framework-free). */
import { english, uiLabel, type Translator } from '@tiffin/core';
import { DEFAULT_GST_RATE, gstRatesFor, isOutdatedRate, OLD_GST_RATES } from './gst';

export type DocKind = 'invoice' | 'proforma' | 'quotation' | 'receipt';

export interface Party {
	name: string;
	address: string;
	gstin: string;
	/** GST state code, e.g. "27" (Maharashtra). Empty when not in India. */
	state: string;
	email: string;
	phone: string;
}

export interface LineItem {
	description: string;
	hsn: string;
	qty: number;
	unit: string;
	rate: number;
	/** Percent off this line. */
	discount: number;
	/** Tax rate in percent (GST is split into CGST + SGST or IGST). */
	tax: number;
}

export interface InvoiceDoc {
	schema: 'tiffin-invoice/1';
	kind: DocKind;
	number: string;
	date: string;
	dueDate: string;
	currency: string;
	/** Indian GST mode (CGST/SGST/IGST, GSTIN, HSN/SAC, place of supply). */
	gst: boolean;
	/** Label for generic tax when GST is off, e.g. "VAT". */
	taxLabel: string;
	words: 'indian' | 'international';
	seller: Party;
	buyer: Party;
	shipTo: string;
	placeOfSupply: string;
	reverseCharge: boolean;
	items: LineItem[];
	/** Shipping / other charges added after tax. */
	charges: number;
	chargesLabel: string;
	roundOff: boolean;
	amountPaid: number;
	paymentMethod: string;
	paymentRef: string;
	notes: string;
	terms: string;
	bank: { name: string; account: string; ifsc: string; bank: string; branch: string; swift: string };
	upi: string;
	showUpiQr: boolean;
	accent: string;
	/** data: URLs (PNG/JPEG). */
	logo: string;
	signature: string;
	signatory: string;
}

// ── Currencies ─────────────────────────────────────────────────────

export interface Currency {
	code: string;
	/** Prefix printed before amounts. */
	symbol: string;
	locale: string;
	major: [string, string];
	minor: [string, string] | null;
	decimals: number;
}

export const CURRENCIES: Currency[] = [
	{ code: 'INR', symbol: '₹', locale: 'en-IN', major: ['Rupee', 'Rupees'], minor: ['Paisa', 'Paise'], decimals: 2 },
	{ code: 'USD', symbol: '$', locale: 'en-US', major: ['US Dollar', 'US Dollars'], minor: ['Cent', 'Cents'], decimals: 2 },
	{ code: 'EUR', symbol: '€', locale: 'en-IE', major: ['Euro', 'Euros'], minor: ['Cent', 'Cents'], decimals: 2 },
	{ code: 'GBP', symbol: '£', locale: 'en-GB', major: ['Pound', 'Pounds'], minor: ['Penny', 'Pence'], decimals: 2 },
	{ code: 'AED', symbol: 'AED ', locale: 'en-US', major: ['Dirham', 'Dirhams'], minor: ['Fils', 'Fils'], decimals: 2 },
	{ code: 'SAR', symbol: 'SAR ', locale: 'en-US', major: ['Riyal', 'Riyals'], minor: ['Halala', 'Halalas'], decimals: 2 },
	{ code: 'SGD', symbol: 'S$', locale: 'en-SG', major: ['Singapore Dollar', 'Singapore Dollars'], minor: ['Cent', 'Cents'], decimals: 2 },
	{ code: 'AUD', symbol: 'A$', locale: 'en-AU', major: ['Australian Dollar', 'Australian Dollars'], minor: ['Cent', 'Cents'], decimals: 2 },
	{ code: 'CAD', symbol: 'C$', locale: 'en-CA', major: ['Canadian Dollar', 'Canadian Dollars'], minor: ['Cent', 'Cents'], decimals: 2 },
	{ code: 'NPR', symbol: 'NPR ', locale: 'en-IN', major: ['Nepalese Rupee', 'Nepalese Rupees'], minor: ['Paisa', 'Paisa'], decimals: 2 },
	{ code: 'LKR', symbol: 'LKR ', locale: 'en-US', major: ['Sri Lankan Rupee', 'Sri Lankan Rupees'], minor: ['Cent', 'Cents'], decimals: 2 },
	{ code: 'BDT', symbol: 'BDT ', locale: 'en-IN', major: ['Taka', 'Taka'], minor: ['Poisha', 'Poisha'], decimals: 2 },
	{ code: 'JPY', symbol: '¥', locale: 'en-US', major: ['Yen', 'Yen'], minor: null, decimals: 0 },
	{ code: 'CHF', symbol: 'CHF ', locale: 'en-US', major: ['Swiss Franc', 'Swiss Francs'], minor: ['Centime', 'Centimes'], decimals: 2 },
	{ code: 'MYR', symbol: 'RM', locale: 'en-MY', major: ['Ringgit', 'Ringgit'], minor: ['Sen', 'Sen'], decimals: 2 },
	{ code: 'ZAR', symbol: 'R', locale: 'en-ZA', major: ['Rand', 'Rand'], minor: ['Cent', 'Cents'], decimals: 2 }
];

export function currency(code: string): Currency {
	return CURRENCIES.find((c) => c.code === code) ?? CURRENCIES[0]!;
}

/** 1234567.5 → "12,34,567.50" (INR) or "1,234,567.50". */
export function formatAmount(minor: number, cur: Currency, grouping: 'indian' | 'international' = cur.code === 'INR' ? 'indian' : 'international'): string {
	const value = minor / 10 ** cur.decimals;
	const locale = grouping === 'indian' ? 'en-IN' : 'en-US';
	return new Intl.NumberFormat(locale, { minimumFractionDigits: cur.decimals, maximumFractionDigits: cur.decimals }).format(value);
}

export const money = (minor: number, cur: Currency, grouping?: 'indian' | 'international') => {
	const sign = minor < 0 ? '-' : '';
	return `${sign}${cur.symbol}${formatAmount(Math.abs(minor), cur, grouping)}`;
};

// ── Numbers in words ───────────────────────────────────────────────

const ONES = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];

function below100(n: number): string {
	if (n < 20) return ONES[n]!;
	return TENS[Math.floor(n / 10)]! + (n % 10 ? `-${ONES[n % 10]}` : '');
}

function below1000(n: number): string {
	const h = Math.floor(n / 100);
	const r = n % 100;
	return [h ? `${ONES[h]} Hundred` : '', r ? below100(r) : ''].filter(Boolean).join(' ');
}

/** Indian numbering: 12,34,567 → "Twelve Lakh Thirty-Four Thousand Five Hundred Sixty-Seven". */
export function indianWords(n: number): string {
	n = Math.floor(Math.abs(n));
	if (n === 0) return 'Zero';
	const crore = Math.floor(n / 1e7);
	const lakh = Math.floor((n % 1e7) / 1e5);
	const thousand = Math.floor((n % 1e5) / 1e3);
	const rest = n % 1e3;
	return [crore ? `${indianWords(crore)} Crore` : '', lakh ? `${below100(lakh)} Lakh` : '', thousand ? `${below100(thousand)} Thousand` : '', rest ? below1000(rest) : '']
		.filter(Boolean)
		.join(' ');
}

const SCALES = ['', 'Thousand', 'Million', 'Billion', 'Trillion', 'Quadrillion'];

/** International numbering: 1,234,567 → "One Million Two Hundred Thirty-Four Thousand Five Hundred Sixty-Seven". */
export function internationalWords(n: number): string {
	n = Math.floor(Math.abs(n));
	if (n === 0) return 'Zero';
	const parts: string[] = [];
	for (let i = 0; n > 0 && i < SCALES.length; i++) {
		const chunk = n % 1000;
		if (chunk) parts.unshift(`${below1000(chunk)}${SCALES[i] ? ` ${SCALES[i]}` : ''}`);
		n = Math.floor(n / 1000);
	}
	return parts.join(' ');
}

/** "Rupees Twelve Thousand and Fifty Paise Only" / "One Hundred US Dollars and Five Cents Only". */
export function amountInWords(minor: number, cur: Currency, system: 'indian' | 'international'): string {
	const abs = Math.abs(Math.round(minor));
	const scale = 10 ** cur.decimals;
	const major = Math.floor(abs / scale);
	const cents = abs % scale;
	const say = system === 'indian' ? indianWords : internationalWords;
	const minorPart = cur.minor && cents ? ` and ${say(cents)} ${cents === 1 ? cur.minor[0] : cur.minor[1]}` : '';
	const sign = minor < 0 ? 'Minus ' : '';
	if (cur.code === 'INR') return `${sign}Rupees ${say(major)}${minorPart} Only`;
	return `${sign}${say(major)} ${major === 1 ? cur.major[0] : cur.major[1]}${minorPart} Only`;
}

// ── GST ────────────────────────────────────────────────────────────

export const STATES: { code: string; name: string; ut?: boolean }[] = [
	{ code: '01', name: 'Jammu and Kashmir' },
	{ code: '02', name: 'Himachal Pradesh' },
	{ code: '03', name: 'Punjab' },
	{ code: '04', name: 'Chandigarh', ut: true },
	{ code: '05', name: 'Uttarakhand' },
	{ code: '06', name: 'Haryana' },
	{ code: '07', name: 'Delhi' },
	{ code: '08', name: 'Rajasthan' },
	{ code: '09', name: 'Uttar Pradesh' },
	{ code: '10', name: 'Bihar' },
	{ code: '11', name: 'Sikkim' },
	{ code: '12', name: 'Arunachal Pradesh' },
	{ code: '13', name: 'Nagaland' },
	{ code: '14', name: 'Manipur' },
	{ code: '15', name: 'Mizoram' },
	{ code: '16', name: 'Tripura' },
	{ code: '17', name: 'Meghalaya' },
	{ code: '18', name: 'Assam' },
	{ code: '19', name: 'West Bengal' },
	{ code: '20', name: 'Jharkhand' },
	{ code: '21', name: 'Odisha' },
	{ code: '22', name: 'Chhattisgarh' },
	{ code: '23', name: 'Madhya Pradesh' },
	{ code: '24', name: 'Gujarat' },
	{ code: '26', name: 'Dadra and Nagar Haveli and Daman and Diu', ut: true },
	{ code: '27', name: 'Maharashtra' },
	{ code: '29', name: 'Karnataka' },
	{ code: '30', name: 'Goa' },
	{ code: '31', name: 'Lakshadweep', ut: true },
	{ code: '32', name: 'Kerala' },
	{ code: '33', name: 'Tamil Nadu' },
	{ code: '34', name: 'Puducherry' },
	{ code: '35', name: 'Andaman and Nicobar Islands', ut: true },
	{ code: '36', name: 'Telangana' },
	{ code: '37', name: 'Andhra Pradesh' },
	{ code: '38', name: 'Ladakh', ut: true },
	{ code: '97', name: uiLabel('Other Territory'), ut: true },
	{ code: '96', name: uiLabel('Outside India (export)') }
];

export const stateName = (code: string) => STATES.find((s) => s.code === code)?.name ?? '';

const GSTIN_CHARS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';

/** The 15th (check) character of a GSTIN from its first 14. */
export function gstinCheckChar(first14: string): string {
	let sum = 0;
	for (let i = 0; i < 14; i++) {
		const v = GSTIN_CHARS.indexOf(first14[i]!) * (i % 2 ? 2 : 1);
		sum += Math.floor(v / 36) + (v % 36);
	}
	return GSTIN_CHARS[(36 - (sum % 36)) % 36]!;
}

export function validateGstin(input: string, tr: Translator = english): { ok: boolean; state?: string; message?: string } {
	const g = input.trim().toUpperCase();
	if (!g) return { ok: true };
	if (g.length !== 15) return { ok: false, message: tr('A GSTIN has 15 characters (this has {count}).', { count: g.length }) };
	if (!/^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(g)) return { ok: false, message: 'That doesn’t look like a GSTIN (e.g. 27AAPFU0939F1ZV).' };
	const state = g.slice(0, 2);
	if (!STATES.some((s) => s.code === state) && state !== '25' && state !== '28') return { ok: false, message: tr('Unknown state code {state}.', { state }) };
	if (gstinCheckChar(g) !== g[14]) return { ok: false, message: 'The last character (checksum) doesn’t match — check for a typo.' };
	return { ok: true, state };
}

export { DEFAULT_GST_RATE, GST_2_DATE, GST_RATES, gstRatesFor, isOutdatedRate, OLD_GST_RATES } from './gst';

/** "0, 0.25, 3, 5, 18 and 40%". */
const listRates = (rates: number[], tr: Translator) => tr('{items} and {last}', { items: rates.slice(0, -1).join(', '), last: `${rates.at(-1)}%` });

/**
 * A note for an item's GST rate on the invoice date (empty = today): a slab that didn't apply then,
 * or a rate that isn't a slab at all (likely a typo). Null when the rate is fine.
 */
export function gstRateNote(rate: number, date: string, now = new Date(), tr: Translator = english): string | null {
	const on = date || iso(now);
	if (isOutdatedRate(rate, on)) {
		return tr(
			OLD_GST_RATES.some((r) => r.rate === rate)
				? '{rate}% was replaced on 22 Sep 2025 — current slabs are 5%, 18% and 40% (3% for gold and jewellery).'
				: '{rate}% only applies to invoices dated from 22 Sep 2025.',
			{ rate }
		);
	}
	const slabs = gstRatesFor(on).map((r) => r.rate);
	return slabs.includes(rate) ? null : tr('{rate}% isn’t a GST slab — check the rate. Slabs on this date: {rates}.', {
		rate,
		rates: listRates(slabs, tr)
	});
}

// ── Totals ─────────────────────────────────────────────────────────

export interface TaxRow {
	label: string;
	rate: number;
	amount: number;
}

export interface LineTotals {
	amount: number;
	discount: number;
	taxable: number;
	tax: number;
	total: number;
}

export interface Totals {
	/** All money values are integers in minor units (paise, cents). */
	lines: LineTotals[];
	subtotal: number;
	discount: number;
	taxable: number;
	taxes: TaxRow[];
	tax: number;
	charges: number;
	roundOff: number;
	total: number;
	paid: number;
	balance: number;
	split: 'intra' | 'inter' | 'none';
	/** Rate-wise GST summary. */
	summary: { rate: number; taxable: number; cgst: number; sgst: number; igst: number }[];
}

const roundHalfUp = (v: number) => Math.sign(v) * Math.round(Math.abs(v) + 1e-9);

/** How GST applies: same state → CGST + SGST/UTGST; different state or export → IGST. */
export function gstSplit(doc: Pick<InvoiceDoc, 'gst' | 'seller' | 'buyer' | 'placeOfSupply'>): 'intra' | 'inter' | 'none' {
	if (!doc.gst) return 'none';
	const from = doc.seller.state;
	const to = doc.placeOfSupply || doc.buyer.state;
	// Unknown states: assume a local sale until the user says otherwise.
	if (!from || !to) return 'intra';
	return from === to ? 'intra' : 'inter';
}

export function computeTotals(doc: InvoiceDoc): Totals {
	const cur = currency(doc.currency);
	const scale = 10 ** cur.decimals;
	const split = gstSplit(doc);
	const ut = STATES.find((s) => s.code === doc.seller.state)?.ut;
	const lines: LineTotals[] = [];
	const byRate = new Map<number, { rate: number; taxable: number; cgst: number; sgst: number; igst: number }>();
	for (const it of doc.items) {
		const qty = Number.isFinite(it.qty) ? it.qty : 0;
		const rate = Number.isFinite(it.rate) ? it.rate : 0;
		const amount = roundHalfUp(qty * rate * scale);
		const discount = roundHalfUp((amount * Math.min(100, Math.max(0, it.discount || 0))) / 100);
		const taxable = amount - discount;
		const pct = Math.max(0, it.tax || 0);
		let cgst = 0;
		let sgst = 0;
		let igst = 0;
		if (split === 'intra') {
			cgst = roundHalfUp((taxable * pct) / 200);
			sgst = cgst;
		} else igst = roundHalfUp((taxable * pct) / 100);
		const tax = cgst + sgst + igst;
		lines.push({ amount, discount, taxable, tax, total: taxable + tax });
		const row = byRate.get(pct) ?? { rate: pct, taxable: 0, cgst: 0, sgst: 0, igst: 0 };
		row.taxable += taxable;
		row.cgst += cgst;
		row.sgst += sgst;
		row.igst += igst;
		byRate.set(pct, row);
	}
	const summary = [...byRate.values()].sort((a, b) => a.rate - b.rate);
	const taxes: TaxRow[] = [];
	for (const r of summary) {
		if (!r.rate) continue;
		if (split === 'intra') {
			taxes.push({ label: `CGST @ ${r.rate / 2}%`, rate: r.rate / 2, amount: r.cgst });
			taxes.push({ label: `${ut ? 'UTGST' : 'SGST'} @ ${r.rate / 2}%`, rate: r.rate / 2, amount: r.sgst });
		} else if (split === 'inter') {
			taxes.push({ label: `IGST @ ${r.rate}%`, rate: r.rate, amount: r.igst });
		} else {
			taxes.push({ label: `${doc.taxLabel.trim() || 'Tax'} @ ${r.rate}%`, rate: r.rate, amount: r.igst });
		}
	}
	const sum = (k: keyof LineTotals) => lines.reduce((n, l) => n + l[k], 0);
	const subtotal = sum('amount');
	const discount = sum('discount');
	const taxable = sum('taxable');
	const tax = sum('tax');
	const charges = roundHalfUp((Number.isFinite(doc.charges) ? doc.charges : 0) * scale);
	const raw = taxable + tax + charges;
	const total = doc.roundOff ? roundHalfUp(raw / scale) * scale : raw;
	const paid = doc.kind === 'receipt' && !doc.amountPaid ? total : roundHalfUp((doc.amountPaid || 0) * scale);
	return { lines, subtotal, discount, taxable, taxes, tax, charges, roundOff: total - raw, total, paid, balance: total - paid, split, summary };
}

// ── Numbering ──────────────────────────────────────────────────────

/** Indian financial year for a date: 2025-06-01 → "2025-26". */
export function financialYear(date: Date): string {
	const y = date.getFullYear();
	const start = date.getMonth() >= 3 ? y : y - 1;
	return `${start}-${String((start + 1) % 100).padStart(2, '0')}`;
}

/** Fill a pattern like "INV-{FY}-{###}" with a sequence number and date. */
export function formatDocNumber(pattern: string, seq: number, date = new Date()): string {
	return pattern
		.replace(/\{(#+)\}/g, (_, h: string) => String(seq).padStart(h.length, '0'))
		.replace(/\{FY\}/g, financialYear(date))
		.replace(/\{YYYY\}/g, String(date.getFullYear()))
		.replace(/\{YY\}/g, String(date.getFullYear() % 100).padStart(2, '0'))
		.replace(/\{MM\}/g, String(date.getMonth() + 1).padStart(2, '0'));
}

export const NUMBER_PATTERNS: Record<DocKind, string> = {
	invoice: 'INV-{FY}-{###}',
	proforma: 'PI-{FY}-{###}',
	quotation: 'QT-{FY}-{###}',
	receipt: 'RCPT-{FY}-{###}'
};

/** Next sequence after "INV-2025-26-007" → 8 (the last run of digits). */
export function nextSequence(previous: string): number {
	const m = /(\d+)(?!.*\d)/.exec(previous);
	return m ? parseInt(m[1]!, 10) + 1 : 1;
}

export function docTitle(doc: Pick<InvoiceDoc, 'kind' | 'gst'>): string {
	switch (doc.kind) {
		case 'proforma':
			return uiLabel('Proforma Invoice');
		case 'quotation':
			return 'Quotation';
		case 'receipt':
			return uiLabel('Payment Receipt');
		default:
			return doc.gst ? uiLabel('Tax Invoice') : 'Invoice';
	}
}

// ── Documents ──────────────────────────────────────────────────────

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

const party = (): Party => ({ name: '', address: '', gstin: '', state: '', email: '', phone: '' });

export function blankDoc(kind: DocKind = 'invoice', now = new Date()): InvoiceDoc {
	const due = new Date(now);
	due.setDate(due.getDate() + 15);
	return {
		schema: 'tiffin-invoice/1',
		kind,
		number: formatDocNumber(NUMBER_PATTERNS[kind], 1, now),
		date: iso(now),
		dueDate: kind === 'receipt' ? '' : iso(due),
		currency: 'INR',
		gst: true,
		taxLabel: 'Tax',
		words: 'indian',
		seller: party(),
		buyer: party(),
		shipTo: '',
		placeOfSupply: '',
		reverseCharge: false,
		items: [{ description: '', hsn: '', qty: 1, unit: '', rate: 0, discount: 0, tax: DEFAULT_GST_RATE }],
		charges: 0,
		chargesLabel: 'Shipping',
		roundOff: true,
		amountPaid: 0,
		paymentMethod: '',
		paymentRef: '',
		notes: '',
		terms: '',
		bank: { name: '', account: '', ifsc: '', bank: '', branch: '', swift: '' },
		upi: '',
		showUpiQr: true,
		accent: '#1d4ed8',
		logo: '',
		signature: '',
		signatory: ''
	};
}

const MAX_TEXT = 4000;
const MAX_IMAGE = 2_000_000;

/** Validate untrusted JSON (imports, old drafts) into a complete document. */
export function normalizeDoc(raw: unknown): InvoiceDoc {
	if (!raw || typeof raw !== 'object') throw new Error('This file is not a Tiffin invoice.');
	const r = raw as Record<string, unknown>;
	if (r.schema !== 'tiffin-invoice/1') throw new Error('This file is not a Tiffin invoice (missing "schema": "tiffin-invoice/1").');
	const base = blankDoc((['invoice', 'proforma', 'quotation', 'receipt'] as const).find((k) => k === r.kind) ?? 'invoice');
	const s = (v: unknown, max = MAX_TEXT) => (typeof v === 'string' ? v.slice(0, max) : '');
	const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : Number(v) || 0);
	const b = (v: unknown, d: boolean) => (typeof v === 'boolean' ? v : d);
	const img = (v: unknown) => (typeof v === 'string' && /^data:image\/(png|jpeg);base64,[A-Za-z0-9+/=]+$/.test(v) && v.length <= MAX_IMAGE ? v : '');
	const p = (v: unknown): Party => {
		const o = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
		return { name: s(o.name, 300), address: s(o.address, 1000), gstin: s(o.gstin, 20), state: s(o.state, 2), email: s(o.email, 200), phone: s(o.phone, 60) };
	};
	const bank = (r.bank && typeof r.bank === 'object' ? r.bank : {}) as Record<string, unknown>;
	const items = Array.isArray(r.items) ? r.items.slice(0, 500) : base.items;
	return {
		...base,
		number: s(r.number, 80) || base.number,
		date: s(r.date, 10) || base.date,
		dueDate: s(r.dueDate, 10),
		currency: CURRENCIES.some((c) => c.code === r.currency) ? (r.currency as string) : base.currency,
		gst: b(r.gst, base.gst),
		taxLabel: s(r.taxLabel, 20) || base.taxLabel,
		words: r.words === 'international' ? 'international' : 'indian',
		seller: p(r.seller),
		buyer: p(r.buyer),
		shipTo: s(r.shipTo, 1000),
		placeOfSupply: s(r.placeOfSupply, 2),
		reverseCharge: b(r.reverseCharge, false),
		items: items.map((it) => {
			const o = (it && typeof it === 'object' ? it : {}) as Record<string, unknown>;
			return { description: s(o.description, 1000), hsn: s(o.hsn, 20), qty: n(o.qty), unit: s(o.unit, 20), rate: n(o.rate), discount: n(o.discount), tax: n(o.tax) };
		}),
		charges: n(r.charges),
		chargesLabel: s(r.chargesLabel, 60) || base.chargesLabel,
		roundOff: b(r.roundOff, true),
		amountPaid: n(r.amountPaid),
		paymentMethod: s(r.paymentMethod, 100),
		paymentRef: s(r.paymentRef, 100),
		notes: s(r.notes),
		terms: s(r.terms),
		bank: { name: s(bank.name, 200), account: s(bank.account, 60), ifsc: s(bank.ifsc, 20), bank: s(bank.bank, 200), branch: s(bank.branch, 200), swift: s(bank.swift, 20) },
		upi: s(r.upi, 100),
		showUpiQr: b(r.showUpiQr, true),
		accent: /^#[0-9a-f]{6}$/i.test(String(r.accent)) ? String(r.accent) : base.accent,
		logo: img(r.logo),
		signature: img(r.signature),
		signatory: s(r.signatory, 200)
	};
}

/** UPI payment link for QR codes (any UPI app can scan it). */
export function upiLink(o: { vpa: string; name: string; amount: number; note: string }): string {
	const q = [`pa=${encodeURIComponent(o.vpa.trim()).replace(/%40/g, '@')}`, `pn=${encodeURIComponent(o.name.trim())}`];
	if (o.amount > 0) q.push(`am=${o.amount.toFixed(2)}`);
	q.push('cu=INR');
	if (o.note.trim()) q.push(`tn=${encodeURIComponent(o.note.trim().slice(0, 50))}`);
	return `upi://pay?${q.join('&')}`;
}

export const validUpi = (vpa: string) => /^[a-zA-Z0-9._-]{2,256}@[a-zA-Z][a-zA-Z0-9.-]{1,64}$/.test(vpa.trim());

/** Every piece of user text that ends up in the PDF (for font coverage checks). */
export function docTexts(doc: InvoiceDoc): string[] {
	const pt = (p: Party) => [p.name, p.address, p.gstin, p.email, p.phone];
	return [
		doc.number,
		doc.taxLabel,
		...pt(doc.seller),
		...pt(doc.buyer),
		doc.shipTo,
		...doc.items.flatMap((i) => [i.description, i.hsn, i.unit]),
		doc.chargesLabel,
		doc.paymentMethod,
		doc.paymentRef,
		doc.notes,
		doc.terms,
		...Object.values(doc.bank),
		doc.upi,
		doc.signatory
	].filter(Boolean);
}
