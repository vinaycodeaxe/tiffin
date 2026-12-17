import type { Row } from '@tiffin/tools/lib/table';
import { statistics } from '@tiffin/tools/lib/table-analysis';
import { MAX_ROWS } from '@tiffin/tools/lib/csv-check';

export interface ColumnProfile {
	name: string;
	type: 'empty' | 'mixed' | 'number' | 'yes/no' | 'date' | 'text';
	filled: number;
	missing: number;
	unique: number;
	/** More distinct values exist than were counted. */
	uniqueCapped: boolean;
	min?: number;
	max?: number;
	mean?: number;
	/** Most frequent repeated value (non-numeric columns only). */
	top?: { value: string; count: number };
	distribution: { value: string; count: number }[];
	outliers?: { below: number; above: number; low: number; high: number };
}

const UNIQUE_CAP = 10_000;
const isEmpty = (v: unknown) => v === null || v === undefined || v === '';

/** One pass per column: inferred type, fill rate, distinct values, numeric range and the most common value. */
export function profileColumns(headers: string[], rows: Row[], outliers = false): ColumnProfile[] {
	return headers.map((name) => {
		let filled = 0;
		let nums = 0;
		let sum = 0;
		let min = Infinity;
		let max = -Infinity;
		let capped = false;
		const kinds = new Set<string>();
		const seen = new Map<string, { value: string; count: number }>();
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
			const value =
				v instanceof Date ? v.toISOString() : typeof v === 'object' ? JSON.stringify(v) : String(v);
			const key = `${typeof v}:${value}`;
			const entry = seen.get(key);
			if (entry) entry.count++;
			else if (seen.size < UNIQUE_CAP) seen.set(key, { value, count: 1 });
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
		const distribution = capped
			? []
			: [...seen.entries()]
					.sort((a, b) => b[1].count - a[1].count)
					.slice(0, 5)
					.map(([key, item]) =>
						type === 'mixed' && key.startsWith('string:')
							? { ...item, value: JSON.stringify(item.value) }
							: item
					);
		const top = distribution[0];
		let fences: ColumnProfile['outliers'];
		if (outliers && type === 'number' && nums >= 4 && rows.length <= MAX_ROWS) {
			const values = rows.map((r) => [String(r[name] ?? '')]);
			const { stats } = statistics({ headers: [name], rows: values }, 0);
			if (stats && stats.count === nums) {
				const span = 1.5 * (stats.q3 - stats.q1);
				const low = stats.q1 - span;
				const high = stats.q3 + span;
				const numbers = rows
					.map((row) => row[name])
					.filter((v): v is number => typeof v === 'number');
				fences = {
					low,
					high,
					below: numbers.filter((n) => n < low).length,
					above: numbers.filter((n) => n > high).length
				};
			}
		}
		return {
			name,
			type,
			filled,
			missing: rows.length - filled,
			distribution,
			outliers: fences,
			unique: seen.size,
			uniqueCapped: capped,
			...(nums ? { min, max, mean: sum / nums } : {}),
			...(top && top.count > 1 && type !== 'number' ? { top } : {})
		};
	});
}
