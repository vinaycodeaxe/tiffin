import { ToolError } from '@tiffin/core';
import { parseISODate } from './dates';
import { CURRENCIES, type Currency } from './invoice';
import { csvNumber } from './money';
import type { TableReport } from './report-pdf';
import { rowsToDelimited } from './table';

export const MAX_EXPENSES = 100;
export const MAX_PEOPLE = 30;

function requireCurrency(code: string) {
	const currency = CURRENCIES.find((c) => c.code === code);
	if (!currency) throw new ToolError('Choose a supported currency.');
	return currency;
}

// Parse digits, never round a floating-point price. The ten-digit limit also keeps
// 100 accumulated expenses well within the range of exact integer arithmetic.
function units(text: string, digits: number, label: string): number {
	const s = text.trim();
	const [whole, fraction = ''] = s.split('.', 2);
	if (!/^(?:\d{1,10}|\d{0,10}\.\d+)$/.test(s) || fraction.length > digits)
		throw new ToolError(`${label}: enter a non-negative amount with up to 10 whole digits and ${digits ? `at most ${digits} decimal places` : 'no decimals'}.`);
	return Number(whole) * 10 ** digits + Number(fraction.padEnd(digits, '0'));
}

export interface Expense {
	date: string;
	category: string;
	currency: string;
	amount: string;
}

export function expenseReport(items: Expense[]): TableReport {
	if (!items.length || items.length > MAX_EXPENSES) throw new ToolError(`Enter 1 to ${MAX_EXPENSES} expenses.`);
	const groups = new Map<Currency, { date: string; category: string; amount: number }[]>();
	for (const [i, item] of items.entries()) {
		const line = `Expense ${i + 1}`;
		const cur = requireCurrency(item.currency);
		const date = item.date.trim();
		if (!parseISODate(date)) throw new ToolError(`${line}: enter a valid date.`);
		const category = item.category.trim();
		if (!category || category.length > 40 || /[\t\n\r]/.test(category)) throw new ToolError(`${line}: enter a category of up to 40 characters.`);
		const amount = units(item.amount, cur.decimals, `${line} (${cur.code})`);
		if (!amount) throw new ToolError(`${line}: the amount must be greater than zero.`);
		const group = groups.get(cur) ?? [];
		group.push({ date, category, amount });
		groups.set(cur, group);
	}

	const rows: string[][] = [];
	const summary: [string, string][] = [];
	for (const [cur, group] of groups) {
		const format = (n: number) => csvNumber(n / 10 ** cur.decimals, cur.decimals);
		const dates = new Map<string, number>();
		const categories = new Map<string, number>();
		let total = 0;
		for (const item of group.sort((a, b) => a.date.localeCompare(b.date))) {
			rows.push(['Expense', item.date, item.category, cur.code, format(item.amount)]);
			dates.set(item.date, (dates.get(item.date) ?? 0) + item.amount);
			categories.set(item.category, (categories.get(item.category) ?? 0) + item.amount);
			total += item.amount;
		}
		for (const [date, n] of dates) rows.push(['Day total', date, '', cur.code, format(n)]);
		for (const [category, n] of categories) rows.push(['Category total', '', category, cur.code, format(n)]);
		rows.push(['Total', '', '', cur.code, format(total)]);
		summary.push([cur.code, format(total)]);
	}
	return {
		title: 'Expense report',
		subtitle: 'Totals by currency. Day and category totals describe the same expenses.',
		columns: ['Type', 'Date', 'Category', 'Currency', 'Amount'],
		widths: [1.4, 1.2, 3.4, 1, 2],
		align: ['left', 'left', 'left', 'left', 'right'],
		rows,
		summary,
		footer: 'Prepared on this device. Long categories may be shortened to fit. Use CSV for the full text.'
	};
}

export function expenseCsv(report: TableReport): string {
	const records = report.rows.map((row) => Object.fromEntries(report.columns.map((name, i) => [name, row[i]])));
	return rowsToDelimited(records, ',', true);
}

/** Largest remainders first, with ties in entry order. Products can exceed MAX_SAFE_INTEGER. */
function apportion(amount: number, shares: number[]) {
	if (!amount) return shares.map(() => 0);
	const divisor = BigInt(shares.reduce((a, b) => a + b, 0));
	const products = shares.map((share) => BigInt(share) * BigInt(amount));
	const amounts = products.map((p) => Number(p / divisor));
	const left = amount - amounts.reduce((a, b) => a + b, 0);
	const order = products.map((p, i) => ({ i, remainder: Number(p % divisor) })).sort((a, b) => b.remainder - a.remainder);
	for (const { i } of order.slice(0, left)) amounts[i]!++;
	return amounts;
}

export function splitBill(code: string, base: string, tax: string, tip: string, people: number | string[]) {
	const currency = requireCurrency(code);
	const count = typeof people === 'number' ? people : people.length;
	if (!Number.isInteger(count) || count < 2 || count > MAX_PEOPLE) throw new ToolError(`Choose 2 to ${MAX_PEOPLE} people.`);
	const shares = typeof people === 'number'
		? Array<number>(people).fill(1)
		: people.map((s, i) => units(s, 3, `Share ${i + 1}`));
	if (shares.every((s) => s === 0)) throw new ToolError('At least one share must be positive.');
	const subtotal = units(base, currency.decimals, 'Subtotal');
	if (!subtotal) throw new ToolError('Enter a subtotal greater than zero.');
	const taxes = units(tax, currency.decimals, 'Tax');
	const tips = units(tip, currency.decimals, 'Tip');
	const total = subtotal + taxes + tips;
	// Rounding all three columns independently can give one person three extra cents.
	// Fix each final share first, then divide the components against remaining balances.
	const totals = apportion(total, shares);
	const bases = apportion(subtotal, totals);
	const extras = totals.map((n, i) => n - bases[i]!);
	const taxParts = apportion(taxes, extras);
	return {
		currency,
		totals: { subtotal, tax: taxes, tip: tips, total },
		rows: totals.map((n, i) => ({ subtotal: bases[i]!, tax: taxParts[i]!, tip: extras[i]! - taxParts[i]!, total: n }))
	};
}
