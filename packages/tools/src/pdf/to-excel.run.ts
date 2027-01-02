import { formatCount, phrase, renameFile, ToolError, type RunFn } from '@tiffin/core';
import { extractPages, looksScanned } from '../lib/pdf-extract';
import { cellValue, pdfLines, pdfTables, toCsv, type PdfTable } from '../lib/pdf-tables';
import { closePdfjs, openPdfjs } from '../lib/pdfjs';
import { bytesOf, makeFile, str, u8Part } from '../lib/util';

const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

export const run: RunFn = async (files, params, ctx) => {
	const f = files[0]!;
	const doc = await openPdfjs(await bytesOf(f), f.name, ctx.assetUrl, str(params.password) || undefined);
	let tables: PdfTable[];
	try {
		const pages = await extractPages(doc, ctx);
		if (looksScanned(pages)) {
			throw new ToolError(
				phrase('“{name}” has no text to read — it looks like a scan.', { name: f.name }),
				'Run “OCR PDF” on it first, then convert the result.'
			);
		}
		const everything = str(params.content, 'tables') === 'all';
		tables = everything ? pdfLines(pages) : pdfTables(pages);
		if (!tables.length) {
			ctx.log('No tables found — exported every line instead.');
			tables = pdfLines(pages);
		}
	} finally {
		await closePdfjs(doc);
	}
	tables = tables.filter((t) => t.rows.length);
	if (!tables.length) throw new ToolError(phrase('“{name}” has no text to export.', { name: f.name }));
	const rows = tables.reduce((n, t) => n + t.rows.length, 0);
	ctx.log(
		phrase(tables.length === 1 ? '{name}: {count} table, {rows} rows' : '{name}: {count} tables, {rows} rows', {
			name: f.name,
			count: tables.length,
			rows: formatCount(rows)
		})
	);

	if (str(params.format, 'xlsx') === 'csv') {
		return tables.map((t, i) =>
			makeFile(renameFile(f.name, { ext: 'csv', ...(tables.length > 1 ? { suffix: `table-${i + 1}` } : {}) }), 'text/csv', toCsv(t.rows))
		);
	}
	const XLSX = await import('xlsx');
	const book = XLSX.utils.book_new();
	const used = new Set<string>();
	tables.forEach((t, i) => {
		const sheet = XLSX.utils.aoa_to_sheet(t.rows.map((r) => r.map(cellValue)));
		// Column widths from the longest value (capped), so the sheet is readable straight away.
		sheet['!cols'] = (t.rows[0] ?? []).map((_, c) => ({ wch: Math.min(60, Math.max(6, ...t.rows.map((r) => (r[c] ?? '').length + 1))) }));
		let name = `Page ${t.page}`;
		for (let k = 2; used.has(name); k++) name = `Page ${t.page} (${k})`;
		if (tables.length === 1) name = 'Table';
		used.add(name);
		XLSX.utils.book_append_sheet(book, sheet, name.slice(0, 31) || `Sheet ${i + 1}`);
	});
	const out = XLSX.write(book, { type: 'array', bookType: 'xlsx', compression: true }) as ArrayBuffer;
	return [makeFile(renameFile(f.name, { ext: 'xlsx' }), XLSX_MIME, u8Part(new Uint8Array(out)))];
};
