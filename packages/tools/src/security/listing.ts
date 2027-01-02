/** Long lists for a page: searched, sorted, shown a few rows at a time, and saved as a table. */
import { rowWriter } from '../lib/row-export';

/** What's searched for, and in which order. */
export interface Sought {
	search: string;
	sort: string;
	down: boolean;
}
export interface ListQuery extends Sought {
	from: number;
	count: number;
}
export interface Listed<T> {
	rows: T[];
	total: number;
}

/** The rows of a list. They're only made when somebody looks at them. */
export interface Source<T> {
	length: number;
	row(i: number): T;
	/** What a search looks at. */
	text(i: number): string;
	key(i: number, sort: string): number | string;
}
export const sourceOf = <T>(list: readonly T[], text: (row: T) => string, key: (row: T, sort: string) => number | string): Source<T> => ({
	length: list.length,
	row: (i) => list[i]!,
	text: (i) => text(list[i]!),
	key: (i, sort) => key(list[i]!, sort)
});

/** Keeps its last order, because pages are asked for one after another. */
export class Listing<T> {
	private order?: { key: string; list: Uint32Array };
	/** `head` and `cells` make the table. Headings are in English everywhere, because other programs read them. */
	constructor(
		private readonly source: Source<T>,
		private readonly head: string[],
		private readonly cells: (row: T) => unknown[]
	) {}

	private sorted({ search, sort, down }: Sought): Uint32Array {
		const key = JSON.stringify([search, sort, down]);
		if (this.order?.key === key) return this.order.list;
		const { source } = this;
		const wanted = search.toLowerCase().trim();
		const found: number[] = [];
		for (let i = 0; i < source.length; i++) if (!wanted || source.text(i).toLowerCase().includes(wanted)) found.push(i);
		const keys = new Map(found.map((i) => [i, source.key(i, sort)]));
		const way = down ? -1 : 1;
		const list = Uint32Array.from(found).sort((a, b) => {
			const [x, y] = [keys.get(a)!, keys.get(b)!];
			return x < y ? -way : x > y ? way : a - b;
		});
		this.order = { key, list };
		return list;
	}
	page(query: ListQuery): Listed<T> {
		const list = this.sorted(query);
		return { total: list.length, rows: [...list.subarray(query.from, query.from + query.count)].map((i) => this.source.row(i)) };
	}
	/** All rows that fit, as CSV. */
	table(query: Sought, safe: boolean): Blob {
		const writer = rowWriter('csv', { safe });
		writer.head(this.head);
		for (const i of this.sorted(query)) writer.row(this.cells(this.source.row(i)));
		return writer.end();
	}
}
