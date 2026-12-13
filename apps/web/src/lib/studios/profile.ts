import type { Row } from '@tiffin/tools/lib/table';

export interface ColumnProfile {
	name: string;
	type: 'empty' | 'mixed' | 'number' | 'yes/no' | 'date' | 'text';
	filled: number;
	unique: number;
	/** More distinct values exist than were counted. */
	uniqueCapped: boolean;
	min?: number;
	max?: number;
	mean?: number;
	/** Most frequent repeated value (non-numeric columns only). */
	top?: { value: string; count: number };
}

const UNIQUE_CAP = 10_000;
const isEmpty = (v: unknown) => v === null || v === undefined || v === '';

/** One pass per column: inferred type, fill rate, distinct values, numeric range and the most common value. */
export function profileColumns(headers: string[], rows: Row[]): ColumnProfile[] {
	return headers.map((name) => {
		let filled = 0;
		let nums = 0;
		let sum = 0;
		let min = Infinity;
		let max = -Infinity;
		let capped = false;
		const kinds = new Set<string>();
		const seen = new Map<string, number>();
		for (const row of rows) {
			const v = row[name];
			if (isEmpty(v)) continue;
			filled++;
			kinds.add(v instanceof Date ? 'date' : typeof v);
			if (typeof v === 'number') {
				nums++;
				sum += v;
				if (v < min) min = v;
				if (v > max) max = v;
			}
			const key =
				v instanceof Date ? v.toISOString() : typeof v === 'object' ? JSON.stringify(v) : String(v);
			const count = seen.get(key);
			if (count !== undefined) seen.set(key, count + 1);
			else if (seen.size < UNIQUE_CAP) seen.set(key, 1);
			else capped = true;
		}
		const type: ColumnProfile['type'] = !filled
			? 'empty'
			: kinds.size > 1
				? 'mixed'
				: kinds.has('number')
					? 'number'
					: kinds.has('boolean')
						? 'yes/no'
						: kinds.has('date')
							? 'date'
							: 'text';
		let top: ColumnProfile['top'];
		for (const [value, count] of seen) if (!top || count > top.count) top = { value, count };
		return {
			name,
			type,
			filled,
			unique: seen.size,
			uniqueCapped: capped,
			...(nums ? { min, max, mean: sum / nums } : {}),
			...(top && top.count > 1 && type !== 'number' ? { top } : {})
		};
	});
}
