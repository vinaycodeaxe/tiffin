/**
 * Spreadsheets for the tools that merge, compare and split them. Every cell keeps the text that identifies it
 * (IDs with their zeros, long numbers in full, dates as YYYY-MM-DD) next to its typed value, so matching and
 * CSV use one form and Excel files get real numbers and dates back.
 */
import { extOf, phrase, ToolError, type TFile } from '@tiffin/core';
import Papa from 'papaparse';
import { decodeText, sniffCsv } from './office-csv';
import { checkXml, counter, markupText, readXls, tooWide, unpack, unreadable, webTables, type Merged, type Parts, type Room, type SheetFacts } from './sheet-files';
import { MAX_SHEET_BYTES, MAX_SHEET_CELLS, MAX_SHEET_COLUMNS, MAX_SHEET_ROWS } from './sheet-limits';
import { safeCell } from './formula-guard';

export type Cell = string | TypedCell;
export interface TypedCell {
	v: number | boolean;
	/** What the cell says, without Excel's rounding: '00042', '2025-03-15', '1234567890123456'. */
	t: string;
	/** Its Excel number format, unless General. */
	z?: string;
	/** How it's shown, if that's different: 'Jan-25'. Only for dates without a day or a year, and in the rows near the top, for headings. */
	w?: string;
}

export interface Sheet {
	name: string;
	hidden: boolean;
	/** Row 1 of the sheet first, blank rows included, so an index is always a row number. */
	rows: Cell[][];
	/** Formulas the file has no saved result for. Their cells are blank. */
	uncalculated: number;
	/** Whole numbers with more digits than a spreadsheet can store, so the last ones are lost. */
	rounded?: number;
	/** Letters that were cut or damaged in a text file. They read as �. */
	damaged?: number;
	/** From CSV or a web page, where 42 and 0042 are both just text. See typeColumns(). */
	untyped?: true;
	/** Rows and columns that the file hides and that aren't blank, by position from 0. */
	hiddenRows?: ReadonlySet<number>;
	hiddenColumns?: ReadonlySet<number>;
	merged?: readonly Merged[];
}

export interface Book {
	name: string;
	sheets: Sheet[];
}

export interface SheetTable {
	/** A name for each column, all different. */
	headers: string[];
	/** The headings as the sheet has them. */
	heading: Cell[];
	/** Rows with at least one filled cell. They end at their last one, so that one wide row doesn't widen the rest. */
	rows: Cell[][];
	/** For each column, how many merged cells in it have a number that belongs to more rows than the first. */
	mergedNumbers?: number[];
	/** The sheet's row number (from 1) of each row. */
	numbers: number[];
	/** The row number of the headings, 0 when there are none. */
	header: number;
	untyped?: true;
}

export const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const MAX_CSV = 500 * 1024 * 1024;
const EXCEL_TEXT = 32_767;
/** Rows that can hold the headings. */
const TOP = 100;

export const cellText = (cell: Cell | undefined): string => (cell === undefined ? '' : typeof cell === 'string' ? cell : cell.t);
export const headingText = (cell: Cell | undefined): string => (typeof cell === 'object' && cell.w) || cellText(cell);
const asHeadings = (row: readonly Cell[]): Cell[] => row.map((cell) => (typeof cell === 'string' ? cell : { ...cell, t: headingText(cell) }));

type Xlsx = typeof import('xlsx');
/** Reads and writes Excel and ODS files. CSV does without it. */
export const loadXlsx = (): Promise<Xlsx> => import('xlsx');
type Format = (value: number, format: string, date1904: boolean) => string;

const bare = (format: string) => format.split(';')[0]!.replace(/"[^"]*"|\\.|_.|\*.|\[(?!h+\]|m+\]|s+\])[^[\]]*\]/gi, '');

/** Excel shows 11 digits of a number and keeps 15. Whole numbers are exact, so print every digit of those. */
export const numberText = (value: number): string => String(Number.isInteger(value) ? value : Number(value.toPrecision(15)));

const two = (n: number) => String(n).padStart(2, '0');
/** Hours, minutes, and seconds as far as there are any, down to thousandths: the most that Excel shows. */
const clock = (hours: string, minutes: number, ms: number) =>
	`${hours}:${two(minutes)}${ms ? `:${two(Math.floor(ms / 1000))}${ms % 1000 ? `.${String(ms % 1000).padStart(3, '0').replace(/0+$/, '')}` : ''}` : ''}`;

/** What a number says in its format, also when it's a heading, and whether the format has a date in it, or only a part of one. */
function formatter(XLSX: Xlsx): { text: Format; heading: Format; isDay: (format: string) => boolean; isPart: (format: string) => boolean } {
	const kinds = new Map<string, 'plain' | 'code' | 'date' | 'datetime' | 'time' | 'elapsed'>();
	const kindOf = (format: string) => {
		let kind = kinds.get(format);
		if (!kind) {
			const shown = bare(format);
			if (XLSX.SSF.is_date(format)) {
				const date = /[yd]|mmm/i.test(shown);
				kind = /\[/.test(shown) ? 'elapsed' : date ? (/[hs]/i.test(shown) ? 'datetime' : 'date') : 'time';
			} else {
				// 00000 or 000-00-0000: a code whose zeros matter, not an amount.
				const whole = shown.split('.')[0]!;
				kind = (whole.match(/0/g)?.length ?? 0) > 1 && !/[#?,%e]/i.test(whole) ? 'code' : 'plain';
			}
			kinds.set(format, kind);
		}
		return kind;
	};
	const display: Format = (value, format, date1904) => {
		try {
			return XLSX.SSF.format(format, value, { date1904 }).trim();
		} catch {
			return '';
		}
	};
	const elapsed = (value: number, format: string) => {
		// Past the last day that Excel knows, it shows nothing either.
		if (value > 2_958_465) return numberText(value);
		const ms = Math.round(value * 86_400_000);
		const seconds = /s+\]?(?:\.(0+))?/i.exec(bare(format));
		const smallest = seconds ? 1000 / 10 ** (seconds[1]?.length ?? 0) : /m/i.test(bare(format)) ? 60_000 : 3_600_000;
		// As Excel shows it, unless that leaves something out.
		return (ms % smallest === 0 && display(value, format, false)) || clock(String(Math.floor(ms / 3_600_000)), Math.floor(ms / 60_000) % 60, ms % 60_000);
	};
	const isDay = (format: string) => kindOf(format).startsWith('date');
	const parts = new Map<string, boolean>();
	const isPart = (format: string) => {
		let part = parts.get(format);
		if (part === undefined) parts.set(format, (part = isDay(format) && !(/y/i.test(bare(format)) && /d/i.test(bare(format)))));
		return part;
	};
	const text: Format = (value, format, date1904) => {
		const kind = kindOf(format);
		if (kind === 'plain') return numberText(value);
		if (kind === 'code') return display(value, format, date1904) || numberText(value);
		if (kind === 'elapsed' && value >= 0) return elapsed(value, format);
		// Workbooks that count from 1904 can have negative times, which SheetJS leaves blank.
		if (value < 0 && !isDay(format)) return `-${elapsed(-value, kind === 'elapsed' ? format : '[h]:mm')}`;
		const d = XLSX.SSF.parse_date_code(value, { date1904 }) as { y: number; m: number; d: number; H: number; M: number; S: number; u: number } | null;
		if (!d) return numberText(value);
		const date = `${String(d.y).padStart(4, '0')}-${two(d.m)}-${two(d.d)}`;
		const time = clock(two(d.H), d.M, d.S * 1000 + Math.min(999, Math.round(d.u * 1000)));
		return kind === 'date' ? date : kind === 'time' ? time : `${date} ${time}`;
	};
	/** As Excel shows it: Jan-25 for the first of January. But whole dates depend on the computer they're shown on. */
	const heading: Format = (value, format, date1904) => (isDay(format) && !isPart(format) ? '' : display(value, format, date1904));
	return { text, heading, isDay, isPart };
}

interface RawCell {
	t: string;
	v?: string | number | boolean | Date;
	z?: string | number;
	f?: string;
}

const tooTall = (name: string, rows: number, advice?: string) =>
	new ToolError(phrase('“{name}” has {count} rows. An Excel sheet holds 1,048,576.', { name, count: rows.toLocaleString('en-US') }), advice);

const ERRORS: Record<number, string> = { 0: '#NULL!', 7: '#DIV/0!', 15: '#VALUE!', 23: '#REF!', 29: '#NAME?', 36: '#NUM!', 42: '#N/A' };

/** Shared by all blank rows: a stray cell at the end of a sheet can leave a million of them above it. */
const NOTHING: Cell[] = [];
const isBlank = (cell: Cell | undefined) => !cellText(cell).trim();

/** Which of `size` rows or columns are hidden and hold something, by SheetJS's list or by the file's own. */
function hiddenOf(size: number, blank: (at: number) => boolean, list: ({ hidden?: boolean } | undefined)[] = [], own: SheetFacts['rows'] = []): Set<number> {
	const found = new Set<number>();
	const add = (at: number) => {
		if (!blank(at)) found.add(at);
	};
	for (let at = 0; at < Math.min(list.length, size); at++) if (list[at]?.hidden) add(at);
	for (const [from, length] of own) for (let at = from; at < Math.min(from + length, size); at++) add(at);
	return found;
}

/** SheetJS exports this too, though its types don't say so: what read() does once a ZIP is unpacked. */
type WithParts = Xlsx & { parse_zip(parts: Parts, options: import('xlsx').ParsingOptions): import('xlsx').WorkBook };

/** Excel and OpenDocument files, and the XML that Excel wrote in 2003, which comes as text. */
async function readWorkbook(content: Uint8Array | string, room: Room): Promise<Sheet[]> {
	const { name } = room;
	const zip = content[0] === 0x50 && content[1] === 0x4b ? unpack(content as Uint8Array, room) : undefined;
	const XLSX = (await loadXlsx()) as WithParts;
	let facts: SheetFacts[] = zip?.facts ?? [];
	let book: import('xlsx').WorkBook;
	try {
		// .xls and .xlsb files have a result for every formula.
		const formulas = zip ? !zip.parts.FullPaths.some((part) => part.endsWith('.bin')) : typeof content === 'string';
		// sheetStubs: without it, formulas saved without a result vanish without a trace.
		// cellStyles: without it, SheetJS doesn't say which rows and columns are hidden.
		// raw: text stays text, so 007 keeps its zeros.
		const options = { cellNF: true, cellText: false, cellFormula: formulas, cellHTML: false, dense: true, nodim: true, raw: true, sheetStubs: formulas, cellStyles: !!zip };
		if (zip) book = XLSX.parse_zip(zip.parts, options);
		else if (typeof content === 'string') book = XLSX.read(content, { ...options, type: 'string' });
		else {
			const file = content[0] === 0xd0 ? XLSX.CFB.read(content, { type: 'array' }) : undefined;
			const stream = file ? (XLSX.CFB.find(file, '/Workbook') ?? XLSX.CFB.find(file, '/Book'))?.content : content;
			if (stream) facts = readXls(stream, room);
			book = XLSX.read(content, { ...options, type: 'array' });
		}
	} catch (error) {
		if (error instanceof ToolError) throw error;
		// SheetJS also blames encryption for damaged ZIPs. A protected workbook is never one.
		if (!zip && /password|encrypt/i.test((error as Error).message))
			throw new ToolError(phrase('“{name}” is protected with a password.', { name }), 'Open it in Excel or LibreOffice, save a copy without the password and choose that.');
		throw unreadable(name);
	}
	const { text, heading, isDay, isPart } = formatter(XLSX);
	const date1904 = !!book.Workbook?.WBProps?.date1904;
	const count = counter(room);
	let height = 0;
	const sheets = book.SheetNames.flatMap((sheetName, index): Sheet[] => {
		const sheet = book.Sheets[sheetName];
		// Charts, macros and dialogs are listed as sheets too.
		if (!sheet || (sheet['!type'] && sheet['!type'] !== 'sheet')) return [];
		const data = ((sheet as unknown as { '!data'?: (RawCell | undefined)[][] })['!data'] ?? []);
		height += data.length;
		if (data.length > MAX_SHEET_ROWS || height > MAX_SHEET_ROWS * 10) throw tooTall(name, height);
		let uncalculated = 0;
		let rounded = 0;
		const rows: Cell[][] = [];
		for (let r = 0; r < data.length; r++) {
			const source = data[r];
			if (!source) {
				rows.push(NOTHING);
				continue;
			}
			if (source.length > MAX_SHEET_COLUMNS) throw tooWide(name, source.length);
			const row: Cell[] = [];
			for (let c = 0; c < source.length; c++) {
				const cell = source[c];
				let value: Cell = '';
				if (cell) {
					if (cell.f && (cell.t === 'z' || cell.v === undefined)) uncalculated++;
					else if (cell.t === 'n' && typeof cell.v === 'number') {
						const z = typeof cell.z === 'string' && cell.z !== 'General' ? cell.z : undefined;
						if (Math.abs(cell.v) > Number.MAX_SAFE_INTEGER && Math.abs(cell.v) < 1e21) rounded++;
						value = { v: cell.v, t: z ? text(cell.v, z, date1904) : numberText(cell.v) };
						if (z) {
							value.z = z;
							// Copies go into a workbook that counts days from 1900. Hours don't count from anywhere.
							if (date1904 && isDay(z)) value.v = cell.v + 1462;
							if (r < TOP || isPart(z)) value.w = heading(cell.v, z, date1904);
						}
					} else if (cell.t === 'b') value = { v: !!cell.v, t: cell.v ? 'TRUE' : 'FALSE' };
					else if (cell.t === 'e') value = ERRORS[Number(cell.v)] ?? '#N/A';
					else if (cell.v instanceof Date) value = Number.isNaN(cell.v.getTime()) ? '' : cell.v.toISOString().slice(0, 19).replace('T', ' ').replace(' 00:00:00', '');
					else if (cell.v !== undefined && cell.t !== 'z') value = String(cell.v);
				}
				row.push(value);
			}
			while (row.length && cellText(row.at(-1)) === '') row.pop();
			count(row.length);
			rows.push(row);
		}
		while (rows.length && !rows.at(-1)!.length) rows.pop();
		delete book.Sheets[sheetName];
		const width = rows.reduce((most, row) => Math.max(most, row.length), 0);
		return [{
			name: sheetName,
			hidden: !!book.Workbook?.Sheets?.[index]?.Hidden || !!facts[index]?.hidden,
			rows,
			uncalculated: facts[index]?.uncalculated ?? uncalculated,
			rounded,
			hiddenRows: hiddenOf(rows.length, (r) => rows[r]!.every(isBlank), sheet['!rows'], facts[index]?.rows),
			hiddenColumns: hiddenOf(width, (c) => rows.every((row) => isBlank(row[c])), sheet['!cols'], facts[index]?.columns),
			merged: (sheet['!merges'] ?? []).flatMap(({ s, e }) => (e.r > s.r ? [{ column: s.c, from: s.r, to: Math.min(e.r, rows.length - 1) }] : []))
		}];
	});
	if (!sheets.length) throw unreadable(name);
	return sheets;
}

/** Many "Excel" downloads from websites are really a web page or an XML file with a table in it. */
async function readMarkup(bytes: Uint8Array, room: Room): Promise<Sheet[]> {
	const { text, damaged } = markupText(bytes);
	const start = text.slice(0, 4096);
	if (/<(?:\w+:)?Workbook[\s>]/.test(start)) {
		checkXml(text, room);
		return (await readWorkbook(text.trimStart(), room)).map((sheet) => ({ ...sheet, damaged }));
	}
	// An OpenDocument file in one piece (.fods) isn't a web page either.
	if (/<(?:\w+:)?document[\s>]/.test(start) || !/<table/i.test(text)) throw unreadable(room.name);
	const tables = webTables(text, room).filter(({ rows }) => rows.some((row) => row.length));
	return tables.map((table, i) => ({ name: `Sheet${i + 1}`, hidden: false, uncalculated: 0, damaged, untyped: true, ...table }));
}

function decodeTable(name: string, bytes: Uint8Array): { text: string; damaged: number } {
	const { text, damaged } = decodeText(bytes);
	const head = text.slice(0, 4096);
	if (head.startsWith('%PDF-') || text.includes('\0') || (head.match(/[\x01-\x08\x0e-\x1f]/g)?.length ?? 0) > head.length / 50) throw unreadable(name);
	return { text, damaged };
}

function readDelimited(bytes: Uint8Array, room: Room): Sheet[] {
	const { name } = room;
	const { text, damaged } = decodeTable(name, bytes);
	const { separator } = sniffCsv(bytes, name);
	const count = counter(room);
	const rows: string[][] = [];
	/** Cells in the row before this one, blank ones at the end included. */
	let usual = 0;
	// One kind of line ending: Papa goes by the first it sees, and files often mix them.
	Papa.parse<string[]>(text.replace(/\r\n?/g, '\n'), {
		delimiter: String.fromCharCode(separator),
		newline: '\n',
		step: ({ data, errors }) => {
			// A stray quotation mark can swallow the cells or the rows after it. Say so instead of losing them quietly.
			// Inside a quoted cell it does no harm: "Pipe 5" long" leaves the row with as many cells as the others.
			if (errors.some(({ code }) => code === 'MissingQuotes') || (errors.length && (data.length !== usual || data.some((cell) => cell.includes('"') && cell.includes('\n')))))
				throw new ToolError(
					phrase('“{name}” has a quotation mark that never closes, starting near row {row}.', { name, row: rows.length + 1 }),
					'Fix the quotes first. CSV validator shows where they are.'
				);
			if (data.length > 1 || data[0]) usual = data.length;
			while (data.length && data.at(-1) === '') data.pop();
			if (data.length > MAX_SHEET_COLUMNS) throw tooWide(name, data.length);
			count(Math.max(1, data.length));
			rows.push(data);
		}
	});
	while (rows.length && !rows.at(-1)!.length) rows.pop();
	return [{ name: name.replace(/\.[^.]+$/, ''), hidden: false, rows, uncalculated: 0, damaged, untyped: true }];
}

export interface BookLimits {
	bytes?: number;
	/** For everything open at once. `used` is what other books take. */
	cells?: number;
	used?: number;
}

/** Excel (.xlsx, .xlsm, .xlsb, .xls), OpenDocument (.ods), CSV and TSV, told apart by content. */
export async function readBook(file: TFile, limits: BookLimits = {}): Promise<Book> {
	const { name, blob } = file;
	const maxBytes = limits.bytes ?? MAX_SHEET_BYTES;
	if (blob.size > maxBytes)
		throw new ToolError(phrase('“{name}” is larger than {count} MB, the most this device can open here.', { name, count: Math.round(maxBytes / 1048576) }));
	if (!blob.size) throw new ToolError(phrase('“{name}” is empty.', { name }));
	const room: Room = { name, cells: limits.cells ?? MAX_SHEET_CELLS, used: limits.used ?? 0, bytes: maxBytes * 10 };
	const bytes = new Uint8Array(await blob.arrayBuffer());
	// A CSV can start with a name such as “PK Sharma”: the first two letters of a ZIP file.
	// The oldest .xls files start with a tab too, but no text has the character after it.
	const binary = (bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 3) || (bytes[0] === 0xd0 && bytes[1] === 0xcf) || (extOf(name) === 'xls' && bytes[0] === 0x09 && bytes[1]! < 9);
	const markup = /^\s*<(?:\?xml|!--|!doctype|html|table|meta|head|body|style|div)/i.test(decodeText(bytes.subarray(0, 512), true).text);
	const sheets = binary ? await readWorkbook(bytes, room) : markup ? await readMarkup(bytes, room) : readDelimited(bytes, room);
	if (sheets.every((sheet) => !sheet.rows.length)) throw new ToolError(phrase('“{name}” has no data in it.', { name }));
	return { name, sheets };
}

type SomeSheet = Pick<Sheet, 'rows'> & Partial<Sheet>;

/** The first row that looks like headings: titles and notes above a table usually fill a single cell. */
export function findHeader(rows: readonly Cell[][], { hiddenRows, hiddenColumns }: Partial<Sheet> = {}): number {
	const filled = (r: number) => (hiddenRows?.has(r) ? 0 : rows[r]!.reduce((n, cell, c) => n + (isBlank(cell) || hiddenColumns?.has(c) ? 0 : 1), 0));
	const first = rows.findIndex((_, r) => filled(r) > 0);
	// Every row is hidden.
	if (first < 0) return hiddenRows?.size ? findHeader(rows) : 0;
	const near = Array.from({ length: Math.min(50, rows.length - first) }, (_, i) => filled(first + i));
	const widest = Math.max(...near);
	return first + 1 + (widest < 2 ? 0 : near.findIndex((n) => n >= Math.max(2, widest / 2)));
}

/** Not a hidden row, even if those are kept: above the headings, one often holds other names for the same columns. */
export const headerOf = (sheet: SomeSheet, visible?: boolean): number => findHeader(sheet.rows, visible ? sheet : { hiddenRows: sheet.hiddenRows });

export interface TableOptions {
	/** Leave out the rows and columns that the sheet hides. */
	visible?: boolean;
	/** Repeat the numbers in merged cells too, not only the texts. */
	repeat?: boolean;
	/** The column that says where a row belongs, by its position in the table. */
	group?: number;
}

const put = (row: Cell[], at: number, value: Cell) => {
	while (row.length < at) row.push('');
	row[at] = value;
};

const AMOUNT = /^(?!0\d)[(+-]?\s*(?:(?:\p{Sc}|rs\.?|inr|usd|eur|gbp)\s*)?-?\d+(?:,\d+)*(?:\.\d+)?\s*(?:[)%\p{Sc}]|\/-)*$/iu;
/** A number, or one written out: "₹ 1,250.00", "Rs. 900/-". Not a date, or a code such as INV-1 or 0042. */
const isAmount = (cell: Cell) => (typeof cell === 'string' ? AMOUNT.test(cell.trim()) : typeof cell.v === 'number' && !/^\d{4}-\d\d-/.test(cell.t));

/** Merged cells keep their value in the first one only. What says "Pune" beside three rows says so for each of them. */
function fillDown(sheet: Pick<Sheet, 'rows' | 'merged'>, table: SheetTable, columns: readonly number[], { repeat, group }: TableOptions): void {
	if (!sheet.merged?.length) return;
	const { heading, rows, header } = table;
	const numbers = (table.mergedNumbers = columns.map(() => 0));
	const places = new Map(table.numbers.map((number, i) => [number - 1, i]));
	for (const { column, from, to } of sheet.merged) {
		const at = columns.indexOf(column);
		const value = sheet.rows[from]?.[column];
		if (at < 0 || value === undefined || isBlank(value)) continue;
		if (from < header) {
			// A heading can be merged with the row above it.
			if (from < header - 1 && to >= header - 1 && isBlank(heading[at])) put(heading, at, value);
			continue;
		}
		let below = Array.from({ length: Math.min(to, sheet.rows.length - 1) - from }, (_, i) => places.get(from + 1 + i)).filter((place) => place !== undefined && isBlank(rows[place]![at])) as number[];
		if (isAmount(value)) {
			// Its own row can be hidden and left out. Then the next one has it.
			const first = places.has(from) ? 0 : 1;
			if (below.length > first) numbers[at]!++;
			// A bill's total beside its items is theirs together. Repeated, it would add up to more than it is.
			if (!repeat && at !== group) below = below.slice(0, first);
		}
		for (const place of below) {
			rows[place] = [...rows[place]!];
			put(rows[place]!, at, value);
		}
	}
}

/** A sheet as named columns. `header` is a row number from 1; leave it out to find the headings. */
export function tableOf(sheet: SomeSheet, header?: number, options: TableOptions = {}): SheetTable {
	const { visible } = options;
	header ??= headerOf(sheet, visible);
	const hiddenColumns = visible ? sheet.hiddenColumns : undefined;
	const hiddenRows = visible ? sheet.hiddenRows : undefined;
	/** Whether each column has a heading or a value. A stray cell far to the right doesn't bring the blank ones before it. */
	const used: boolean[] = [];
	const fills = (row: readonly Cell[]) => {
		let any = false;
		for (let c = 0; c < row.length; c++) {
			if (isBlank(row[c]) || hiddenColumns?.has(c)) continue;
			used[c] = true;
			any = true;
		}
		return any;
	};
	const above = asHeadings(sheet.rows[header - 1] ?? []);
	fills(above);
	const numbers: number[] = [];
	for (let r = header; r < sheet.rows.length; r++) if (!hiddenRows?.has(r) && fills(sheet.rows[r]!)) numbers.push(r + 1);
	const columns = [...used.keys()].filter((c) => used[c]);
	const pick = (row: Cell[]) => (columns.length === used.length && row.length <= used.length ? row : columns.filter((c) => c < row.length).map((c) => row[c]!));
	const table: SheetTable = {
		headers: [],
		heading: pick(above),
		rows: numbers.map((number) => pick(sheet.rows[number - 1]!)),
		numbers,
		header,
		...(sheet.untyped ? { untyped: true as const } : {})
	};
	fillDown(sheet, table, columns, options);
	const taken = new Set<string>();
	table.headers = columns.map((c, i) => {
		const base = cellText(table.heading[i]).trim().replace(/\s+/g, ' ') || `Column ${c + 1}`;
		let name = base;
		for (let n = 2; taken.has(name.toLowerCase()); n++) name = `${base} ${n}`;
		taken.add(name.toLowerCase());
		return name;
	});
	return table;
}

/** The same for 'Order ID', 'order_id' and 'ORDER-ID'. Symbols count: 'Amount ($)' isn't 'Amount (₹)'. */
const looseKey = (heading: string) =>
	heading.toLowerCase()
		.replace(/[\s_\p{Cf}]+/gu, ' ').trim()
		// A hyphen between words joins them. One before a number or at the end may be a minus.
		.replace(/ \p{Pd} |(?<=[\p{L}\p{M}\p{N}])\p{Pd}(?=[\p{L}\p{N}])/gu, ' ')
		// 1-5 isn't 15.
		.replace(/(?<!\p{N}) | (?!\p{N})/gu, '');

/** What identifies each column. Names that differ only in capitals, spaces, underscores and hyphens are one, unless `exact`. */
export function columnKeys(headers: readonly string[], exact = false): string[] {
	const plain = headers.map((h) => h.normalize('NFC').trim());
	const keys = exact ? plain : plain.map((h) => looseKey(h) || h);
	const times = new Map<string, number>();
	for (const key of keys) times.set(key, (times.get(key) ?? 0) + 1);
	const taken = new Set<string>();
	return keys.map((key, i) => {
		// Two columns of one table never become one: 'Order ID' and 'order_id' in the same table keep their full names.
		const own = times.get(key)! > 1 ? `=${plain[i]}` : key;
		let name = own;
		for (let n = 2; taken.has(name); n++) name = `${own} ${n}`;
		taken.add(name);
		return name;
	});
}

const PLAIN = /^-?(?:0|[1-9]\d*)(?:\.(\d+))?$/;

/** A number that loses nothing as one: no leading zeros, plus sign, exponent or more than 15 digits. */
export function plainNumber(text: string): number | null {
	const match = PLAIN.exec(text);
	if (!match || text.replace(/^-?0?\.?0*|[-.]/g, '').length > 15) return null;
	return Number(text);
}

function isoSerial(text: string): number | null {
	const m = /^(\d{4})-(\d\d)-(\d\d)$/.exec(text);
	if (!m) return null;
	const time = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
	// Before March 1900 Excel's calendar has a day that never was.
	if (Number(m[1]) < 1901 || new Date(time).toISOString().slice(0, 10) !== text) return null;
	return time / 86_400_000 + 25_569;
}

/**
 * CSV has no types. For an Excel file, make numbers and dates real in the columns where nothing would change,
 * and leave a column alone as soon as one of its values is a code (0042, +91…, a 16-digit number).
 */
export function typeColumns(rows: readonly Cell[][]): Cell[][] {
	const codes = new Set<number>();
	for (const row of rows)
		row.forEach((cell, c) => {
			if (typeof cell === 'string' && /^[-+]?0\d|^\+\d|^\d{16,}$/.test(cell)) codes.add(c);
		});
	return rows.map((row) =>
		row.map((cell, c) => {
			if (typeof cell !== 'string' || !cell || codes.has(c)) return cell;
			const number = plainNumber(cell);
			if (number !== null) {
				const decimals = cell.split('.')[1]?.length;
				return decimals ? { v: number, t: cell, z: `0.${'0'.repeat(decimals)}` } : { v: number, t: cell };
			}
			const day = isoSerial(cell);
			return day === null ? cell : { v: day, t: cell, z: 'yyyy-mm-dd' };
		})
	);
}

export interface SheetOutput {
	name: string;
	rows: readonly (readonly Cell[])[];
}

/** A whole sheet as it is. `visible` leaves out the rows and columns it hides, and `types` makes numbers of CSV text. */
export function wholeSheet(sheet: Sheet, { visible, types }: { visible?: boolean; types?: boolean }): SheetOutput {
	const { name, hiddenRows, hiddenColumns, untyped } = sheet;
	const header = headerOf(sheet, visible) - 1;
	let rows = sheet.rows.map((row, r) => (r === header ? asHeadings(row) : row));
	if (visible && hiddenRows?.size) rows = rows.filter((_, r) => !hiddenRows.has(r));
	if (visible && hiddenColumns?.size) rows = rows.map((row) => row.filter((_, c) => !hiddenColumns.has(c)));
	return { name, rows: types && untyped ? typeColumns(rows) : rows };
}

/** Excel's rules for a sheet name: 31 characters, none of []:*?/\ and no repeats. */
export function sheetNames(wanted: readonly string[]): string[] {
	const taken = new Set<string>();
	return wanted.map((raw) => {
		const clean = raw.replace(/[[\]:*?/\\\p{Cc}]/gu, ' ').replace(/\s+/g, ' ').replace(/^['\s]+|(?<!['\s])['\s]+$/g, '') || 'Sheet';
		const cut = (text: string, max: number) => {
			let out = '';
			for (const { segment } of new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(text)) {
				if (out.length + segment.length > max) break;
				out += segment;
			}
			// Excel allows no apostrophe at the end, which is where a cut can leave one.
			return out.replace(/['\s]+$/, '');
		};
		let name = cut(clean, 31);
		for (let n = 2; taken.has(name.toLowerCase()) || name.toLowerCase() === 'history'; n++) name = `${cut(clean, 31 - ` (${n})`.length)} (${n})`;
		taken.add(name.toLowerCase());
		return name;
	});
}

export async function writeWorkbook(sheets: readonly SheetOutput[]): Promise<Blob> {
	const XLSX = await loadXlsx();
	const book = XLSX.utils.book_new();
	const { isDay } = formatter(XLSX);
	// Excel shows a negative time only in a workbook that counts its days from 1904.
	const owed = (cell: Cell) => typeof cell !== 'string' && Number(cell.v) < 0 && !!cell.z && XLSX.SSF.is_date(cell.z) && !isDay(cell.z);
	const date1904 = sheets.some(({ rows }) => rows.some((row) => row.some(owed)));
	const names = sheetNames(sheets.map((sheet) => sheet.name));
	sheets.forEach(({ rows }, index) => {
		const name = names[index]!;
		if (rows.length > MAX_SHEET_ROWS) throw tooTall(name, rows.length, 'Save as CSV instead.');
		let width = 0;
		const data = rows.map((row, r) => {
			width = Math.max(width, row.length);
			return row.map((cell) => {
				if (typeof cell !== 'string') {
					// Without a format of its own, Excel shows a number of 12 digits or more as 2.34568E+11.
					const z = cell.z ?? (Number.isInteger(cell.v) && Math.abs(Number(cell.v)) >= 1e11 ? '0' : undefined);
					const v = date1904 && typeof cell.v === 'number' && z && isDay(z) ? cell.v - 1462 : cell.v;
					return { t: typeof v === 'boolean' ? 'b' : 'n', v, ...(z ? { z } : {}) };
				}
				if (cell.length > EXCEL_TEXT)
					throw new ToolError(phrase('Row {row} has a cell with more than 32,767 characters, the most Excel allows.', { row: r + 1 }), 'Save as CSV instead.');
				return cell ? { t: 's', v: cell } : undefined;
			});
		});
		if (width > MAX_SHEET_COLUMNS) throw tooWide(name, width, 'Save as CSV instead.');
		// Wide enough to read, from the first rows only: measuring every cell of a large file is slow.
		const widths = Array.from({ length: width }, (_, c) => ({ wch: Math.min(48, Math.max(8, ...rows.slice(0, 200).map((row) => cellText(row[c]).length + 2))) }));
		const sheet = { '!data': data, '!cols': widths, ...(rows.length && width ? { '!ref': XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: rows.length - 1, c: width - 1 } }) } : {}) };
		XLSX.utils.book_append_sheet(book, sheet as unknown as import('xlsx').WorkSheet, name);
	});
	if (date1904) book.Workbook = { ...book.Workbook, WBProps: { date1904 } };
	const bytes = XLSX.write(book, { type: 'array', bookType: 'xlsx', compression: true }) as ArrayBuffer;
	return new Blob([bytes], { type: XLSX_TYPE });
}

export interface CsvOutput {
	delimiter?: string;
	/** Prefix cells that a spreadsheet would run as a formula, as every CSV export here does by default. */
	safe: boolean;
}

/** Written in slices, so a large table never has to exist as one string. Every row gets as many cells as the widest. */
export function writeCsv(rows: readonly (readonly Cell[])[], { delimiter = ',', safe }: CsvOutput): Blob {
	const width = rows.reduce((most, row) => Math.max(most, row.length), 1);
	const slice = Math.ceil(100_000 / width);
	const parts: string[] = [];
	let size = 0;
	for (let i = 0; i < rows.length; i += slice) {
		const data = rows.slice(i, i + slice).map((row) => {
			const cells = row.map((cell) => (safe ? safeCell(cellText(cell)) : cellText(cell)));
			while (cells.length < width) cells.push('');
			return cells;
		});
		const part = Papa.unparse(data, { delimiter, newline: '\r\n' }) + '\r\n';
		if ((size += part.length) > MAX_CSV)
			throw new ToolError(phrase('This export is larger than {count} MB, the most this page can make at once.', { count: MAX_CSV / 1048576 }), 'Export fewer columns or rows.');
		parts.push(part);
	}
	return new Blob(parts, { type: delimiter === '\t' ? 'text/tab-separated-values' : 'text/csv' });
}
