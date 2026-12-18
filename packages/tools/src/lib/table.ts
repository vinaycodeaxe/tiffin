import Papa from 'papaparse';
import { locateJsonError } from './json-locate';
import { phrase, ToolError } from '@tiffin/core';

export type Row = Record<string, unknown>;

export interface Table {
	headers: string[];
	rows: string[][];
}

export function parseDelimited(text: string, delimiter?: string): Table {
	const result = Papa.parse<string[]>(text.replace(/^\uFEFF/, ''), {
		delimiter: delimiter ?? '',
		skipEmptyLines: false
	});
	const data = result.data.filter((r) => r.length > 1 || (r[0] ?? '') !== '');
	if (!data.length) return { headers: [], rows: [] };
	const fatal = result.errors.find((e) => e.type === 'Quotes');
	if (fatal && data.length < 2) throw new ToolError(
		phrase('CSV error on row {value}: {message}', {
			value: (fatal.row ?? 0) + 1,
			message: fatal.message
		})
	);
	const headers = (data[0] ?? []).map((h, i) => h.trim() || `column_${i + 1}`);
	return { headers: dedupeHeaders(headers), rows: data.slice(1) };
}

function dedupeHeaders(headers: string[]): string[] {
	const seen = new Map<string, number>();
	return headers.map((h) => {
		const n = seen.get(h) ?? 0;
		seen.set(h, n + 1);
		return n ? `${h}_${n + 1}` : h;
	});
}

export function inferValue(v: string): unknown {
	const t = v.trim();
	if (t === '') return null;
	if (t === 'true' || t === 'false') return t === 'true';
	// Keep leading-zero codes (ZIPs, IDs) and huge integers as strings.
	if (/^-?(0|[1-9]\d{0,14})(\.\d+)?([eE][+-]?\d+)?$/.test(t)) return Number(t);
	return v;
}

export function tableToObjects(table: Table, types: boolean): Row[] {
	return table.rows.map((r) => {
		const o: Row = {};
		table.headers.forEach((h, i) => {
			const v = r[i] ?? '';
			o[h] = types ? inferValue(v) : v;
		});
		return o;
	});
}

/** Flatten nested objects into dot.paths (arrays of primitives are joined). */
export function flatten(value: unknown, prefix = '', out: Row = {}): Row {
	if (value === null || typeof value !== 'object') {
		out[prefix || 'value'] = value;
		return out;
	}
	if (Array.isArray(value)) {
		if (value.every((v) => v === null || typeof v !== 'object')) {
			out[prefix || 'value'] = value.join('; ');
			return out;
		}
		value.forEach((v, i) => flatten(v, prefix ? `${prefix}.${i}` : String(i), out));
		return out;
	}
	for (const [k, v] of Object.entries(value)) flatten(v, prefix ? `${prefix}.${k}` : k, out);
	return out;
}

/** JSON value → array of flat rows (top-level array, or the first array found in an object). */
export function jsonToRows(value: unknown): Row[] {
	let arr: unknown = value;
	if (!Array.isArray(arr) && arr && typeof arr === 'object') {
		const firstArray = Object.values(arr).find(Array.isArray);
		arr = firstArray ?? [arr];
	}
	if (!Array.isArray(arr)) return [{ value: arr }];
	return arr.map((item) => flatten(item));
}

export function headersOf(rows: Row[]): string[] {
	const set = new Set<string>();
	for (const r of rows) for (const k of Object.keys(r)) set.add(k);
	return [...set];
}

/** Neutralise spreadsheet formula injection (=, +, -, @, tab, CR at the start of a cell). */
export function safeCell(v: unknown): string {
	const s = v === null || v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v);
	return /^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s) ? `'${s}` : s;
}

export function rowsToDelimited(rows: Row[], delimiter: string, safe: boolean): string {
	const headers = headersOf(rows);
	const data = rows.map((r) => headers.map((h) => (safe ? safeCell(r[h]) : r[h] === null || r[h] === undefined ? '' : typeof r[h] === 'object' ? JSON.stringify(r[h]) : String(r[h]))));
	return Papa.unparse({ fields: headers, data }, { delimiter, newline: '\n' }) + '\n';
}

export function parseJson(text: string, name: string): unknown {
	const clean = text.replace(/^\uFEFF/, '');
	try {
		return JSON.parse(clean);
	} catch (e) {
		const at = locateJsonError(clean);
		if (at) throw new ToolError(
			phrase("“{name}” isn't valid JSON (line {line}, column {column}).", { name, line: at.line, column: at.column }),
			phrase('Expected {expected}.', { expected: phrase(at.expected) })
		);
		throw new ToolError(phrase("“{name}” isn't valid JSON.", { name }), (e as Error).message);
	}
}

export function sortKeysDeep(v: unknown): unknown {
	if (Array.isArray(v)) return v.map(sortKeysDeep);
	if (v && typeof v === 'object') {
		return Object.fromEntries(Object.keys(v).sort().map((k) => [k, sortKeysDeep((v as Row)[k])]));
	}
	return v;
}
