/** Rows from a pasted list, a CSV file or the first sheet of an Excel file, as the text a person would read. */
import { extOf, phrase, ToolError, type TFile } from '@tiffin/core';
import Papa from 'papaparse';
import { bytesOf } from './util';
import { scanZip } from './zip';

export const LIST_MB = 5;
const MAX_COLUMNS = 40;
const MAX_CELL = 2000;
const MAX_EXPANDED = 200_000_000;

/** `line` keeps each line whole, for names written as “Verma, Asha”. */
export type Separator = 'auto' | 'line' | ',' | ';' | '\t' | '|';

const clean = (text: string) => text.normalize('NFC').replace(/[\u200b\ufeff]/g, '').replace(/\r\n?/g, '\n').trim();

function checked(rows: string[][], most: number): string[][] {
	const kept = rows.map((row) => row.map(clean)).filter((row) => row.some(Boolean));
	if (!kept.length) throw new ToolError('This list is empty. Add at least one row.');
	if (kept.length > most + 1) throw new ToolError(phrase('Use up to {most} rows at a time. This list has {count}.', { most, count: kept.length }));
	const width = Math.max(...kept.map((row) => row.findLastIndex(Boolean) + 1));
	if (width > MAX_COLUMNS) throw new ToolError(phrase('Use up to {most} columns.', { most: MAX_COLUMNS }));
	if (kept.some((row) => row.some((cell) => cell.length > MAX_CELL))) throw new ToolError('One cell holds more than 2,000 characters. Shorten it first.');
	return kept.map((row) => Array.from({ length: width }, (_, i) => row[i] ?? ''));
}

/** Cells pasted from a spreadsheet have tabs between them, whatever else is in them. */
function guess(text: string): string {
	if (/^[^\r\n]*\t/.test(text.trimStart())) return '\t';
	const { errors, meta } = Papa.parse(text, { preview: 100, delimitersToGuess: [',', ';', '|'], skipEmptyLines: 'greedy' });
	// With no separator on most lines this is one column, so a stray comma belongs to the text.
	return errors.some((e) => e.type === 'Delimiter') ? '\x1f' : meta.delimiter;
}

export function readRows(input: string, separator: Separator, most: number): string[][] {
	if (input.length > LIST_MB * 1e6) throw new ToolError(phrase('Use a list up to {size} MB.', { size: LIST_MB }));
	const text = input.replace(/^\ufeff/, '');
	if (separator === 'line') return checked(text.split(/\r\n|\r|\n/).map((line) => [line]), most);
	const { data } = Papa.parse<string[]>(text, { delimiter: separator === 'auto' ? guess(text) : separator, skipEmptyLines: 'greedy' });
	return checked(data, most);
}

/** Rows as text that reads back the same, to show an opened file where it can be corrected. */
export function rowsText(rows: string[][]): { text: string; separator: Separator } {
	if (rows[0]!.length === 1) return { separator: 'line', text: rows.map(([cell]) => cell!.replace(/\n/g, ' ')).join('\n') };
	return { separator: '\t', text: Papa.unparse(rows, { delimiter: '\t', newline: '\n' }) };
}

/** UTF-8 or UTF-16, or else Windows-1252, which older Excel versions write for CSV. */
function decode(bytes: Uint8Array): string {
	if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
	if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes);
	try {
		return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
	} catch {
		return new TextDecoder('windows-1252').decode(bytes);
	}
}

// Excel shows its standard date format in each country's own order, so 5/12/26 could be read either way.
const day = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

async function readSheet(bytes: Uint8Array, name: string): Promise<string[][]> {
	const entries = bytes[0] === 0x50 ? scanZip(bytes) : [];
	const damaged = () => new ToolError(
		phrase('Couldn’t read “{name}” as a spreadsheet.', { name }),
		'It may be damaged or protected with a password. Save a new copy, or copy the cells and paste them here.'
	);
	if (!entries || entries.reduce((sum, entry) => sum + entry.size, 0) > MAX_EXPANDED) throw damaged();
	const XLSX = await import('xlsx');
	let sheet: import('xlsx').WorkSheet | undefined;
	try {
		// One row past the limit is enough to say that the list is too long.
		const book = XLSX.read(bytes, { type: 'array', cellNF: true, cellHTML: false, sheetRows: 5000 });
		sheet = book.Sheets[book.SheetNames.find((_, i) => !book.Workbook?.Sheets?.[i]?.Hidden) ?? book.SheetNames[0] ?? ''];
	} catch {
		throw damaged();
	}
	if (!sheet) throw damaged();
	for (const key of Object.keys(sheet)) {
		const cell = sheet[key] as import('xlsx').CellObject;
		if (key[0] === '!' || cell.t !== 'n' || cell.z !== 'm/d/yy') continue;
		const at = XLSX.SSF.parse_date_code(cell.v as number) as { y: number; m: number; d: number } | null;
		if (at) cell.w = day.format(Date.UTC(at.y, at.m - 1, at.d));
	}
	return XLSX.utils.sheet_to_json<string[]>(sheet, { header: 1, raw: false, defval: '', blankrows: false }).map((row) => row.map(String));
}

export async function readListFile(file: TFile, separator: Separator, most: number): Promise<string[][]> {
	if (file.blob.size > LIST_MB * 1e6) throw new ToolError(phrase('Use a list up to {size} MB.', { size: LIST_MB }));
	const bytes = await bytesOf(file);
	// Workbooks are ZIP files, or OLE files for the older .xls.
	if ((bytes[0] === 0x50 && bytes[1] === 0x4b) || (bytes[0] === 0xd0 && bytes[1] === 0xcf)) return checked(await readSheet(bytes, file.name), most);
	const text = decode(bytes);
	if (text.includes('\0') || text.startsWith('%PDF-')) throw new ToolError('Choose a CSV, Excel or text file.');
	return readRows(text, separator === 'auto' && extOf(file.name) === 'tsv' ? '\t' : separator, most);
}

/** Headings and rows. Without a heading row the columns are numbered. */
export function withHeadings(rows: string[][], first: boolean): { headers: string[]; rows: string[][] } {
	const seen = new Map<string, number>();
	const headers = (rows[0] ?? []).map((cell, i) => {
		const base = (first && cell.replace(/[{}\s]+/g, ' ').trim().slice(0, 60)) || (rows[0]!.length === 1 ? 'Name' : `Column ${i + 1}`);
		const n = (seen.get(base.toLowerCase()) ?? 0) + 1;
		seen.set(base.toLowerCase(), n);
		return n > 1 ? `${base} (${n})` : base;
	});
	return { headers, rows: first ? rows.slice(1) : rows };
}
