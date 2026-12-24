/**
 * Spreadsheets for the tools that merge, compare and split them. Every cell keeps the text that identifies it
 * (IDs with their zeros, long numbers in full, dates as YYYY-MM-DD) next to its typed value, so matching and
 * CSV use one form and Excel files get real numbers and dates back.
 */
import { extOf, phrase, ToolError, type TFile } from '@tiffin/core';
import Papa from 'papaparse';
import { sniffCsv } from './office-csv';
import { MAX_SHEET_BYTES, MAX_SHEET_CELLS } from './sheet-limits';
import { safeCell } from './table';
import { scanZip } from './zip';

export type Cell = string | TypedCell;
export interface TypedCell {
	v: number | boolean;
	/** What the cell says, without Excel's rounding: '00042', '2025-03-15', '1234567890123456'. */
	t: string;
	/** Its Excel number format, unless General. */
	z?: string;
}

export interface Sheet {
	name: string;
	hidden: boolean;
	/** Row 1 of the sheet first, blank rows included, so an index is always a row number. */
	rows: Cell[][];
	/** Formulas the file has no saved result for. Their cells are blank. */
	uncalculated: number;
	/** From CSV, where 42 and 0042 are both just text. See typeColumns(). */
	untyped?: true;
}

export interface Book {
	name: string;
	sheets: Sheet[];
}

export interface SheetTable {
	headers: string[];
	/** Rows with at least one filled cell, each as wide as the headings. */
	rows: Cell[][];
	/** The sheet's row number (from 1) of each row. */
	numbers: number[];
	/** The row number of the headings, 0 when there are none. */
	header: number;
	untyped?: true;
}

export const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const MAX_EXPANDED = 1024 * 1024 * 1024;
const EXCEL_ROWS = 1_048_576;
const EXCEL_COLUMNS = 16_384;
const EXCEL_TEXT = 32_767;

export const cellText = (cell: Cell | undefined): string => (cell === undefined ? '' : typeof cell === 'string' ? cell : cell.t);

type Xlsx = typeof import('xlsx');
/** Reads and writes Excel and ODS files. CSV does without it. */
export const loadXlsx = (): Promise<Xlsx> => import('xlsx');
type Format = (value: number, format: string, date1904: boolean) => string;

const bare = (format: string) => format.split(';')[0]!.replace(/"[^"]*"|\\.|_.|\*.|\[(?!h+\]|m+\]|s+\])[^\]]*\]/gi, '');

/** Excel shows 11 digits of a number and keeps 15. Whole numbers are exact, so print every digit of those. */
export function numberText(value: number): string {
	if (Number.isInteger(value) && Math.abs(value) < 1e21) return BigInt(value).toString();
	return String(Number(value.toPrecision(15)));
}

const two = (n: number) => String(n).padStart(2, '0');

function formatter(XLSX: Xlsx): Format {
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
	return (value, format, date1904) => {
		const kind = kindOf(format);
		if (kind === 'plain') return numberText(value);
		if (kind !== 'code' && kind !== 'elapsed') {
			const d = XLSX.SSF.parse_date_code(value, { date1904 }) as { y: number; m: number; d: number; H: number; M: number; S: number } | null;
			if (!d) return numberText(value);
			const date = `${String(d.y).padStart(4, '0')}-${two(d.m)}-${two(d.d)}`;
			const time = `${two(d.H)}:${two(d.M)}${d.S ? `:${two(Math.floor(d.S))}` : ''}`;
			return kind === 'date' ? date : kind === 'time' ? time : `${date} ${time}`;
		}
		return XLSX.SSF.format(format, value).trim();
	};
}

const unreadable = (name: string) =>
	new ToolError(phrase('Couldn’t read “{name}” as a spreadsheet.', { name }), 'It may be damaged. Open it in the app it came from and save a new copy.');

function tooLarge(name: string, maxCells: number) {
	return new ToolError(
		phrase('“{name}” takes this past {count} cells, the most this device can work with at once.', { name, count: maxCells.toLocaleString('en-US') }),
		'Use fewer files, or save part of this one as a file of its own and open that.'
	);
}

interface RawCell {
	t: string;
	v?: string | number | boolean | Date;
	z?: string | number;
	f?: string;
}

const ERRORS: Record<number, string> = { 0: '#NULL!', 7: '#DIV/0!', 15: '#VALUE!', 23: '#REF!', 29: '#NAME?', 36: '#NUM!', 42: '#N/A' };

async function readWorkbook(name: string, bytes: Uint8Array, maxCells: number, used: number): Promise<Sheet[]> {
	const zipped = bytes[0] === 0x50 && bytes[1] === 0x4b;
	const entries = zipped ? scanZip(bytes) : null;
	if (zipped && !entries) throw unreadable(name);
	if (entries && entries.reduce((sum, entry) => sum + entry.size, 0) > MAX_EXPANDED) throw tooLarge(name, maxCells);
	const XLSX = await loadXlsx();
	let book: import('xlsx').WorkBook;
	try {
		// raw: web pages saved as .xls hold text. Reading "007" as 7 would lose the zeros.
		// sheetStubs: without it, formulas saved without a result vanish without a trace.
		book = XLSX.read(bytes, { type: 'array', cellNF: true, cellText: false, cellFormula: true, cellHTML: false, dense: true, nodim: true, raw: true, sheetStubs: true });
	} catch (error) {
		// SheetJS also blames encryption for damaged ZIPs. A protected workbook is never one.
		if (!zipped && /password|encrypt/i.test((error as Error).message))
			throw new ToolError(phrase('“{name}” is protected with a password.', { name }), 'Open it in Excel or LibreOffice, save a copy without the password and choose that.');
		throw unreadable(name);
	}
	const format = formatter(XLSX);
	const date1904 = !!book.Workbook?.WBProps?.date1904;
	let cells = used;
	const sheets = book.SheetNames.flatMap((sheetName, index): Sheet[] => {
		const sheet = book.Sheets[sheetName];
		// Charts, macros and dialogs are listed as sheets too.
		if (!sheet || (sheet['!type'] && sheet['!type'] !== 'sheet')) return [];
		const data = ((sheet as unknown as { '!data'?: (RawCell | undefined)[][] })['!data'] ?? []);
		let uncalculated = 0;
		const rows: Cell[][] = [];
		for (let r = 0; r < data.length; r++) {
			const source = data[r];
			const row: Cell[] = [];
			if (source) {
				for (let c = 0; c < source.length; c++) {
					const cell = source[c];
					let value: Cell = '';
					if (cell) {
						if (cell.f && (cell.t === 'z' || cell.v === undefined)) uncalculated++;
						else if (cell.t === 'n' && typeof cell.v === 'number') {
							const z = typeof cell.z === 'string' && cell.z !== 'General' ? cell.z : undefined;
							const t = z ? format(cell.v, z, date1904) : numberText(cell.v);
							// Copies go into a workbook that counts days from 1900.
							const v = date1904 && z && XLSX.SSF.is_date(z) ? cell.v + 1462 : cell.v;
							value = z ? { v, t, z } : { v, t };
						} else if (cell.t === 'b') value = { v: !!cell.v, t: cell.v ? 'TRUE' : 'FALSE' };
						else if (cell.t === 'e') value = ERRORS[Number(cell.v)] ?? '#N/A';
						else if (cell.v instanceof Date) value = Number.isNaN(cell.v.getTime()) ? '' : cell.v.toISOString().slice(0, 19).replace('T', ' ').replace(' 00:00:00', '');
						else if (cell.v !== undefined && cell.t !== 'z') value = String(cell.v);
					}
					row.push(value);
				}
				while (row.length && cellText(row.at(-1)) === '') row.pop();
				cells += row.length;
				if (cells > maxCells) throw tooLarge(name, maxCells);
			}
			rows.push(row);
		}
		while (rows.length && !rows.at(-1)!.length) rows.pop();
		delete book.Sheets[sheetName];
		return [{ name: sheetName, hidden: !!book.Workbook?.Sheets?.[index]?.Hidden, rows, uncalculated }];
	});
	if (!sheets.length) throw unreadable(name);
	return sheets;
}

/** UTF-8 or UTF-16, or else Windows-1252: what Excel for Windows writes for "CSV (Comma delimited)". */
function decodeTable(name: string, bytes: Uint8Array): string {
	if ((bytes[0] === 0xff && bytes[1] === 0xfe) || (bytes[0] === 0xfe && bytes[1] === 0xff))
		return new TextDecoder(bytes[0] === 0xff ? 'utf-16le' : 'utf-16be').decode(bytes);
	let text: string;
	try {
		text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
	} catch {
		text = new TextDecoder('windows-1252').decode(bytes);
	}
	const head = text.slice(0, 4096);
	if (head.startsWith('%PDF-') || text.includes('\0') || (head.match(/[\x01-\x08\x0e-\x1f]/g)?.length ?? 0) > head.length / 50) throw unreadable(name);
	return text;
}

function readDelimited(name: string, bytes: Uint8Array, maxCells: number, used: number): Sheet[] {
	const text = decodeTable(name, bytes);
	const { separator } = sniffCsv(bytes, name);
	const rows: string[][] = [];
	let cells = used;
	Papa.parse<string[]>(text, {
		delimiter: String.fromCharCode(separator),
		step: ({ data, errors }) => {
			// Everything after an unclosed quote lands in one cell. Say so instead of dropping rows quietly.
			if (errors.some((error) => error.code === 'MissingQuotes'))
				throw new ToolError(
					phrase('“{name}” has a quotation mark that never closes, starting near row {row}.', { name, row: rows.length + 1 }),
					'Fix the quotes first. CSV validator shows where they are.'
				);
			while (data.length && data.at(-1) === '') data.pop();
			cells += data.length;
			if (cells > maxCells) throw tooLarge(name, maxCells);
			rows.push(data);
		}
	});
	while (rows.length && !rows.at(-1)!.length) rows.pop();
	return [{ name: name.replace(/\.[^.]+$/, ''), hidden: false, rows, uncalculated: 0, untyped: true }];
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
	const maxCells = limits.cells ?? MAX_SHEET_CELLS;
	const used = limits.used ?? 0;
	if (blob.size > maxBytes)
		throw new ToolError(phrase('“{name}” is larger than {count} MB, the most this device can open here.', { name, count: Math.round(maxBytes / 1048576) }));
	if (!blob.size) throw new ToolError(phrase('“{name}” is empty.', { name }));
	const bytes = new Uint8Array(await blob.arrayBuffer());
	const binary = (bytes[0] === 0x50 && bytes[1] === 0x4b) || (bytes[0] === 0xd0 && bytes[1] === 0xcf);
	// Many "Excel" downloads from websites are really a web page or an XML file with a table in it.
	const markup = /^\s*(?:\uFEFF)?\s*<(?:\?xml|!doctype|html|table|meta|head|body|style|div)/i.test(new TextDecoder('latin1').decode(bytes.subarray(0, 512)).replace(/^ï»¿/, ''));
	const sheets = binary || markup || (extOf(name) === 'xls' && bytes[0] === 0x09) ? await readWorkbook(name, bytes, maxCells, used) : readDelimited(name, bytes, maxCells, used);
	if (sheets.every((sheet) => !sheet.rows.length)) throw new ToolError(phrase('“{name}” has no data in it.', { name }));
	return { name, sheets };
}

const filled = (row: readonly Cell[]) => row.reduce((n, cell) => n + (cellText(cell).trim() ? 1 : 0), 0);

/** The first row that looks like headings: titles and notes above a table usually fill a single cell. */
export function findHeader(rows: readonly Cell[][]): number {
	const first = rows.findIndex((row) => filled(row) > 0);
	if (first < 0) return 0;
	const widest = rows.slice(first, first + 50).reduce((most, row) => Math.max(most, filled(row)), 0);
	if (widest < 2) return first + 1;
	const found = rows.findIndex((row, i) => i >= first && i < first + 50 && filled(row) >= Math.max(2, widest / 2));
	return (found < 0 ? first : found) + 1;
}

/** A sheet as named columns. `header` is a row number from 1; leave it out to find the headings. */
export function tableOf(sheet: Pick<Sheet, 'rows' | 'untyped'>, header = findHeader(sheet.rows)): SheetTable {
	const names = (sheet.rows[header - 1] ?? []).map((cell) => cellText(cell).trim().replace(/\s+/g, ' '));
	const rows: Cell[][] = [];
	const numbers: number[] = [];
	let width = names.length;
	for (let i = header; i < sheet.rows.length; i++) if (filled(sheet.rows[i]!)) width = Math.max(width, sheet.rows[i]!.length);
	for (let i = header; i < sheet.rows.length; i++) {
		const row = sheet.rows[i]!;
		if (!filled(row)) continue;
		rows.push(row.length === width ? row : Array.from({ length: width }, (_, c) => row[c] ?? ''));
		numbers.push(i + 1);
	}
	const taken = new Set<string>();
	const headers = Array.from({ length: width }, (_, i) => {
		const base = names[i] || `Column ${i + 1}`;
		let name = base;
		for (let n = 2; taken.has(name.toLowerCase()); n++) name = `${base} ${n}`;
		taken.add(name.toLowerCase());
		return name;
	});
	return { headers, rows, numbers, header, ...(sheet.untyped ? { untyped: true as const } : {}) };
}

/** 'Order ID', 'order_id' and 'ORDER-ID' name the same column, unless `exact`. */
export function columnKeys(headers: readonly string[], exact = false): string[] {
	const plain = headers.map((h) => h.normalize('NFKC').trim());
	if (exact) return plain;
	const loose = plain.map((h) => h.toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, '') || h);
	// Two columns of one table never become one: 'Score +' and 'Score -' keep their full names.
	return loose.map((key, i) => (loose.indexOf(key) !== i || loose.lastIndexOf(key) !== i ? `=${plain[i]}` : key));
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

/** Excel's rules for a sheet name: 31 characters, none of []:*?/\ and no repeats. */
export function sheetNames(wanted: readonly string[]): string[] {
	const taken = new Set<string>();
	return wanted.map((raw) => {
		const clean = raw.replace(/[[\]:*?/\\\p{Cc}]/gu, ' ').replace(/\s+/g, ' ').replace(/^['\s]+|['\s]+$/g, '') || 'Sheet';
		const cut = (text: string, max: number) => {
			let out = '';
			for (const { segment } of new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(text)) {
				if (out.length + segment.length > max) break;
				out += segment;
			}
			return out.trim();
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
	const names = sheetNames(sheets.map((sheet) => sheet.name));
	sheets.forEach(({ rows }, index) => {
		const name = names[index]!;
		if (rows.length > EXCEL_ROWS)
			throw new ToolError(phrase('“{name}” has {count} rows. An Excel sheet holds 1,048,576.', { name, count: rows.length.toLocaleString('en-US') }), 'Save as CSV instead.');
		let width = 0;
		const data = rows.map((row, r) => {
			width = Math.max(width, row.length);
			return row.map((cell) => {
				if (typeof cell !== 'string') return { t: typeof cell.v === 'boolean' ? 'b' : 'n', v: cell.v, ...(cell.z ? { z: cell.z } : {}) };
				if (cell.length > EXCEL_TEXT)
					throw new ToolError(phrase('Row {row} has a cell with more than 32,767 characters, the most Excel allows.', { row: r + 1 }), 'Save as CSV instead.');
				return cell ? { t: 's', v: cell } : undefined;
			});
		});
		if (width > EXCEL_COLUMNS) throw new ToolError(phrase('“{name}” has {count} columns. An Excel sheet holds 16,384.', { name, count: width.toLocaleString('en-US') }), 'Save as CSV instead.');
		// Wide enough to read, from the first rows only: measuring every cell of a large file is slow.
		const widths = Array.from({ length: width }, (_, c) => ({ wch: Math.min(48, Math.max(8, ...rows.slice(0, 200).map((row) => cellText(row[c]).length + 2))) }));
		const sheet = { '!data': data, '!cols': widths, ...(rows.length && width ? { '!ref': XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: rows.length - 1, c: width - 1 } }) } : {}) };
		XLSX.utils.book_append_sheet(book, sheet as unknown as import('xlsx').WorkSheet, name);
	});
	const bytes = XLSX.write(book, { type: 'array', bookType: 'xlsx', compression: true }) as ArrayBuffer;
	return new Blob([bytes], { type: XLSX_TYPE });
}

export interface CsvOutput {
	delimiter?: string;
	/** Prefix cells that a spreadsheet would run as a formula, as every CSV export here does by default. */
	safe: boolean;
}

/** Written in slices, so a large table never has to exist as one string. */
export function writeCsv(rows: readonly (readonly Cell[])[], { delimiter = ',', safe }: CsvOutput): Blob {
	const parts: string[] = [];
	for (let i = 0; i < rows.length; i += 10_000) {
		const data = rows.slice(i, i + 10_000).map((row) => row.map((cell) => (safe ? safeCell(cellText(cell)) : cellText(cell))));
		parts.push(Papa.unparse(data, { delimiter, newline: '\r\n' }) + '\r\n');
	}
	return new Blob(parts, { type: delimiter === '\t' ? 'text/tab-separated-values' : 'text/csv' });
}
