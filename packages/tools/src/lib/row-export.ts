/** Rows from a database or a Parquet file: how a page shows them, and CSV and JSON written a slice at a time. */
import { phrase, ToolError, uiLabel } from '@tiffin/core';
import { safeCell } from './formula-guard';

/** A value for a table on screen. Integers too long for a number are text, and binary data is only described. */
export type ShownValue = string | number | null | { bytes: number };

/** Characters of a cell on screen. */
export const SHOWN = 1000;
const MAX_EXPORT = 500 * 1024 * 1024;

/** Browsers stop reading a chosen file once another app has changed, moved or deleted it. */
export const goneMessage = uiLabel('This file has changed or moved since you opened it. Choose it again.');

/** Longer text is cut for display only. Exports always have all of it. By way of JSON, as a slice keeps the whole text in memory. */
export const cut = (text: string): string => (text.length > SHOWN ? (JSON.parse(JSON.stringify(`${text.slice(0, SHOWN)}…`)) as string) : text);

export function base64(bytes: Uint8Array): string {
	let text = '';
	for (let i = 0; i < bytes.length; i += 0x6000) text += btoa(String.fromCharCode(...bytes.subarray(i, i + 0x6000)));
	return text;
}

/**
 * CSV or JSON, a slice at a time. Integers beyond 15–16 digits and infinity are text in JSON, and binary data is Base64.
 * `safe` puts an apostrophe before text that a spreadsheet would run as a formula. It's for CSV only.
 */
export function rowWriter(format: 'csv' | 'json', { safe = true, maxBytes = MAX_EXPORT } = {}) {
	const parts: Blob[] = [];
	let buffer = '';
	let size = 0;
	let columns: string[] = [];
	let keys: string[] = [];
	const cell = (value: unknown) => {
		const text = value === null ? '' : typeof value === 'object' ? JSON.stringify(value) : String(value);
		return csvField(safe ? safeCell(text) : text);
	};
	const writer = {
		rows: 0,
		head(list: string[]) {
			columns = list;
			keys = list.map((name) => JSON.stringify(name));
			if (format === 'csv') buffer += columns.map(cell).join(',') + '\r\n';
			else buffer += '[';
		},
		row(values: readonly unknown[]) {
			const plain = values.map((value) => (value instanceof Uint8Array ? base64(value) : typeof value === 'bigint' || (typeof value === 'number' && !Number.isFinite(value)) ? String(value) : (value ?? null)));
			if (format === 'csv') buffer += plain.map(cell).join(',') + '\r\n';
			else buffer += `${writer.rows ? ',' : ''}\n\t{${plain.map((value, i) => `${keys[i]}: ${JSON.stringify(value)}`).join(', ')}}`;
			writer.rows++;
			if (buffer.length > 1 << 20) writer.flush();
		},
		flush() {
			// As bytes, because text put together from small pieces stays in pieces, which can take 16 times its size.
			parts.push(new Blob([buffer]));
			size += buffer.length;
			buffer = '';
			if (size > maxBytes)
				throw new ToolError(phrase('This export is larger than {count} MB, the most this page can make at once.', { count: Math.round(maxBytes / 1048576) }), 'Export fewer columns or rows.');
		},
		end(): Blob {
			if (format === 'json') buffer += writer.rows ? '\n]\n' : ']\n';
			writer.flush();
			return new Blob(parts, { type: format === 'csv' ? 'text/csv' : 'application/json' });
		}
	};
	return writer;
}

const csvField = (text: string) => (/[",\r\n]|^\s|\s$/.test(text) ? `"${text.replace(/"/g, '""')}"` : text);
