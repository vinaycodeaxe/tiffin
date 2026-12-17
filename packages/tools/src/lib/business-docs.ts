import { ToolError } from '@tiffin/core';
import { checkedTotal, divide, requireCurrency, units, whole } from './amounts';
import { parseISODate } from './dates';
import { formatAmount } from './invoice';

export const MAX_LINES = 60;

export interface Heading {
	reference: string;
	date: string;
	from: string;
	to: string;
}

/** One validated snapshot for both the printable preview and the download. */
export interface BusinessDocument {
	title: string;
	details: [string, string][];
	columns: string[];
	widths: number[];
	rows: string[][];
	totals: [string, string][];
	notes: [string, string][];
}

function text(raw: string, label: string, limit: number, optional = false) {
	const value = raw.trim();
	if (!value && !optional) throw new ToolError(`Enter ${label}.`);
	if (value.length > limit || value.split(/\r\n?|\n/).length > 6)
		throw new ToolError(`Shorten ${label} to ${limit} characters and at most six lines.`);
	return value;
}

function date(raw: string, label: string, earliest?: string) {
	const value = raw.trim();
	if (!parseISODate(value)) throw new ToolError(`Enter a valid ${label}.`);
	if (earliest && value < earliest) throw new ToolError(`The ${label} must be on or after ${earliest}.`);
	return value;
}

function details(header: Heading, reference: string, from: string, to: string): [string, string][] {
	return [
		[reference, text(header.reference, reference.toLowerCase(), 60)],
		['Date', date(header.date, 'document date')],
		[from, text(header.from, from.toLowerCase(), 300)],
		[to, text(header.to, to.toLowerCase(), 300)]
	];
}

function checkLines(lines: unknown[]) {
	if (!lines.length || lines.length > MAX_LINES) throw new ToolError(`Enter 1 to ${MAX_LINES} lines.`);
}

interface Item {
	description: string;
	quantity: string;
	unit: string;
}

function item(line: Item, index: number) {
	const label = `item ${index + 1}`;
	const description = text(line.description, `a description for ${label}`, 160);
	const quantity = units(line.quantity, 3, `Quantity for ${label}`);
	if (!quantity) throw new ToolError(`Enter a positive quantity for ${label}.`);
	const unit = text(line.unit, `the unit for ${label}`, 16);
	return { description, quantity, display: `${quantity / 1000} ${unit}` };
}

export interface PackingLine extends Item {
	parcel: string;
	packed: boolean;
}

export function packingList(header: Heading, lines: PackingLine[], notes: string): BusinessDocument {
	const shipment = details(header, 'Shipment reference', 'Sender', 'Ship to');
	checkLines(lines);
	const rows = lines.map((line, i) => {
		const { description, display } = item(line, i);
		return [description, display, text(line.parcel, 'parcel number', 24, true), line.packed ? '[x]' : '[ ]'];
	});
	return {
		title: 'Packing list', details: shipment,
		columns: ['Item / SKU', 'Quantity', 'Parcel', 'Packed'], widths: [47, 21, 19, 13], rows,
		totals: [['Lines packed', `${lines.filter((line) => line.packed).length} of ${lines.length}`]],
		notes: notes.trim() ? [['Packing notes', text(notes, 'packing notes', 500)]] : []
	};
}

export interface PurchaseLine extends Item {
	price: string;
}
export interface Delivery {
	address: string;
	requested: string;
	freight: string;
	tax: string;
	terms: string;
}

export function purchaseOrder(code: string, header: Heading, lines: PurchaseLine[], delivery: Delivery): BusinessDocument {
	const cur = requireCurrency(code);
	const order = details(header, 'Purchase order number', 'Buyer', 'Supplier');
	const address = text(delivery.address, 'a delivery address', 300);
	const requested = date(delivery.requested, 'requested delivery date', header.date);
	checkLines(lines);
	let subtotal = 0;
	const rows = lines.map((line, i) => {
		const { description, quantity, display } = item(line, i);
		const price = units(line.price, cur.decimals, `Unit price for item ${i + 1}`);
		const amount = divide(BigInt(quantity) * BigInt(price), 1000n);
		subtotal = checkedTotal(subtotal + amount);
		return [description, display, formatAmount(price, cur), formatAmount(amount, cur)];
	});
	const freight = units(delivery.freight, cur.decimals, 'Freight');
	const tax = units(delivery.tax, cur.decimals, 'Tax amount');
	const total = checkedTotal(subtotal + freight + tax);
	return {
		title: 'Purchase order',
		details: [...order, ['Deliver to', address], ['Requested delivery', requested], ['Currency', cur.code]],
		columns: ['Item / SKU', 'Quantity', 'Unit price', 'Line amount'], widths: [39, 18, 20, 23], rows,
		totals: [
			['Subtotal', formatAmount(subtotal, cur)], ['Freight', formatAmount(freight, cur)],
			['Tax', formatAmount(tax, cur)], ['Order total', formatAmount(total, cur)]
		],
		notes: [['Terms', text(delivery.terms, 'order terms', 500)], ['Purchase request', 'Please confirm prices, availability and delivery before dispatch.']]
	};
}

export interface TimeEntry {
	date: string;
	description: string;
	hours: string;
	minutes: string;
	rate: string;
}

const duration = (minutes: number) => `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, '0')}m`;

export function hourlyInvoice(code: string, header: Heading, lines: TimeEntry[], terms: string): BusinessDocument {
	const cur = requireCurrency(code);
	const invoice = details(header, 'Invoice number', 'Business', 'Customer');
	checkLines(lines);
	let total = 0;
	let minutes = 0;
	const rows = lines.map((line, i) => {
		const label = `entry ${i + 1}`;
		const day = date(line.date, `work date for ${label}`);
		const description = text(line.description, `work for ${label}`, 160);
		const time = 60 * whole(line.hours, `Hours for ${label}`, 0, 24) + whole(line.minutes, `Minutes for ${label}`, 0, 59);
		if (time < 1 || time > 1440) throw new ToolError(`Enter between 1 minute and 24 hours for ${label}.`);
		const rate = units(line.rate, cur.decimals, `Hourly rate for ${label}`);
		const amount = divide(BigInt(rate) * BigInt(time), 60n);
		total = checkedTotal(total + amount);
		minutes += time;
		return [day, description, duration(time), formatAmount(rate, cur), formatAmount(amount, cur)];
	});
	return {
		title: 'Hourly invoice', details: [...invoice, ['Currency', cur.code]],
		columns: ['Date', 'Work', 'Time', 'Hourly rate', 'Amount'], widths: [14, 30, 13, 20, 23], rows,
		totals: [['Entries', String(lines.length)], ['Total time', duration(minutes)], ['Amount due', formatAmount(total, cur)]],
		notes: terms.trim() ? [['Payment terms', text(terms, 'payment terms', 500)]] : []
	};
}

export interface OriginalInvoice {
	number: string;
	date: string;
	total: string;
	previous: string;
}
export interface CreditLine {
	reason: string;
	amount: string;
}

export function creditNote(code: string, header: Heading, original: OriginalInvoice, lines: CreditLine[]): BusinessDocument {
	const cur = requireCurrency(code);
	const note = details(header, 'Credit note number', 'Business', 'Customer');
	const number = text(original.number, 'the original invoice number', 80);
	if (number === header.reference.trim()) throw new ToolError('Give the credit note its own number, different from the invoice number.');
	const issued = date(original.date, 'original invoice date');
	date(header.date, 'credit note date', issued);
	const total = units(original.total, cur.decimals, 'Original invoice total');
	const previous = units(original.previous, cur.decimals, 'Previous credits');
	checkLines(lines);
	let credit = 0;
	const rows = lines.map((line, i) => {
		const reason = text(line.reason, `a reason for credit ${i + 1}`, 160);
		const amount = units(line.amount, cur.decimals, `Credit ${i + 1}`);
		if (!amount) throw new ToolError(`Credit ${i + 1} must be a positive reduction.`);
		credit += amount;
		return [reason, formatAmount(-amount, cur)];
	});
	if (credit + previous > total) throw new ToolError('Credits cannot exceed the original invoice total. Check previous credits and each reduction.');
	return {
		title: 'Credit note',
		details: [...note, ['Original invoice', number], ['Original invoice date', issued], ['Currency', cur.code]],
		columns: ['Reason for adjustment', 'Reduction'], widths: [72, 28], rows,
		totals: [
			['Original invoice total', formatAmount(total, cur)], ['Previous credits', formatAmount(0 - previous, cur)],
			['This credit', formatAmount(-credit, cur)], ['Adjusted invoice value', formatAmount(total - previous - credit, cur)]
		],
		notes: [['Adjustment only', 'Amounts include any tax as entered. Payments and refunds are not included. This is not a request for payment.']]
	};
}
