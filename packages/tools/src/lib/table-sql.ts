import { phrase, ToolError } from '@tiffin/core';
import { checkText, MAX_CELLS, MAX_COLUMNS, MAX_ROWS } from './csv-check';
import { jsonTree } from './json-tree';
import type { Table } from './table';

export interface SqlOptions {
	dialect: 'sqlite' | 'postgres';
	quote: 'always' | 'bare';
	types: 'raw' | 'typed';
	emptyNull: boolean;
	table: string;
	mode: 'insert' | 'in';
	column: number;
}

/** JSON cells are complete scalar tokens, not JavaScript numbers. CSV cells are literal text. */
export interface SqlTable extends Table {
	json?: true;
}

export function jsonTable(text: string): SqlTable {
	checkText(text);
	const root = jsonTree(text);
	if (root.kind !== 'array' || !root.items.length || root.items.length > MAX_ROWS)
		throw new ToolError('Use a JSON array of 1 to 10,000 flat objects.');
	let headers: string[] = [];
	const rows = root.items.map((node, i) => {
		if (node.kind !== 'object' || !node.pairs.length)
			throw new ToolError(phrase('Row {index}: expected an object with fields.', { index: i + 1 }));
		const row = new Map<string, string>();
		for (const [name, cell] of node.pairs) {
			if (cell.kind !== 'scalar') throw new ToolError(
				phrase('Row {index}: nested objects and arrays are not SQL cells. Flatten the data first.', {
					index: i + 1
				})
			);
			row.set(JSON.parse(name) as string, cell.raw);
		}
		if (i === 0) {
			headers = [...row.keys()];
			if (headers.length > MAX_COLUMNS || headers.length * (root.items.length + 1) > MAX_CELLS)
				throw new ToolError('Use at most 128 columns and 100,000 cells, including headings.');
		}
		if (row.size !== headers.length || headers.some((h) => !row.has(h)))
			throw new ToolError(phrase('Row {index}: use the same fields in every object. Write null for missing values.', { index: i + 1 }));
		return headers.map((h) => row.get(h)!);
	});
	return { headers, rows, json: true };
}

function identifier(name: string, options: SqlOptions) {
	if (!name.trim() || /[\p{Cc}\p{Cs}]/u.test(name))
		throw new ToolError('Use non-empty names without line breaks or control characters.');
	if (options.dialect === 'postgres' && new TextEncoder().encode(name).length > 63)
		throw new ToolError('Use PostgreSQL table and field names up to 63 UTF-8 bytes.');
	if (options.quote === 'bare') {
		if (!/^[a-z_][a-z0-9_]*$/.test(name)) throw new ToolError('Bare names require simple lowercase identifiers. Choose double quotes for other names.');
		return name;
	}
	return `"${name.replaceAll('"', '""')}"`;
}

function literal(raw: string, json: boolean, options: SqlOptions) {
	if (json ? raw === 'null' : raw === '' && options.emptyNull) return 'NULL';
	const string = json && raw.startsWith('"');
	const value = string ? JSON.parse(raw) as string : raw;
	if (/[\0\p{Cs}]/u.test(value)) throw new ToolError('SQL text cannot represent NUL or an unpaired Unicode surrogate.');
	if (!string && options.types === 'typed') {
		if (value === 'true' || value === 'false') return value.toUpperCase();
		// JSON number tokens have already passed the JSON grammar. Keep CSV codes and long IDs as text.
		const number = /^-?(0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/.exec(value);
		if (number && (json || number[1]!.length <= 15)) return value;
		if (json) throw new ToolError('Invalid JSON scalar in this table.');
	}
	const escaped = value.replaceAll("'", "''");
	return options.dialect === 'postgres' && escaped.includes('\\')
		? `E'${escaped.replaceAll('\\', '\\\\')}'`
		: `'${escaped}'`;
}

export function tableSql(table: SqlTable, options: SqlOptions) {
	const { headers, rows } = table;
	if (!rows.length || !headers.length || rows.some((row) => row.length !== headers.length))
		throw new ToolError('Provide a rectangular table with headings and at least one row.');
	const names = options.dialect === 'sqlite' ? headers.map((h) => h.toLowerCase()) : headers;
	if (new Set(names).size !== names.length) throw new ToolError('The dialect needs distinct column names.');
	const cell = (s: string) => literal(s, !!table.json, options);
	if (options.mode === 'in') {
		if (!Number.isInteger(options.column) || headers[options.column] === undefined)
			throw new ToolError('Select a column for the list.');
		return `IN (${rows.map((row) => cell(row[options.column]!)).join(', ')})\n`;
	}
	const columns = headers.map((h) => identifier(h, options)).join(', ');
	const tuples = rows.map((row) => `(${row.map(cell).join(', ')})`);
	return `INSERT INTO ${identifier(options.table, options)} (${columns}) VALUES\n${tuples.join(',\n')};\n`;
}
