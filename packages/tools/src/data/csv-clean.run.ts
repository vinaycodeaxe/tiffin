import { formatCount, phrase, renameFile, type RunFn } from '@tiffin/core';
import Papa from 'papaparse';
import { safeCell } from '../lib/formula-guard';
import { parseDelimited } from '../lib/table';
import { bool, makeFile, str } from '../lib/util';

export function caseHeader(h: string, style: string): string {
	const words = h
		.replace(/([a-z0-9])([A-Z])/g, '$1 $2')
		.split(/[^A-Za-z0-9]+/)
		.filter(Boolean)
		.map((w) => w.toLowerCase());
	if (!words.length) return h;
	if (style === 'snake') return words.join('_');
	if (style === 'camel') return words[0] + words.slice(1).map((w) => w[0]!.toUpperCase() + w.slice(1)).join('');
	return h;
}

export const run: RunFn = async (files, params, ctx) => {
	const f = files[0]!;
	const table = parseDelimited(await f.blob.text(), f.type === 'text/tab-separated-values' ? '\t' : undefined);
	const drop = new Set(str(params.drop).split(',').map((s) => s.trim().toLowerCase()).filter(Boolean));
	const keepIdx = table.headers.map((h, i) => (drop.has(h.toLowerCase()) ? -1 : i)).filter((i) => i >= 0);
	const style = str(params.headers, 'keep');
	const headers = keepIdx.map((i) => caseHeader(table.headers[i]!, style));
	let rows = table.rows.map((r) => keepIdx.map((i) => r[i] ?? ''));
	const before = rows.length;
	if (bool(params.trim)) rows = rows.map((r) => r.map((c) => c.trim()));
	if (bool(params.dropEmpty)) rows = rows.filter((r) => r.some((c) => c.trim() !== ''));
	const emptyRemoved = before - rows.length;
	let dupes = 0;
	if (bool(params.dedupe)) {
		const seen = new Set<string>();
		rows = rows.filter((r) => {
			const key = JSON.stringify(r);
			if (seen.has(key)) {
				dupes++;
				return false;
			}
			seen.add(key);
			return true;
		});
	}
	const csv = Papa.unparse({ fields: headers, data: rows.map((r) => r.map(safeCell)) }, { newline: '\n' }) + '\n';
	ctx.log(
		phrase('{count} rows kept · {emptyRemoved} empty and {dupes} duplicate removed{value}', {
			count: formatCount(rows.length),
			emptyRemoved,
			dupes,
			value: drop.size ? phrase(' · {value} column(s) dropped', { value: table.headers.length - headers.length }) : ''
		})
	);
	return [makeFile(renameFile(f.name, { ext: 'csv', suffix: 'clean' }), 'text/csv', csv)];
};
