import { formatCount, phrase, renameFile, ToolError, type RunFn, type TFile } from '@tiffin/core';
import { parse as parseYaml, stringify as toYaml } from 'yaml';
import { jsonToRows, parseDelimited, parseJson, rowsToDelimited, tableToObjects, type Row } from '../lib/table';
import { bool, makeFile, str, u8Part } from '../lib/util';

const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/** A column of codes like 0042 and 42 will not have one JSON type after inference. */
function mixedColumns(rows: Row[]): string[] {
	const strings = new Set<string>();
	const numbers = new Set<string>();
	for (const row of rows) {
		for (const [key, value] of Object.entries(row)) {
			if (typeof value === 'string') strings.add(key);
			if (typeof value === 'number' && Number.isFinite(value)) numbers.add(key);
		}
	}
	return [...strings].filter((key) => numbers.has(key));
}

async function readRows(f: TFile, types: boolean, allSheets: boolean): Promise<{ name: string; rows: Row[]; raw?: unknown }[]> {
	if (f.type === XLSX_MIME || /\.xlsx?$/i.test(f.name)) {
		const XLSX = await import('xlsx');
		const wb = XLSX.read(new Uint8Array(await f.blob.arrayBuffer()), { type: 'array', cellDates: true });
		const names = allSheets ? wb.SheetNames : wb.SheetNames.slice(0, 1);
		return names.map((n) => ({
			name: n,
			rows: XLSX.utils.sheet_to_json<Row>(wb.Sheets[n]!, { defval: null, raw: types })
		}));
	}
	const text = await f.blob.text();
	if (f.type === 'application/json') {
		const raw = parseJson(text, f.name);
		return [{ name: f.name, rows: jsonToRows(raw), raw }];
	}
	if (f.type === 'application/yaml') {
		let raw: unknown;
		try {
			raw = parseYaml(text);
		} catch (e) {
			throw new ToolError(phrase("“{name}” isn't valid YAML.", { name: f.name }), (e as Error).message);
		}
		return [{ name: f.name, rows: jsonToRows(raw), raw }];
	}
	const table = parseDelimited(text, f.type === 'text/tab-separated-values' ? '\t' : undefined);
	return [{ name: f.name, rows: tableToObjects(table, types) }];
}

export const run: RunFn = async (files, params, ctx) => {
	const f = files[0]!;
	const to = str(params.to, 'json');
	const types = bool(params.types);
	const sheets = await readRows(f, types, bool(params.allSheets));
	const out: TFile[] = [];
	for (const sheet of sheets) {
		const base = sheets.length > 1 ? renameFile(f.name, { suffix: sheet.name.replace(/[^\w-]+/g, '_') }) : f.name;
		// Structured sources keep their nesting when going to JSON/YAML.
		const structured = sheet.raw !== undefined ? sheet.raw : sheet.rows;
		switch (to) {
			case 'json':
				out.push(makeFile(renameFile(base, { ext: 'json' }), 'application/json', JSON.stringify(structured, null, 2) + '\n'));
				if (types && (f.type === 'text/csv' || f.type === 'text/tab-separated-values')) {
					const mixed = mixedColumns(sheet.rows);
					if (mixed.length) ctx.log(phrase('Check before import: mixed strings and numbers in {fields}.', {
						fields: mixed.slice(0, 5).join(', ') + (mixed.length > 5 ? '…' : '')
					}));
				}
				break;
			case 'yaml':
				out.push(makeFile(renameFile(base, { ext: 'yaml' }), 'application/yaml', toYaml(structured)));
				break;
			case 'csv':
			case 'tsv':
				out.push(
					makeFile(
						renameFile(base, { ext: to }),
						to === 'csv' ? 'text/csv' : 'text/tab-separated-values',
						rowsToDelimited(sheet.rows, to === 'csv' ? ',' : '\t', bool(params.safeCsv))
					)
				);
				break;
			case 'xlsx': {
				const XLSX = await import('xlsx');
				const wb = XLSX.utils.book_new();
				XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(sheet.rows), 'Sheet1');
				const buf = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;
				out.push(makeFile(renameFile(base, { ext: 'xlsx' }), XLSX_MIME, u8Part(new Uint8Array(buf))));
				break;
			}
			default:
				throw new ToolError(phrase('Unknown format "{to}".', { to }));
		}
		ctx.log(
			phrase('{name}: {count} rows → {to}', { name: sheet.name, count: formatCount(sheet.rows.length), to: to.toUpperCase() })
		);
	}
	return out;
};
