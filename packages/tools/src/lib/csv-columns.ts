import { ToolError } from '@tiffin/core';
import Papa from 'papaparse';
import { MAX_CELLS, MAX_COLUMNS, type Delimiter } from './csv-check';
import { safeCell } from './formula-guard';
import type { Table } from './table';

export interface ColumnEdit {
	action: 'keep' | 'split' | 'join';
	column: number;
	second: number;
	separator: string;
	heading: string;
}

export function editColumns({ headers, rows }: Table, edit: ColumnEdit): Table {
	const { action, column, second, separator, heading } = edit;
	const name = headers[column];
	if (!name || !rows.length) throw new ToolError('Choose a column with at least one data row.');
	if (separator.length > 32 || heading.length > 128) throw new ToolError('Use a separator up to 32 characters and a heading up to 128.');
	if (action === 'join' && (second === column || !headers[second])) throw new ToolError('Choose two different columns to join.');
	if (action === 'split' && !separator) throw new ToolError('Enter a literal separator to split on.');
	const fields = rows.map((row) => {
		const value = row[column]!;
		if (action === 'join') return [value + separator + row[second]!];
		return action === 'split' ? value.split(separator, MAX_COLUMNS + 1) : [value];
	});
	const width = fields.reduce((max, row) => Math.max(max, row.length), 0);
	const count = headers.length + width - (action === 'join' ? 2 : 1);
	if (count > MAX_COLUMNS || count * (rows.length + 1) > MAX_CELLS)
		throw new ToolError('This edit exceeds 128 columns or 100,000 cells. Try a different separator.');
	if (action === 'split' && width === 1) throw new ToolError('That separator was not found in the selected column.');
	const replace = (row: string[], values: string[]) =>
		row.flatMap((v, i) => i === column ? values : i === second && action === 'join' ? [] : [v]);
	const base = heading.trim() || name;
	if (width > 1 && base.length > 128)
		throw new ToolError('Choose a shorter heading before splitting this column.');
	const titles = replace(headers, Array.from({ length: width }, (_, i) => width === 1 ? base : `${base}_${i + 1}`));
	if (new Set(titles.map((s) => s.trim())).size !== titles.length) throw new ToolError('That would create duplicate headings. Choose another name.');
	return {
		headers: titles,
		rows: rows.map((row, i) => replace(row, Array.from({ length: width }, (_, j) => fields[i]![j] ?? '')))
	};
}

export function exportColumns(table: Table, delimiter: Delimiter | '|', quotes: boolean) {
	let guarded = 0;
	const safe = (s: string) => {
		const result = safeCell(s);
		if (result !== s) guarded++;
		return result;
	};
	const fields = table.headers.map(safe);
	if (new Set(fields).size !== fields.length) throw new ToolError('Guarded headings would collide. Rename a column before exporting.');
	const data = table.rows.map((row) => row.map(safe));
	return { text: Papa.unparse({ fields, data }, { delimiter, quotes, newline: '\r\n' }) + '\r\n', guarded };
}
