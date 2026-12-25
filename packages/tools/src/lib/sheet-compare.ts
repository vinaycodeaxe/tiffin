/** Compare spreadsheets: match the rows of two tables by key columns or by position, then compare their cells. */
import { ToolError } from '@tiffin/core';
import { cellText, columnKeys, plainNumber, type Cell, type SheetOutput, type SheetTable } from './sheets';

export interface CompareOptions {
	/** Keys (see comparedColumns) of the columns that identify a row. Empty: match by position. */
	keys: string[];
	ignoreCase: boolean;
	ignoreSpaces: boolean;
	/** 1.50 and 1.5 are the same number. 007 and 7 never are. */
	numbers: boolean;
	/** Match column names exactly, instead of ignoring capitals, spaces, underscores and hyphens. */
	exactNames?: boolean;
}

export interface ComparedColumn {
	key: string;
	name: string;
	/** Position in each table, or -1. */
	before: number;
	after: number;
}

/** Row and column numbers here index `rows` and `columns`. */
export interface Comparison {
	columns: ComparedColumn[];
	/** Cells are columns whose values differ. */
	changed: { before: number; after: number; cells: number[] }[];
	added: number[];
	removed: number[];
	unchanged: number;
	/** Rows left out because their key appears more than once in a table: any pairing would be a guess. */
	repeated: { key: string[]; before: number[]; after: number[] }[];
	/** Rows left out because every key column is empty. */
	unkeyed: { before: number[]; after: number[] };
}

export function comparedColumns(before: Pick<SheetTable, 'headers'>, after: Pick<SheetTable, 'headers'>, exact = false): ComparedColumn[] {
	const right = columnKeys(after.headers, exact);
	const columns = columnKeys(before.headers, exact).map((key, i): ComparedColumn => ({ key, name: before.headers[i]!, before: i, after: right.indexOf(key) }));
	const known = new Set(columns.map((column) => column.key));
	right.forEach((key, i) => {
		if (!known.has(key)) columns.push({ key, name: after.headers[i]!, before: -1, after: i });
	});
	return columns;
}

type Normal = (cell: Cell | undefined) => string;

function normaliser(options: Pick<CompareOptions, 'ignoreCase' | 'ignoreSpaces' | 'numbers'>): Normal {
	return (cell) => {
		let text = cellText(cell).normalize('NFC').replace(/\r\n?/g, '\n');
		if (options.ignoreSpaces) text = text.trim().replace(/\s+/g, ' ');
		if (options.numbers) {
			const number = plainNumber(text.trim());
			if (number !== null) return String(number);
		}
		return options.ignoreCase ? text.toLowerCase() : text;
	};
}

export function compareTables(before: SheetTable, after: SheetTable, options: CompareOptions): Comparison {
	const columns = comparedColumns(before, after, options.exactNames);
	const shared = columns.map((column, i) => ({ ...column, i })).filter((column) => column.before >= 0 && column.after >= 0);
	if (!shared.length) throw new ToolError('These tables have no column name in common.', 'Check that each one starts at its row of headings.');
	const normal = normaliser(options);
	const result: Comparison = { columns, changed: [], added: [], removed: [], unchanged: 0, repeated: [], unkeyed: { before: [], after: [] } };
	const compare = (b: number, a: number) => {
		const left = before.rows[b]!;
		const right = after.rows[a]!;
		// Most cells are identical as they stand, and normalising every one is what takes the time.
		const cells = shared.filter((column) => cellText(left[column.before]) !== cellText(right[column.after]) && normal(left[column.before]) !== normal(right[column.after])).map((column) => column.i);
		if (cells.length) result.changed.push({ before: b, after: a, cells });
		else result.unchanged++;
	};

	if (!options.keys.length) {
		const both = Math.min(before.rows.length, after.rows.length);
		for (let i = 0; i < both; i++) compare(i, i);
		for (let i = both; i < before.rows.length; i++) result.removed.push(i);
		for (let i = both; i < after.rows.length; i++) result.added.push(i);
		return result;
	}

	const keys = options.keys.map((key) => shared.find((column) => column.key === key));
	if (keys.some((column) => !column)) throw new ToolError('Choose key columns that both tables have.');
	const index = (table: SheetTable, side: 'before' | 'after') => {
		const rows = new Map<string, number[]>();
		table.rows.forEach((row, i) => {
			const parts = keys.map((column) => normal(row[column![side]]).trim());
			if (parts.every((part) => !part)) return void result.unkeyed[side].push(i);
			const key = JSON.stringify(parts);
			const list = rows.get(key);
			if (list) list.push(i);
			else rows.set(key, [i]);
		});
		return rows;
	};
	const left = index(before, 'before');
	const right = index(after, 'after');
	const keyText = (row: Cell[], side: 'before' | 'after') => keys.map((column) => cellText(row[column![side]]).trim());
	for (const [key, rows] of left) {
		const matches = right.get(key) ?? [];
		if (rows.length > 1 || matches.length > 1) result.repeated.push({ key: keyText(before.rows[rows[0]!]!, 'before'), before: rows, after: matches });
		else if (matches.length) compare(rows[0]!, matches[0]!);
		else result.removed.push(rows[0]!);
	}
	for (const [key, rows] of right) {
		if (left.has(key)) continue;
		if (rows.length > 1) result.repeated.push({ key: keyText(after.rows[rows[0]!]!, 'after'), before: [], after: rows });
		else result.added.push(rows[0]!);
	}
	return result;
}

/**
 * The column that most likely identifies a row: filled and different in nearly every one, IDs first. Amounts are
 * often all different too, by chance, and matching rows by those would show every change as a new row.
 */
export function suggestKey(before: SheetTable, after: SheetTable, exact = false): string | null {
	const candidates = comparedColumns(before, after, exact).filter((column) => column.before >= 0 && column.after >= 0).map((column) => {
		let whole = true;
		let amount = false;
		const spread = (table: SheetTable, at: number) => {
			const values = new Set<string>();
			for (const row of table.rows) {
				const text = cellText(row[at]).trim();
				if (!text) continue;
				values.add(text.toLowerCase());
				if (!/^(?:0|[1-9]\d*)$/.test(text)) whole = false;
				if (/^-?[\d,]*\.\d+$/.test(text)) amount = true;
			}
			return table.rows.length ? values.size / table.rows.length : 0;
		};
		const unique = Math.min(spread(before, column.before), spread(after, column.after));
		const named = /(?:^|[^\p{L}])(?:id|code|sku|key|number|no|ref|email|e-mail|phone|roll|account|isbn|gstin|pan)(?:$|[^\p{L}])/iu.test(column.name) || /(?:id|code)$/i.test(column.name);
		return { key: column.key, usable: named ? unique > 0.5 : unique >= 0.9 && !amount, score: unique + (named ? 0.25 : whole ? -0.3 : 0) };
	});
	return candidates.filter((c) => c.usable).sort((a, b) => b.score - a.score)[0]?.key ?? null;
}

export interface ReportNames {
	before: string;
	after: string;
}

/** Row numbers for one cell. A key such as "NA" can have more of them than a cell holds. */
const rowList = (rows: readonly number[], { numbers }: SheetTable) =>
	rows.slice(0, 100).map((i) => numbers[i]).join(', ') + (rows.length > 100 ? `, … (${rows.length.toLocaleString('en-US')} rows)` : '');

/** A workbook to keep or send: a summary, every changed cell, and the rows on one side only. */
export function comparisonSheets(before: SheetTable, after: SheetTable, result: Comparison, options: CompareOptions, names: ReportNames): SheetOutput[] {
	const { columns } = result;
	const keys = columns.filter((column) => options.keys.includes(column.key));
	const count = (n: number): Cell => ({ v: n, t: String(n) });
	const repeatedRows = result.repeated.reduce((n, group) => n + group.before.length + group.after.length, 0);
	const summary: Cell[][] = [
		['Before', names.before],
		['After', names.after],
		['Rows matched by', keys.length ? keys.map((column) => column.name).join(' + ') : 'Position'],
		['Changed rows', count(result.changed.length)],
		['Changed cells', count(result.changed.reduce((n, row) => n + row.cells.length, 0))],
		['Added rows', count(result.added.length)],
		['Removed rows', count(result.removed.length)],
		['Unchanged rows', count(result.unchanged)],
		['Rows not compared: repeated key', count(repeatedRows)],
		['Rows not compared: no key', count(result.unkeyed.before.length + result.unkeyed.after.length)]
	];
	for (const column of columns) {
		if (column.after < 0) summary.push(['Column only before', column.name]);
		else if (column.before < 0) summary.push(['Column only after', column.name]);
	}
	const side = (table: SheetTable, at: 'before' | 'after', rows: number[]): Cell[][] => [
		['Row', ...columns.map((column) => column.name)],
		...rows.map((i) => [count(table.numbers[i]!), ...columns.map((column) => (column[at] < 0 ? '' : (table.rows[i]![column[at]] ?? '')))])
	];
	const sheets: SheetOutput[] = [
		{ name: 'Summary', rows: summary },
		{
			name: 'Changed cells',
			rows: [
				['Row before', 'Row after', ...keys.map((column) => column.name), 'Column', 'Before', 'After'],
				...result.changed.flatMap((row) => row.cells.map((c): Cell[] => [
					count(before.numbers[row.before]!), count(after.numbers[row.after]!),
					...keys.map((column) => before.rows[row.before]![column.before] ?? ''),
					columns[c]!.name, before.rows[row.before]![columns[c]!.before] ?? '', after.rows[row.after]![columns[c]!.after] ?? ''
				]))
			]
		},
		{ name: 'Added rows', rows: side(after, 'after', result.added) },
		{ name: 'Removed rows', rows: side(before, 'before', result.removed) }
	];
	if (repeatedRows)
		sheets.push({
			name: 'Repeated keys',
			rows: [
				[...keys.map((column) => column.name), 'Rows before', 'Rows after'],
				...result.repeated.map((group): Cell[] => [...group.key, rowList(group.before, before), rowList(group.after, after)])
			]
		});
	if (result.unkeyed.before.length || result.unkeyed.after.length)
		sheets.push({
			name: 'No key',
			rows: [
				['Table', 'Row', ...columns.map((column) => column.name)],
				...side(before, 'before', result.unkeyed.before).slice(1).map((row) => ['Before', ...row]),
				...side(after, 'after', result.unkeyed.after).slice(1).map((row) => ['After', ...row])
			]
		});
	return sheets;
}

/** The same differences as one long table, a line for each cell, for filters and scripts. */
export function comparisonRows(before: SheetTable, after: SheetTable, result: Comparison, options: CompareOptions): Cell[][] {
	const { columns } = result;
	const keys = columns.filter((column) => options.keys.includes(column.key));
	const keyOf = (row: Cell[], at: 'before' | 'after') => keys.map((column) => cellText(row[column[at]])).join(' + ');
	const rows: Cell[][] = [['Change', 'Row before', 'Row after', 'Key', 'Column', 'Before', 'After']];
	for (const row of result.changed)
		for (const c of row.cells) {
			const left = before.rows[row.before]!;
			rows.push(['Changed', String(before.numbers[row.before]), String(after.numbers[row.after]), keyOf(left, 'before'), columns[c]!.name,
				cellText(left[columns[c]!.before]), cellText(after.rows[row.after]![columns[c]!.after])]);
		}
	const one = (change: string, table: SheetTable, at: 'before' | 'after', list: number[]) => {
		for (const i of list)
			for (const column of columns) {
				const text = column[at] < 0 ? '' : cellText(table.rows[i]![column[at]]);
				if (!text) continue;
				const number = String(table.numbers[i]);
				rows.push([change, at === 'before' ? number : '', at === 'after' ? number : '', keyOf(table.rows[i]!, at), column.name, at === 'before' ? text : '', at === 'after' ? text : '']);
			}
	};
	one('Added', after, 'after', result.added);
	one('Removed', before, 'before', result.removed);
	for (const group of result.repeated) {
		const key = group.key.join(' + ');
		for (const i of group.before) rows.push(['Repeated key', String(before.numbers[i]), '', key, '', '', '']);
		for (const i of group.after) rows.push(['Repeated key', '', String(after.numbers[i]), key, '', '', '']);
	}
	one('No key', before, 'before', result.unkeyed.before);
	one('No key', after, 'after', result.unkeyed.after);
	return rows;
}
