/** Parsing helpers used by CSV/JSON studios on the main thread. */
import { parse as parseYaml, stringify as toYaml } from 'yaml';
import { jsonToRows, parseDelimited, rowsToDelimited, tableToObjects, type Row } from './table';

export { parseYaml, toYaml, jsonToRows, rowsToDelimited, tableToObjects, parseDelimited, type Row };

export async function readTable(file: { name: string; type: string; blob: Blob }): Promise<{ headers: string[]; rows: Row[]; sheet?: string }> {
	if (/spreadsheetml|\.xlsx?$/i.test(file.type + file.name)) {
		const XLSX = await import('xlsx');
		const wb = XLSX.read(new Uint8Array(await file.blob.arrayBuffer()), { type: 'array', cellDates: true });
		const sheet = wb.SheetNames[0]!;
		const rows = XLSX.utils.sheet_to_json<Row>(wb.Sheets[sheet]!, { defval: null, raw: true });
		const headers = rows.length ? Object.keys(rows[0]!) : [];
		return { headers, rows, sheet };
	}
	const text = await file.blob.text();
	if (file.type === 'application/json') {
		const rows = jsonToRows(JSON.parse(text));
		const set = new Set<string>();
		for (const r of rows) for (const k of Object.keys(r)) set.add(k);
		return { headers: [...set], rows };
	}
	const table = parseDelimited(text, file.type === 'text/tab-separated-values' ? '\t' : undefined);
	return { headers: table.headers, rows: tableToObjects(table, true) };
}
