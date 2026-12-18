import { phrase, ToolError, type UiMessage } from '@tiffin/core';
import { CURRENCIES } from './invoice';

export function requireCurrency(code: string) {
	const currency = CURRENCIES.find((c) => c.code === code);
	if (!currency) throw new ToolError('Choose a supported currency.');
	return currency;
}

// Parse digits, never round a floating-point price. The ten-digit limit also keeps
// 100 accumulated expenses well within the range of exact integer arithmetic.
export function units(text: string, digits: number, label: UiMessage): number {
	const s = text.trim();
	const [whole, fraction = ''] = s.split('.', 2);
	if (!/^(?:\d{1,10}|\d{0,10}\.\d+)$/.test(s) || fraction.length > digits)
		throw new ToolError(
			phrase('{label}: enter a non-negative amount with up to 10 whole digits and {value}.', {
				label: phrase(label),
				value: digits ? phrase('at most {digits} decimal places', { digits }) : phrase('no decimals')
			})
		);
	return Number(whole) * 10 ** digits + Number(fraction.padEnd(digits, '0'));
}

export function whole(text: string, label: UiMessage, min: number, max: number) {
	const n = Number(text);
	if (!/^\d{1,10}$/.test(text.trim()) || n < min || n > max)
		throw new ToolError(phrase('{label}: enter a whole number from {min} to {max}.', { label: phrase(label), min, max }));
	return n;
}

/** Percent inputs carried as hundredths of a percentage point. */
export function basisPoints(text: string, label: UiMessage, min = 0, max = 100) {
	const s = text.trim();
	if (!/^-?(?:\d{1,6}|\d{0,6}\.\d{1,2})$/.test(s) || Number(s) < min || Number(s) > max)
		throw new ToolError(phrase('{label}: enter {min}% to {max}% with up to two decimal places.', { label: phrase(label), min, max }));
	return Math.round(Number(s) * 100);
}

// Keep even the formatted major-unit amounts precise to the last displayed digit.
export function checkedTotal(amount: number) {
	if (!Number.isFinite(amount) || Math.abs(amount) > 1e15)
		throw new ToolError('The result is too large. Reduce the amounts, rate or number of periods.');
	return amount;
}

/** Round a non-negative ratio once, after multiplying, even when the product exceeds 2^53. */
export function divide(n: bigint, d: bigint, rounding: 'nearest' | 'up' | 'down' = 'nearest') {
	if (n < 0n || d <= 0n) throw new ToolError('This calculation needs a non-negative amount and a positive divisor.');
	const offset = rounding === 'up' ? d - 1n : rounding === 'down' ? 0n : d / 2n;
	return checkedTotal(Number((n + offset) / d));
}
