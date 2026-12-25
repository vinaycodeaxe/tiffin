/** Rows from a pasted list, a CSV file or the first sheet of an Excel file, as the text a person would read. */
import { extOf, phrase, ToolError, type TFile } from '@tiffin/core';
import { decodeText } from './office-csv';
import { bytesOf } from './util';
import { scanZip } from './zip';

export const LIST_MB = 5;
const MAX_COLUMNS = 40;
const MAX_CELL = 2000;
const MAX_EXPANDED = 200_000_000;

/** `line` keeps each line whole, for names written as “Verma, Asha”. */
export type Separator = 'auto' | 'line' | ',' | ';' | '\t' | '|';

const clean = (text: string) => text.normalize('NFC').replace(/[\u200b\ufeff]/g, '').replace(/\r\n?/g, '\n').trim();
const tooWide = () => new ToolError(phrase('Use up to {most} columns.', { most: MAX_COLUMNS }));

function checked(rows: string[][], most: number): string[][] {
	const kept = rows.map((row) => row.map(clean)).filter((row) => row.some(Boolean));
	if (!kept.length) throw new ToolError('This list is empty. Add at least one row.');
	if (kept.length > most + 1) throw new ToolError(phrase('Use up to {most} rows at a time. This list has {count}.', { most, count: kept.length }));
	const width = Math.max(...kept.map((row) => row.findLastIndex(Boolean) + 1));
	if (width > MAX_COLUMNS) throw tooWide();
	if (kept.some((row) => row.some((cell) => cell.length > MAX_CELL))) throw new ToolError('One cell holds more than 2,000 characters. Shorten it first.');
	return kept.map((row) => Array.from({ length: width }, (_, i) => row[i] ?? ''));
}

/**
 * What a quotation mark with a cell to itself is. In CSV it opens a cell that starts with a line break or separator. People also
 * write it for “same as above”, and then the next one, rows below, would close a cell with those rows in it.
 * `text` keeps rows apart. `ditto` is for lists where people write such marks, so "," on one line is two of them, not a quoted comma.
 */
export type LoneMark = 'csv' | 'text' | 'ditto';

/**
 * Reads one row of cells from a place in text whose lines end in \n, and says where the next one starts. Quotation marks around
 * a whole cell hold it together. Any other is part of the text, so the ones in “"Bunny" Rao” can't swallow the rows below.
 */
export function rowReader(separator: string, lone: LoneMark = 'text'): (text: string, start: number) => { cells: string[]; next: number } {
	const quoted = new RegExp(`"([^"]*(?:""[^"]*)*)"\\s*?(\\n|[${separator}]|$)`, 'y');
	const plain = new RegExp(`([^\\n${separator}]*)(\\n|[${separator}]|$)`, 'y');
	const first = new RegExp(`^[^\\S\\n]*[\\n${separator}]`);
	const last = new RegExp(`[\\n${separator}][^\\S\\n]*$`);
	const alone = (inside: string) => lone !== 'csv' && first.test(inside)
		&& (inside.includes('\n') ? last.test(inside) || (lone === 'ditto' && inside.includes(separator)) : lone === 'ditto' && last.test(inside));
	return (text, start) => {
		const cells: string[] = [];
		for (let next = start; ; ) {
			quoted.lastIndex = plain.lastIndex = next;
			const whole = text[next] === '"' ? quoted.exec(text) : null;
			const found = whole && !alone(whole[1]!) ? whole : plain.exec(text)!;
			cells.push(found === whole ? found[1]!.replaceAll('""', '"') : found[1]!);
			next += found[0].length;
			if (!found[2] || found[2] === '\n') return { cells, next };
		}
	};
}

function splitCells(text: string, separator: string, lone: LoneMark, most = Infinity): string[][] {
	const read = rowReader(separator, lone);
	const rows: string[][] = [];
	for (let at = 0; at < text.length && rows.length < most; ) {
		const { cells, next } = read(text, at);
		rows.push(cells);
		at = next;
	}
	return rows;
}

/** The separator that splits the first rows most evenly. Cells pasted from a spreadsheet have tabs between them, whatever else is in them. */
function guess(text: string, lone: LoneMark): string {
	if (/^[^\n]*\t/.test(text.trimStart())) return '\t';
	// With no separator on most lines this is one column, so a stray comma belongs to the text.
	let best = { separator: '\x1f', uneven: Infinity, cells: 0 };
	for (const separator of [',', ';', '|']) {
		const widths = splitCells(text, separator, lone, 10).filter((row) => row.some((cell) => cell.trim())).map((row) => row.length);
		const cells = widths.reduce((sum, n) => sum + n, 0) / widths.length;
		const uneven = widths.reduce((sum, n, i) => sum + Math.abs(n - (widths[i - 1] ?? n)), 0);
		if (cells > 1.99 && (uneven < best.uneven || (uneven === best.uneven && cells > best.cells))) best = { separator, uneven, cells };
	}
	return best.separator;
}

export function readRows(input: string, separator: Separator, most: number, lone: LoneMark = 'text'): string[][] {
	if (input.length > LIST_MB * 1e6) throw new ToolError(phrase('Use a list up to {size} MB.', { size: LIST_MB }));
	const text = input.replace(/^\ufeff/, '').replace(/\r\n?/g, '\n');
	return checked(separator === 'line' ? text.split('\n').map((line) => [line]) : splitCells(text, separator === 'auto' ? guess(text, lone) : separator, lone), most);
}

/** Rows as text that reads back the same, to show an opened file where it can be corrected. */
export function rowsText(rows: string[][]): { text: string; separator: Separator } {
	if (rows[0]!.length === 1) return { separator: 'line', text: rows.map(([cell]) => cell!.replace(/\n/g, ' ')).join('\n') };
	// A quotation mark on its own reads back as it is. Quoted, it would show as four.
	const cell = (text: string) => (text !== '"' && /["\t\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text);
	return { separator: '\t', text: rows.map((row) => row.map(cell).join('\t')).join('\n') };
}

// Excel shows its standard date format in each country's own order, so 5/12/26 could be read either way.
const day = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

async function readSheet(bytes: Uint8Array, name: string): Promise<string[][]> {
	const zipped = bytes[0] === 0x50;
	const entries = zipped ? scanZip(bytes) : [];
	const damaged = () => new ToolError(
		phrase('Couldn’t read “{name}” as a spreadsheet.', { name }),
		'It may be damaged or protected with a password. Save a new copy, or copy the cells and paste them here.'
	);
	if (!entries || entries.reduce((sum, entry) => sum + entry.size, 0) > MAX_EXPANDED) throw damaged();
	const [XLSX, { unzipSync, zipSync }] = await Promise.all([import('xlsx'), import('fflate')]);
	let sheet: import('xlsx').WorkSheet | undefined;
	let date1904 = false;
	try {
		// SheetJS unpacks a part however large it turns out to be. fflate stops at the size counted above.
		const parts = zipped ? zipSync(unzipSync(bytes), { level: 0 }) : bytes;
		// One row past the limit is enough to say that the list is too long.
		const book = XLSX.read(parts, { type: 'array', cellNF: true, cellHTML: false, sheetRows: 5000 });
		sheet = book.Sheets[book.SheetNames.find((_, i) => !book.Workbook?.Sheets?.[i]?.Hidden) ?? book.SheetNames[0] ?? ''];
		date1904 = !!book.Workbook?.WBProps?.date1904;
	} catch {
		throw damaged();
	}
	if (!sheet) throw damaged();
	const shown = (cell: import('xlsx').CellObject): string => {
		if (cell.t === 'e') return '';
		if (cell.t === 'n' && cell.z === 'm/d/yy') {
			const at = XLSX.SSF.parse_date_code(cell.v as number, { date1904 }) as { y: number; m: number; d: number } | null;
			if (at) return day.format(Date.UTC(at.y, at.m - 1, at.d));
		}
		// Excel shortens a whole number of 12 digits or more to something like 2.02411E+11.
		if (cell.t === 'n' && (cell.z === 'General' || cell.z === '@') && Number.isInteger(cell.v)) return String(cell.v);
		return XLSX.utils.format_cell(cell);
	};
	// Only cells that exist are looked at: a sheet can claim 16,384 columns and fill two.
	const rows: string[][] = [];
	let first = Infinity;
	let last = 0;
	for (const key of Object.keys(sheet)) {
		const text = key[0] === '!' ? '' : clean(shown(sheet[key] as import('xlsx').CellObject));
		if (!text) continue;
		const { r, c } = XLSX.utils.decode_cell(key);
		(rows[r] ??= [])[c] = text;
		first = Math.min(first, c);
		last = Math.max(last, c);
	}
	if (last - first >= MAX_COLUMNS) throw tooWide();
	return rows.filter(Boolean).map((row) => row.slice(first));
}

export async function readListFile(file: TFile, separator: Separator, most: number, lone?: LoneMark): Promise<string[][]> {
	if (file.blob.size > LIST_MB * 1e6) throw new ToolError(phrase('Use a list up to {size} MB.', { size: LIST_MB }));
	const bytes = await bytesOf(file);
	// Workbooks are ZIP files, or OLE files for the older .xls. A name such as “PK Sharma” starts with a ZIP's first two letters.
	if ((bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 3) || (bytes[0] === 0xd0 && bytes[1] === 0xcf)) return checked(await readSheet(bytes, file.name), most);
	const { text } = decodeText(bytes);
	if (text.includes('\0') || text.startsWith('%PDF-')) throw new ToolError('Choose a CSV, Excel or text file.');
	return readRows(text, separator === 'auto' && extOf(file.name) === 'tsv' ? '\t' : separator, most, lone);
}

/** How people write “same as above”. Not “Do”, which is also a name. */
const DITTO = /^(?:["“”„″〃]|['’]{2}|do|[-–—] ?(?:[Dd][Oo]|["”〃]) ?[-–—])$/;

/** Headings and rows, with the cell above in place of each ditto mark. Without a heading row the columns are numbered. */
export function withHeadings(rows: string[][], first: boolean): { headers: string[]; rows: string[][] } {
	const seen = new Map<string, number>();
	const headers = (rows[0] ?? []).map((cell, i) => {
		const base = (first && cell.replace(/[{}\s]+/g, ' ').trim().slice(0, 60).trim()) || (rows[0]!.length === 1 ? 'Name' : `Column ${i + 1}`);
		const n = (seen.get(base.toLowerCase()) ?? 0) + 1;
		seen.set(base.toLowerCase(), n);
		return n > 1 ? `${base} (${n})` : base;
	});
	const filled: string[][] = [];
	for (const row of first ? rows.slice(1) : rows) filled.push(row.map((cell, i) => (DITTO.test(cell) ? filled.at(-1)?.[i] : undefined) ?? cell));
	return { headers, rows: filled };
}
