/** Merge spreadsheets: several tables into one by matching column names, or into one workbook. */
import { phrase, ToolError } from '@tiffin/core';
import { columnKeys, typeColumns, type Cell, type Sheet, type SheetOutput, type SheetTable } from './sheets';

export interface MergeSource {
	/** What the source column says, e.g. "march.xlsx – Sales". */
	label: string;
	table: SheetTable;
}

export interface MergeColumn {
	key: string;
	/** As the first table that has it spells it. */
	name: string;
	/** Its position in each source, or -1 where it's missing. */
	at: number[];
}

/** Every column of every source, matched by name, in the order they first appear. */
export function matchColumns(tables: readonly Pick<SheetTable, 'headers'>[], exact = false): MergeColumn[] {
	const columns = new Map<string, MergeColumn>();
	tables.forEach(({ headers }, source) => {
		columnKeys(headers, exact).forEach((key, i) => {
			let column = columns.get(key);
			if (!column) columns.set(key, (column = { key, name: headers[i]!, at: tables.map(() => -1) }));
			column.at[source] = i;
		});
	});
	return [...columns.values()];
}

/** Columns that at least one source doesn't have. */
export const unmatched = (columns: readonly MergeColumn[]) => columns.filter((column) => column.at.includes(-1));

/** Two columns can share one only if no source has both: one would overwrite the other. */
export const canCombine = (a: MergeColumn, b: MergeColumn) => a.key !== b.key && a.at.every((at, i) => at < 0 || b.at[i]! < 0);

/** Unmatched columns this one could be put in, likeliest first (Email → E-mail address). */
export function combineChoices(columns: readonly MergeColumn[], column: MergeColumn): MergeColumn[] {
	const pairs = (key: string) => new Set(Array.from(key.replace(/^=/, '')).map((ch, i, all) => ch + (all[i + 1] ?? '')));
	const own = pairs(column.key);
	const score = (other: MergeColumn) => {
		const theirs = pairs(other.key);
		let shared = 0;
		for (const pair of own) if (theirs.has(pair)) shared++;
		return (2 * shared) / (own.size + theirs.size);
	};
	return columns.filter((other) => canCombine(column, other)).map((other) => ({ other, score: score(other) }))
		.sort((a, b) => b.score - a.score).map(({ other }) => other);
}

/** A person's decision about an unmatched column: put it in another one, or leave it out (null). */
export type ColumnChoices = Record<string, string | null>;

export function applyChoices(columns: readonly MergeColumn[], choices: ColumnChoices): MergeColumn[] {
	const byKey = new Map(columns.map((column) => [column.key, { ...column, at: [...column.at] }]));
	for (const [key, target] of Object.entries(choices)) {
		const column = byKey.get(key);
		if (!column) continue;
		if (target !== null) {
			const into = byKey.get(target);
			if (!into || !canCombine(column, into)) throw new ToolError('Two of these columns can’t be combined, because one table has both. Keep them separate.');
			column.at.forEach((at, i) => {
				if (at >= 0) into.at[i] = at;
			});
		}
		byKey.delete(key);
	}
	return [...byKey.values()];
}

/** A name no column uses yet, so adding a source column never hides one of theirs. */
export function freeName(wanted: string, headers: readonly string[]): string {
	const taken = new Set(headers.map((h) => h.toLowerCase()));
	let name = wanted;
	for (let n = 2; taken.has(name.toLowerCase()); n++) name = `${wanted} ${n}`;
	return name;
}

export interface Merged {
	headers: string[];
	/** Without the headings. */
	rows: Cell[][];
}

export function mergeTables(sources: readonly MergeSource[], columns: readonly MergeColumn[], options: { source?: string; types?: boolean } = {}): Merged {
	if (!columns.length) throw new ToolError('Keep at least one column.');
	const headers = columns.map((column) => column.name);
	const label = options.source === undefined ? undefined : freeName(options.source.trim() || 'Source', headers);
	const rows: Cell[][] = [];
	sources.forEach(({ table, label: from }, source) => {
		const at = columns.map((column) => column.at[source]!);
		for (const row of options.types && table.untyped ? typeColumns(table.rows) : table.rows) {
			const out: Cell[] = at.map((i) => (i < 0 ? '' : (row[i] ?? '')));
			if (label !== undefined) out.unshift(from);
			rows.push(out);
		}
	});
	return { headers: label === undefined ? headers : [label, ...headers], rows };
}

/** How each source is named in the source column and as a sheet: only as much as tells them apart. */
export function sourceLabels(sources: readonly { file: string; sheet: string; sheets: number }[]): string[] {
	return sources.map(({ file, sheet, sheets }) => (sheets > 1 ? `${file} – ${sheet}` : file));
}

/** One workbook, a sheet for each source, rows as they were. */
export function collectSheets(sources: readonly { name: string; sheet: Sheet }[]): SheetOutput[] {
	return sources.map(({ name, sheet }) => ({ name, rows: sheet.untyped ? typeColumns(sheet.rows) : sheet.rows }));
}

export function checkMergeSize(sources: readonly MergeSource[], columns: number, maxCells: number): void {
	const cells = sources.reduce((sum, source) => sum + source.table.rows.length, 0) * columns;
	if (cells > maxCells)
		throw new ToolError(
			phrase('The merged table would have {count} cells. This device can make one with up to {limit}.', { count: cells.toLocaleString('en-US'), limit: maxCells.toLocaleString('en-US') }),
			'Merge fewer files at a time, or leave out columns you don’t need.'
		);
}
