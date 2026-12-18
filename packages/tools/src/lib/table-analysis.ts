import { phrase, ToolError } from '@tiffin/core';
import { checkText, MAX_ROWS } from './csv-check';
import type { Table } from './table';

function list(text: string): string[] {
	checkText(text);
	const values: string[] = [];
	for (const part of text.trim().replace(/\r\n?/g, '\n').split(/[,;\n\t]/, MAX_ROWS + 1)) {
		const items = part.trim().split(/\s+/, MAX_ROWS + 1);
		if (values.length + items.length > MAX_ROWS) throw new ToolError('Use at most 10,000 values.');
		values.push(...items);
	}
	return values;
}

export function numberList(text: string, weights: string): Table {
	const values = list(text);
	if (!weights.trim()) return { headers: ['Value'], rows: values.map((v) => [v]) };
	const w = list(weights);
	if (w.length !== values.length) throw new ToolError(
		phrase('Enter one weight per value ({count} values, {count2} weights).', {
			count: values.length,
			count2: w.length
		})
	);
	return { headers: ['Value', 'Weight'], rows: values.map((v, i) => [v, w[i]!]) };
}

// Bound nonzero magnitudes so even weighted squared deviations fit a double.
function numeric(text: string): number | null {
	const s = text.trim();
	if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(s)) return null;
	const n = Number(s);
	if (n === 0) return /[1-9]/.test(s.split(/e/i)[0]!) ? null : 0;
	return Math.abs(n) >= 1e-100 && Math.abs(n) <= 1e100 ? n : null;
}

export const MAX_POINTS = 200;

export function chartSeries(table: Table, label: number, value: number) {
	if (table.rows.length > MAX_POINTS) throw new ToolError(
		phrase('Plot up to {MAX_POINTS} rows. Choose a smaller table.', { MAX_POINTS })
	);
	const points = table.rows.map((row, i) => ({
		label: row[label]?.trim() || `Row ${i + 1}`,
		value: numeric(row[value] ?? '')
	}));
	const values = points.flatMap((p) => p.value === null ? [] : [p.value]);
	if (!values.length) throw new ToolError('No numeric values to plot. Choose another column or check the data.');
	const min = Math.min(0, ...values);
	const max = Math.max(0, ...values);
	return { points, min, max: max === min ? 1 : max, missing: points.length - values.length };
}

interface Observation {
	value: number;
	weight: number;
}

function sum(rows: Observation[], term: (row: Observation) => number) {
	let total = 0;
	let correction = 0;
	for (const row of rows) {
		const n = term(row);
		const next = total + n;
		correction += Math.abs(total) >= Math.abs(n) ? total - next + n : n - next + total;
		total = next;
	}
	return total + correction;
}

export function statistics(table: Table, column: number, weightColumn?: number) {
	const excluded = { blank: 0, invalid: 0, badWeight: 0, zeroWeight: 0 };
	const rows: Observation[] = [];
	for (const row of table.rows) {
		const raw = row[column]?.trim() ?? '';
		const value = numeric(raw);
		const weight = weightColumn === undefined ? 1 : numeric(row[weightColumn] ?? '');
		if (!raw) excluded.blank++;
		else if (value === null) excluded.invalid++;
		else if (weight === null || weight < 0) excluded.badWeight++;
		else if (weight === 0) excluded.zeroWeight++;
		else rows.push({ value, weight });
	}
	if (!rows.length) return { excluded, stats: null };
	rows.sort((a, b) => a.value - b.value);
	const min = rows[0]!.value;
	const max = rows[rows.length - 1]!.value;
	const weight = sum(rows, (r) => r.weight);
	const total = sum(rows, (r) => r.value * r.weight);
	const mean = min === max ? min : total / weight;
	const equal = rows.every((r) => r.weight === rows[0]!.weight);
	function percentile(p: number) {
		if (equal) {
			const position = p * (rows.length - 1);
			const lo = rows[Math.floor(position)]!.value;
			return lo + (rows[Math.ceil(position)]!.value - lo) * (position % 1);
		}
		const target = p * weight;
		let cumulative = 0;
		let correction = 0;
		for (const [i, r] of rows.entries()) {
			const increment = r.weight - correction;
			const next = cumulative + increment;
			correction = next - cumulative - increment;
			cumulative = next;
			// A decimal rescaling of the same weights can shift a boundary by a few ulps.
			if (Math.abs(cumulative - target) <= 4 * Number.EPSILON * target && rows[i + 1])
				return (r.value + rows[i + 1]!.value) / 2;
			if (cumulative > target) return r.value;
		}
		return max;
	}
	// Centre on the heaviest value: a rounding error in its deviation would
	// otherwise dominate the variance for very different weights.
	const origin = rows.reduce((a, b) => a.weight >= b.weight ? a : b).value;
	const offset = sum(rows, (r) => (r.value - origin) * r.weight) / weight;
	const squares = sum(rows, (r) => (r.value - origin - offset) ** 2 * r.weight);
	// W - sum(w²)/W, using cross products to avoid subtracting nearly equal weights.
	let previous = 0;
	let pairs = 0;
	for (const row of rows) {
		pairs += row.weight * previous;
		previous += row.weight;
	}
	return {
		excluded,
		stats: {
			count: rows.length, weight, total, mean, min, max,
			q1: percentile(0.25), median: percentile(0.5), q3: percentile(0.75), p90: percentile(0.9), p95: percentile(0.95),
			populationVariance: squares / weight,
			sampleVariance: rows.length > 1 ? squares / (2 * pairs / weight) : null
		}
	};
}
