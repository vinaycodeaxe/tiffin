import { phrase, renderMessage, ToolError, uiLabel, type UiMessage } from '@tiffin/core';
import { add, divide, fraction, multiply, scaled, type Rational } from './rational';

export const MAX_COST_ROWS = 30;

export interface Appliance {
	name: string;
	watts: string;
	hours: string;
}

export interface Segment {
	name: string;
	km: string;
	kmPerLitre: string;
	price: string;
}

function amount(input: string, label: UiMessage, positive = false) {
	const n = scaled(input, 6, label);
	if (n < 0n || (positive && !n))
		throw new ToolError(
			phrase('{label}: enter {value} number.', {
				label: phrase(label),
				value: positive ? phrase('a positive') : phrase('a non-negative')
			})
		);
	return fraction(n, 1_000_000n);
}

function checkRows(items: { name: string }[]) {
	if (!items.length || items.length > MAX_COST_ROWS) throw new ToolError(phrase('Use 1 to {MAX_COST_ROWS} rows.', { MAX_COST_ROWS }));
	if (items.some((item) => item.name.length > 40)) throw new ToolError('Use names of up to 40 characters.');
}

function summary(rows: { name: string; quantity: Rational; cost: Rational }[], fixed: Rational | null, distance: Rational | null) {
	const usage = rows.reduce((sum, row) => add(sum, row.quantity), fraction(0n));
	const subtotal = rows.reduce((sum, row) => add(sum, row.cost), fraction(0n));
	return { rows, usage, subtotal, fixed, distance, total: fixed ? add(subtotal, fixed) : subtotal };
}

export function electricityCost(items: Appliance[], days: string, tariff: string, fee: string) {
	checkRows(items);
	const period = scaled(days, 0, uiLabel('Days'));
	if (period < 1n || period > 3660n) throw new ToolError('Enter 1 to 3660 days.');
	const rate = amount(tariff, uiLabel('Tariff'));
	const fixed = amount(fee, uiLabel('Fixed fee'));
	const rows = items.map((item, i) => {
		const label = phrase('Appliance {index}', { index: i + 1 });
		const watts = amount(item.watts, phrase('{label} power', { label }), true);
		const hours = amount(item.hours, phrase('{label} hours', { label }));
		if (hours.n > 24n * hours.d) throw new ToolError(phrase('{label}: use at most 24 hours per day.', { label: phrase(label) }));
		const quantity = multiply(multiply(watts, hours), fraction(period, 1000n));
		return { name: item.name.trim() || renderMessage(label), quantity, cost: multiply(quantity, rate) };
	});
	return summary(rows, fixed, null);
}

export function fuelCost(items: Segment[]) {
	checkRows(items);
	let distance = fraction(0n);
	const rows = items.map((item, i) => {
		const label = phrase('Segment {index}', { index: i + 1 });
		const km = amount(item.km, phrase('{label} distance', { label }), true);
		const efficiency = amount(item.kmPerLitre, phrase('{label} efficiency', { label }), true);
		const price = amount(item.price, phrase('{label} price', { label }));
		const quantity = divide(km, efficiency);
		distance = add(distance, km);
		return { name: item.name.trim() || renderMessage(label), quantity, cost: multiply(quantity, price) };
	});
	return summary(rows, null, distance);
}
