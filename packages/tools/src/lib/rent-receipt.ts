/** Monthly rent receipts from one set of details (the PDF is drawn by rent-receipt-pdf.ts). */
import { phrase, ToolError, uiLabel, type UiMessage } from '@tiffin/core';
import { units, whole } from './amounts';
import { daysInMonth, formatLongDate, MONTHS, type YMD } from './dates';
import { amountInWords, currency, formatAmount } from './invoice';

export const MAX_RECEIPTS = 36;

/** How rent was paid, as printed on the receipt. */
export const PAYMENT_METHODS = [
	uiLabel('Bank transfer'),
	'UPI',
	uiLabel('Cheque'),
	uiLabel('Cash'),
	uiLabel('Card')
];

export interface RentDetails {
	tenant: string;
	landlord: string;
	address: string;
	rent: string;
	pan: string;
	method: string;
	/** Day of the month the rent was paid. A shorter month uses its last day. */
	day: string;
	fromYear: number;
	fromMonth: number;
	toYear: number;
	toMonth: number;
	stamp: boolean;
}

export interface RentReceipt {
	number: number;
	/** "April 2026" */
	month: string;
	/** "1 April 2026 to 30 April 2026" */
	period: string;
	/** Date of payment, also the date of the receipt. */
	paidOn: string;
}

export interface RentReceipts {
	tenant: string;
	landlord: string;
	address: string;
	pan: string;
	method: string;
	stamp: boolean;
	/** "15,000.00" */
	amount: string;
	words: string;
	total: string;
	/** The date of the last payment. */
	until: YMD;
	receipts: RentReceipt[];
}

function required(raw: string, label: UiMessage, limit: number): string {
	const value = raw.trim().replace(/\s+/g, ' ');
	if (!value) throw new ToolError(phrase('Enter {label}.', { label: phrase(label) }));
	if (value.length > limit) throw new ToolError(phrase('Shorten {label} to {limit} characters.', { label: phrase(label), limit }));
	return value;
}

export function rentReceipts(input: RentDetails): RentReceipts {
	const tenant = required(input.tenant, uiLabel('the tenant’s name'), 80);
	const landlord = required(input.landlord, uiLabel('the landlord’s name'), 80);
	const address = required(input.address, uiLabel('the address of the rented home'), 200);
	const cur = currency('INR');
	const rent = units(input.rent, cur.decimals, uiLabel('Monthly rent (₹)'));
	if (!rent) throw new ToolError('Enter the monthly rent, above zero.');
	const pan = input.pan.trim().toUpperCase();
	if (pan && !/^[A-Z]{5}\d{4}[A-Z]$/.test(pan))
		throw new ToolError('Check the PAN: five letters, four digits, then a letter. Leave it blank if you don’t need it.');
	if (!PAYMENT_METHODS.includes(input.method)) throw new ToolError('Choose how the rent was paid.');
	const day = whole(input.day, uiLabel('Day of the month paid'), 1, 31);

	const first = input.fromYear * 12 + input.fromMonth - 1;
	const count = input.toYear * 12 + input.toMonth - first;
	if (!Number.isInteger(count) || count < 1) throw new ToolError('The last month must be the same as the first month or later.');
	if (count > MAX_RECEIPTS) throw new ToolError(phrase('Choose up to {count} months at a time.', { count: MAX_RECEIPTS }));

	const receipts = Array.from({ length: count }, (_, i): RentReceipt => {
		const y = Math.floor((first + i) / 12);
		const m = ((first + i) % 12) + 1;
		const last = daysInMonth(y, m);
		return {
			number: i + 1,
			month: `${MONTHS[m - 1]} ${y}`,
			period: `${formatLongDate({ y, m, d: 1 })} to ${formatLongDate({ y, m, d: last })}`,
			paidOn: formatLongDate({ y, m, d: Math.min(day, last) })
		};
	});
	const until = { y: input.toYear, m: input.toMonth, d: Math.min(day, daysInMonth(input.toYear, input.toMonth)) };
	return {
		tenant, landlord, address, pan, method: input.method, stamp: input.stamp, until,
		amount: formatAmount(rent, cur), words: amountInWords(rent, cur, 'indian'), total: formatAmount(rent * count, cur), receipts
	};
}

/** The words on one receipt. They're always in English, and shared by the preview, the print view and the PDF. */
export function receiptText(sheet: RentReceipts, { number, month, period, paidOn }: RentReceipt) {
	const lines: [name: string, value: string, bold?: boolean][] = [
		['Received from', sheet.tenant, true],
		['Amount', `Rs. ${sheet.amount}`, true],
		['In words', sheet.words],
		['Rent for', `${month} (${period})`],
		['Property', sheet.address],
		['Paid by', `${sheet.method} on ${paidOn}`],
		['Landlord', sheet.landlord]
	];
	if (sheet.pan) lines.push(['Landlord PAN', sheet.pan]);
	return {
		heading: 'RENT RECEIPT',
		number: `Receipt ${number} of ${sheet.receipts.length}`,
		date: `Date: ${paidOn}`,
		lines,
		signature: 'Landlord’s signature',
		stamp: sheet.stamp ? 'Revenue stamp' : ''
	};
}
