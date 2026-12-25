/** Spreadsheets for the merge, compare and split studios, and tables of contacts or events. */
import { ToolError, type TFile } from '@tiffin/core';
import {
	cellText,
	headerOf,
	headingText,
	loadXlsx,
	readBook,
	tableOf,
	wholeSheet,
	writeCsv,
	writeWorkbook,
	type Book,
	type BookLimits,
	type Cell,
	type SheetTable
} from '@tiffin/tools/lib/sheets';
import {
	applyChoices,
	checkMergeSize,
	collectSheets,
	combineChoices,
	matchColumns,
	mergeTables,
	unmatched,
	type ColumnChoices
} from '@tiffin/tools/lib/sheet-merge';
import {
	comparedColumns,
	comparisonRows,
	comparisonSheets,
	compareTables,
	suggestKey,
	type CompareOptions,
	type Comparison,
	type ReportNames
} from '@tiffin/tools/lib/sheet-compare';
import {
	partNames,
	partRows,
	splitRows,
	suggestColumn,
	typedTable,
	type SplitBy,
	type SplitPart
} from '@tiffin/tools/lib/sheet-split';
import { writeZip, zipjs } from '@tiffin/tools/lib/zip';
import type { WorkContext } from '../work.js';

export const rest = () => Promise.all([loadXlsx(), zipjs()]);

export interface SheetRef {
	/** The number its file was opened under. */
	book: number;
	sheet: number;
	/** The row with the headings, from 1. 0 when there are none. */
	header: number;
	/** Leave out the rows and columns that the sheet hides. */
	visible?: boolean;
	/** Repeat the numbers in merged cells on every row they cover. */
	repeat?: boolean;
}

export interface SheetInfo {
	name: string;
	hidden: boolean;
	header: number;
	headers: string[];
	/** Below the headings. */
	rows: number;
	/** Formulas saved without a result: their cells are blank. */
	uncalculated: number;
	/** Numbers too long to be stored exactly, and letters that were damaged. */
	rounded: number;
	damaged: number;
	/** Rows and columns that the sheet hides and that aren't blank. */
	hiddenRows: number;
	hiddenColumns: number;
	/** For each column, the merged cells with a number that belongs to more rows than the first. */
	mergedNumbers: number[];
	/** The first rows of the sheet, to choose the headings from. */
	top: string[];
}

export type TableFormat = 'xlsx' | 'csv';

const books = new Map<number, Book & { cells: number }>();
/** The last table made of each sheet, by its `book:sheet`, and how it was made. */
const tables = new Map<string, { how: string; table: SheetTable }>();

function sheetAt({ book, sheet }: Pick<SheetRef, 'book' | 'sheet'>) {
	const found = books.get(book)?.sheets[sheet];
	if (!found) throw new ToolError('This file is no longer open. Choose it again.');
	return found;
}

/** `group` is the column that a table is split by. It only matters where cells are merged. */
export function tableAt(ref: SheetRef, group?: number): SheetTable {
	const { header, visible, repeat } = ref;
	const sheet = sheetAt(ref);
	const key = `${ref.book}:${ref.sheet}`;
	const merged = sheet.merged?.length ? [!!repeat, group] : [];
	const how = JSON.stringify([header, !!visible, ...merged]);
	const known = tables.get(key);
	if (known?.how === how) return known.table;
	const table = tableOf(sheet, header, { visible, repeat, group });
	tables.set(key, { how, table });
	return table;
}
/** A list of people or events: a number in a merged cell is for every row it covers. */
export const listAt = (ref: SheetRef) => tableAt({ ...ref, repeat: true });

/** What a sheet holds when its headings are in the given row, or in the likeliest one. */
export function look(ref: Omit<SheetRef, 'header'> & { header?: number }): SheetInfo {
	const sheet = sheetAt(ref);
	const header = ref.header ?? headerOf(sheet, ref.visible);
	const { headers, rows, mergedNumbers = [] } = tableAt({ ...ref, header });
	return {
		name: sheet.name,
		hidden: sheet.hidden,
		header,
		headers,
		rows: rows.length,
		uncalculated: sheet.uncalculated,
		rounded: sheet.rounded ?? 0,
		damaged: sheet.damaged ?? 0,
		hiddenRows: sheet.hiddenRows?.size ?? 0,
		hiddenColumns: sheet.hiddenColumns?.size ?? 0,
		mergedNumbers,
		top: sheet.rows.slice(0, 30).map((row) =>
			row
				.map((cell) => headingText(cell).trim())
				.filter(Boolean)
				.slice(0, 6)
				.join(' · ')
				.slice(0, 120)
		)
	};
}

export function close({ id }: { id: number }): void {
	books.delete(id);
	// Both hold on to whole tables.
	compared = divided = undefined;
	for (const key of tables.keys()) if (key.startsWith(`${id}:`)) tables.delete(key);
}

export async function open({
	id,
	file,
	limits,
	visible
}: {
	id: number;
	file: TFile;
	limits: Omit<BookLimits, 'used'>;
	visible?: boolean;
}): Promise<SheetInfo[]> {
	close({ id });
	const used = [...books.values()].reduce((sum, book) => sum + book.cells, 0);
	const book = await readBook(file, { ...limits, used });
	const cells = book.sheets.reduce(
		(sum, sheet) => sheet.rows.reduce((n, row) => n + row.length, sum),
		0
	);
	books.set(id, { ...book, cells });
	return book.sheets.map((_, sheet) => look({ book: id, sheet, visible }));
}

const texts = (rows: readonly (readonly Cell[])[]) => rows.map((row) => row.map(cellText));

function write(
	name: string,
	rows: readonly (readonly Cell[])[],
	format: TableFormat,
	safe: boolean
): Promise<Blob> | Blob {
	return format === 'xlsx' ? writeWorkbook([{ name, rows }]) : writeCsv(rows, { safe });
}

// ── Merge ─────────────────────────────────────────────────────────

export type MergeSourceRef = SheetRef & { label: string };

export interface MergePlan {
	sources: MergeSourceRef[];
	choices: ColumnChoices;
	/** Heading of a column that says where each row came from, if it's wanted. */
	source?: string;
}

/** Matches the columns of all tables by name, and lists the ones that some tables don't have. */
export function match({ sources }: { sources: SheetRef[] }) {
	const columns = matchColumns(sources.map((source) => tableAt(source)));
	return unmatched(columns).map((column) => ({
		key: column.key,
		name: column.name,
		/** Positions of the tables that have it, and of those that don't. */
		has: column.at.flatMap((at, i) => (at < 0 ? [] : [i])),
		lacks: column.at.flatMap((at, i) => (at < 0 ? [i] : [])),
		into: combineChoices(columns, column)
			.slice(0, 50)
			.map(({ key, name }) => ({ key, name }))
	}));
}
export type OddColumn = ReturnType<typeof match>[number];

function planned({ sources, choices }: MergePlan) {
	const tabled = sources.map((source) => ({ label: source.label, table: tableAt(source) }));
	const columns = applyChoices(matchColumns(tabled.map(({ table }) => table)), choices);
	return { tabled, columns };
}

/** The first rows of each table as they'd be merged. */
export function preview({ each, ...plan }: MergePlan & { each: number }) {
	const { tabled, columns } = planned(plan);
	const some = tabled.map(({ label, table }) => ({
		label,
		table: { ...table, rows: table.rows.slice(0, each) }
	}));
	const { headers, rows } = mergeTables(some, columns, { source: plan.source });
	return {
		headers,
		rows: texts(rows),
		total: tabled.reduce((sum, { table }) => sum + table.rows.length, 0)
	};
}

export async function saveMerged({
	format,
	safe,
	cells,
	...plan
}: MergePlan & { format: TableFormat; safe: boolean; cells: number }) {
	const { tabled, columns } = planned(plan);
	checkMergeSize(tabled, columns.length + (plan.source === undefined ? 0 : 1), cells);
	const { headers, rows } = mergeTables(tabled, columns, {
		source: plan.source,
		types: format === 'xlsx'
	});
	return { blob: await write('Merged', [headers, ...rows], format, safe), rows: rows.length };
}

/** One workbook with a sheet for each source. */
export function saveTogether({ sources }: { sources: MergeSourceRef[] }): Promise<Blob> {
	return writeWorkbook(
		collectSheets(
			sources.map((source) => ({
				name: source.label,
				sheet: sheetAt(source),
				visible: source.visible
			}))
		)
	);
}

// ── Compare ───────────────────────────────────────────────────────

let compared:
	| { before: SheetTable; after: SheetTable; result: Comparison; options: CompareOptions }
	| undefined;

/** The columns both tables have, and the one that most likely identifies a row. */
export function pair({ before, after }: { before: SheetRef; after: SheetRef }) {
	const [left, right] = [tableAt(before), tableAt(after)];
	return { columns: comparedColumns(left, right), suggested: suggestKey(left, right) };
}

export function compare({
	before,
	after,
	options
}: {
	before: SheetRef;
	after: SheetRef;
	options: CompareOptions;
}) {
	const [left, right] = [tableAt(before), tableAt(after)];
	const result = compareTables(left, right, options);
	compared = { before: left, after: right, result, options };
	return {
		changed: result.changed.length,
		cells: result.changed.reduce((sum, row) => sum + row.cells.length, 0),
		added: result.added.length,
		removed: result.removed.length,
		unchanged: result.unchanged,
		repeated: result.repeated.length,
		unkeyed: result.unkeyed.before.length + result.unkeyed.after.length
	};
}
export type ComparisonCounts = ReturnType<typeof compare>;

const current = () => {
	if (!compared) throw new ToolError('Compare the tables first.');
	return compared;
};
const keysOf = ({ result, options }: ReturnType<typeof current>) =>
	result.columns.filter((column) => options.keys.includes(column.key));

/** Changed rows, a page at a time. Row numbers are the ones a spreadsheet shows. */
export function changes({ from, count }: { from: number; count: number }) {
	const all = current();
	const { before, after, result } = all;
	const keys = keysOf(all);
	return result.changed.slice(from, from + count).map((row) => {
		const [left, right] = [before.rows[row.before]!, after.rows[row.after]!];
		return {
			before: before.numbers[row.before]!,
			after: after.numbers[row.after]!,
			key: keys.map((column) => cellText(left[column.before])),
			cells: row.cells.map((c) => ({
				column: result.columns[c]!.name,
				before: cellText(left[result.columns[c]!.before]),
				after: cellText(right[result.columns[c]!.after])
			}))
		};
	});
}
export type ChangedRow = ReturnType<typeof changes>[number];

/** Rows that only one table has, or that have no key. The first column says where each one is. */
export function rowsOf({
	kind,
	from,
	count
}: {
	kind: 'added' | 'removed' | 'unkeyed';
	from: number;
	count: number;
}) {
	const { before, after, result } = current();
	const columns = result.columns.map((column) => column.name);
	const list = (side: 'before' | 'after', rows: number[]) =>
		rows.map((i) => {
			const table = side === 'before' ? before : after;
			return {
				side,
				number: table.numbers[i]!,
				cells: result.columns.map((column) =>
					column[side] < 0 ? '' : cellText(table.rows[i]![column[side]])
				)
			};
		});
	const { unkeyed } = result;
	const rows =
		kind === 'added'
			? list('after', result.added.slice(from, from + count))
			: kind === 'removed'
				? list('before', result.removed.slice(from, from + count))
				: [...list('before', unkeyed.before), ...list('after', unkeyed.after)].slice(
						from,
						from + count
					);
	return { columns, rows };
}

export function repeats({ from, count }: { from: number; count: number }) {
	const { before, after, result } = current();
	return result.repeated.slice(from, from + count).map((group) => ({
		key: group.key,
		before: group.before.map((i) => before.numbers[i]!),
		after: group.after.map((i) => after.numbers[i]!)
	}));
}
export type RepeatedKey = ReturnType<typeof repeats>[number];

export function saveComparison({
	format,
	names,
	safe
}: {
	format: TableFormat;
	names: ReportNames;
	safe: boolean;
}): Promise<Blob> | Blob {
	const { before, after, result, options } = current();
	return format === 'xlsx'
		? writeWorkbook(comparisonSheets(before, after, result, options, names))
		: writeCsv(comparisonRows(before, after, result, options), { safe });
}

// ── Split ─────────────────────────────────────────────────────────

export interface SplitRequest {
	from: SheetRef;
	by: SplitBy | { by: 'sheet'; sheets: number[] };
	/** Start of every file name. */
	base: string;
	format: TableFormat;
	/** Repeat the headings in every part. */
	header: boolean;
	safe: boolean;
}

/** The last split. Another file name or format doesn't change which rows go where. */
let divided: { table: SheetTable; key: string; parts: SplitPart[] } | undefined;

function divide(table: SheetTable, by: SplitBy): SplitPart[] {
	const key = JSON.stringify(by);
	if (divided?.table !== table || divided.key !== key)
		divided = { table, key, parts: splitRows(table, by) };
	return divided.parts;
}

export const suggest = (from: SheetRef) => suggestColumn(tableAt(from));

/** The files a split makes, each with the rows it will have. Making one takes time, so none is made yet. */
function parts({ from, by, base, format, header }: SplitRequest) {
	if (by.by === 'sheet') {
		if (!by.sheets.length) throw new ToolError('Choose at least one sheet.');
		const sheets = by.sheets.map((sheet) => sheetAt({ book: from.book, sheet }));
		const names = partNames(
			base,
			sheets.map((sheet) => sheet.name),
			format
		);
		const { visible } = from;
		return sheets.map((sheet, i) => ({
			name: names[i]!,
			label: sheet.name,
			rows: sheet.rows.length - (visible ? (sheet.hiddenRows?.size ?? 0) : 0),
			make: () => wholeSheet(sheet, { visible, types: format === 'xlsx' })
		}));
	}
	const table = tableAt(from, by.by === 'column' ? by.column : undefined);
	const found = divide(table, by);
	const names = partNames(
		base,
		found.map((part) => part.label),
		format
	);
	let typed: SheetTable | undefined;
	return found.map((part, i) => ({
		name: names[i]!,
		label: part.label,
		rows: part.rows.length,
		make: () => {
			typed ??= format === 'xlsx' ? typedTable(table) : table;
			return {
				name: by.by === 'column' ? part.label || 'Blank' : sheetAt(from).name,
				rows: partRows(typed, part, header && table.header > 0)
			};
		}
	}));
}

export const split = (request: SplitRequest) =>
	parts(request).map(({ name, label, rows }) => ({ name, label, rows }));

export async function savePart({ index, ...request }: SplitRequest & { index: number }) {
	const part = parts(request)[index]!;
	const { name, rows } = part.make();
	return { name: part.name, blob: await write(name, rows, request.format, request.safe) };
}

export async function saveParts(request: SplitRequest, ctx: WorkContext): Promise<Blob> {
	const files: TFile[] = [];
	const all = parts(request);
	for (const part of all) {
		ctx.progress(files.length / all.length);
		const { name, rows } = part.make();
		const blob = await write(name, rows, request.format, request.safe);
		files.push({ name: part.name, type: blob.type, blob });
	}
	return writeZip(files, { level: request.format === 'xlsx' ? 'store' : 'auto' });
}
