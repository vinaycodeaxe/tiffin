/** Split a spreadsheet into files by a column's values, by a number of rows, or by sheet. */
import { phrase, ToolError } from '@tiffin/core';
import { portableName } from './names';
import { cellText, typeColumns, type Cell, type SheetTable } from './sheets';

export const MAX_PARTS = 1000;

export type SplitBy = { by: 'column'; column: number; ignoreCase: boolean } | { by: 'rows'; size: number };

export interface SplitPart {
	/** The value or range the part holds. Empty for rows whose cell is blank. */
	label: string;
	/** Indexes into the table's rows. */
	rows: number[];
}

/** What a cell shows: a date can stand for its whole month there. Spaces around a value are nearly always typing slips. */
const shown = (cell: Cell | undefined) =>
	(typeof cell === 'object' && cell.w && /^\d{4}-\d\d-\d\d/.test(cell.t) ? cell.w : cellText(cell)).normalize('NFC').trim().replace(/\s+/g, ' ');

export function splitRows(table: SheetTable, split: SplitBy): SplitPart[] {
	if (!table.rows.length) throw new ToolError('There are no rows below the headings.');
	const parts: SplitPart[] = [];
	if (split.by === 'rows') {
		if (!Number.isInteger(split.size) || split.size < 1) throw new ToolError('Use a whole number of rows, 1 or more.');
		if (Math.ceil(table.rows.length / split.size) > MAX_PARTS) throw tooMany(Math.ceil(table.rows.length / split.size));
		for (let i = 0; i < table.rows.length; i += split.size) {
			const rows = Array.from({ length: Math.min(split.size, table.rows.length - i) }, (_, n) => i + n);
			parts.push({ label: `${i + 1}-${i + rows.length}`, rows });
		}
		return parts;
	}
	if (table.headers[split.column] === undefined) throw new ToolError('Choose a column to split by.');
	const byValue = new Map<string, SplitPart>();
	table.rows.forEach((row, i) => {
		const label = shown(row[split.column]);
		const key = split.ignoreCase ? label.toLowerCase() : label;
		const part = byValue.get(key);
		if (part) part.rows.push(i);
		else byValue.set(key, { label, rows: [i] });
	});
	if (byValue.size > MAX_PARTS) throw tooMany(byValue.size);
	return [...byValue.values()];
}

const TELLING = /city|state|region|branch|department|category|customer|client|vendor|status|class|group|team|country|location|type|month/i;

/** The column to start with: one whose values repeat, so that it makes a few files and not one for every row. */
export function suggestColumn(table: SheetTable): number {
	const usable = table.headers.flatMap((heading, column) => {
		const values = new Set<string>();
		const most = Math.min(MAX_PARTS, table.rows.length / 2);
		for (const row of table.rows) {
			values.add(shown(row[column]).toLowerCase());
			if (values.size > most) return [];
		}
		return values.size > 1 ? [{ column, telling: TELLING.test(heading) }] : [];
	});
	return (usable.find(({ telling }) => telling) ?? usable[0])?.column ?? 0;
}

const tooMany = (count: number) =>
	new ToolError(phrase('That would make {count} files. The most is {limit}.', { count: count.toLocaleString('en-US'), limit: MAX_PARTS.toLocaleString('en-US') }), 'Choose a column with fewer different values, or more rows for each file.');

/** Names that every system can store and that never collide, not even where capitals don't count. */
export function partNames(base: string, labels: readonly string[], extension: string): string[] {
	const taken = new Set<string>();
	return labels.map((label) => {
		// A cell can hold a path, a paragraph or control characters. Keep the start, cut between letters.
		let short = '';
		for (const { segment } of new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(portableName(label || 'blank').replace(/\s+/g, ' '))) {
			if (new TextEncoder().encode(short + segment).length > 120) break;
			short += segment;
		}
		const stem = portableName(base ? `${base}-${short}` : short).replace(/^\.+/, '_');
		let name = `${stem}.${extension}`;
		const key = (s: string) => s.normalize('NFKC').toLowerCase();
		for (let n = 2; taken.has(key(name)); n++) name = `${stem} (${n}).${extension}`;
		taken.add(key(name));
		return name;
	});
}

/** One part's rows, headings first: the ones in the sheet, not the names that tell columns apart on the page. */
export function partRows(table: SheetTable, part: SplitPart, header: boolean): Cell[][] {
	const rows = part.rows.map((i) => table.rows[i]!);
	return header ? [table.heading, ...rows] : rows;
}

/** A CSV table with real numbers for Excel files. Decided once for the whole table, so every part agrees. */
export const typedTable = (table: SheetTable): SheetTable => (table.untyped ? { ...table, rows: typeColumns(table.rows), untyped: undefined } : table);
