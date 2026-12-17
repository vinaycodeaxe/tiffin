import { ToolError } from '@tiffin/core';
import type { Row } from './table';

export const sampleFields = [
	{ key: 'id', label: 'Sequential ID' },
	{ key: 'alias', label: 'Fictional alias' },
	{ key: 'email', label: 'Reserved email' },
	{ key: 'date', label: 'Date (ISO)' },
	{ key: 'quantity', label: 'Whole number' },
	{ key: 'price', label: 'Decimal price' },
	{ key: 'active', label: 'True or false' }
] as const;
export type SampleField = (typeof sampleFields)[number]['key'];

const colours = ['Amber', 'Indigo', 'Silver', 'Jade', 'Coral', 'Violet'];
const objects = ['Comet', 'Kite', 'Lighthouse', 'Orchid', 'Star', 'Lantern'];

export function sampleData(count: number, seed: number, fields: SampleField[]): Row[] {
	if (!Number.isInteger(count) || count < 1 || count > 2000) throw new ToolError('Choose 1 to 2,000 records.');
	if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) throw new ToolError('Use a whole-number seed from 0 to 4,294,967,295.');
	if (!fields.length || new Set(fields).size !== fields.length || fields.some((k) => !sampleFields.some((f) => f.key === k)))
		throw new ToolError('Choose at least one field, with no repeats.');
	const next = (limit: number) => {
		seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
		return Math.floor((seed / 2 ** 32) * limit);
	};
	return Array.from({ length: count }, (_, i) => {
		// Draw in a fixed order so changing the selected columns doesn't change the other values.
		const record = {
			id: i + 1,
			alias: `${colours[next(colours.length)]} ${objects[next(objects.length)]}`,
			email: `sample${i + 1}-${next(10_000)}@example.invalid`,
			date: new Date(Date.UTC(2025, 0, 1 + next(365))).toISOString().slice(0, 10),
			quantity: 1 + next(100),
			price: (1 + next(100_000)) / 100,
			active: next(2) === 1
		};
		return Object.fromEntries(fields.map((key) => [key, record[key]]));
	});
}
