import { phrase, renderMessage, ToolError, type Phrase } from '@tiffin/core';
import type { Table } from './table';

export const MAX_INPUT = 1024 * 1024;
export const MAX_ROWS = 10_000;
export const MAX_COLUMNS = 128;
export const MAX_CELLS = 100_000;

export type Delimiter = ',' | '\t' | ';';
export interface CheckedTable extends Table {
	problems: { record: number; message: string; detail: Phrase }[];
	problemCount: number;
}

export function checkText(text: string) {
	if (text.length > MAX_INPUT || new TextEncoder().encode(text).length > MAX_INPUT)
		throw new ToolError('Use at most 1 MiB of UTF-8 text.');
	if (!text.trim()) throw new ToolError('Enter some data first.');
	if (text.includes('\0')) throw new ToolError('Use UTF-8 text, not binary or UTF-16 data.');
}

/** Inspect logical records before parseDelimited trims, fills or deduplicates the headings.
 * Unlike a permissive reader, flag quotes in bare fields and text after a closing quote. */
export function checkCsv(input: string, delimiter: Delimiter): CheckedTable {
	checkText(input);
	const text = input.replace(/^\uFEFF/, '');
	const result: CheckedTable = { headers: [], rows: [], problems: [], problemCount: 0 };
	let record = 1;
	let cells = 0;
	const issue = (detail: Phrase) => {
		result.problemCount++;
		if (result.problems.length < 100) result.problems.push({ record, message: renderMessage(detail), detail });
	};

	let i = 0;
	while (i < text.length) {
		if (record > MAX_ROWS + 1) throw new ToolError('Use at most 10,000 data rows.');
		const row: string[] = [];
		for (;;) {
			const col = row.length + 1;
			if (col > MAX_COLUMNS || ++cells > MAX_CELLS)
				throw new ToolError('Use at most 128 columns and 100,000 cells, including headings.');
			const quoted = text[i] === '"';
			if (quoted) i++;
			const start = i;
			let closed = false;
			let badQuote = false;
			while (i < text.length) {
				const ch = text[i];
				if (quoted && !closed) {
					if (ch === '"') {
						if (text[i + 1] === '"') i++;
						else closed = true;
					}
				} else if (ch === delimiter || ch === '\n' || ch === '\r') break;
				else if (closed || ch === '"') badQuote = true;
				i++;
			}
			if (quoted && !closed) issue(phrase('Column {col}: unclosed quote.', { col }));
			if (badQuote) issue(phrase(closed ? 'Column {col}: text after a closing quote.' : 'Column {col}: quote in an unquoted field.', {
				col
			}));
			const value = text.slice(start, closed && !badQuote ? i - 1 : i);
			row.push(quoted ? value.replace(/""/g, '"') : value);
			if (text[i] !== delimiter) break;
			i++; // A final separator still opens an empty field.
		}
		if (record === 1) {
			result.headers = row;
			const seen = new Map<string, number>();
			row.forEach((heading, index) => {
				const name = heading.trim();
				const first = seen.get(name);
				if (!name) issue(phrase('Column {col}: empty heading.', { col: index + 1 }));
				else if (first) issue(phrase('Column {col}: duplicate heading (first in column {first}).', { col: index + 1, first }));
				else seen.set(name, index + 1);
			});
		} else {
			if (row.length !== result.headers.length) issue(phrase('Expected {expected} fields, found {count}.', {
				expected: result.headers.length,
				count: row.length
			}));
			result.rows.push(row);
		}
		if (text[i] === '\r') i++;
		if (text[i] === '\n') i++;
		record++;
	}
	return result;
}
