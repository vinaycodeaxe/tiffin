/** Tables (or every line, split into columns) from PDF text positions, for spreadsheets. */
import { findTables, groupLines, lineCells, type PageText } from './pdf-layout';

export interface PdfTable {
	/** 1-based page the table starts on. */
	page: number;
	rows: string[][];
}

/**
 * Detected tables, page by page. A table that continues on the next page with the same columns is
 * joined to the previous one, without repeating its header row.
 */
export function pdfTables(pages: PageText[]): PdfTable[] {
	const out: PdfTable[] = [];
	let lastPage = -1;
	pages.forEach((p, i) => {
		const tables = findTables(groupLines(p.runs));
		tables.forEach((t, k) => {
			const prev = out.at(-1);
			const width = t.rows[0]?.length ?? 0;
			if (k === 0 && prev && lastPage === i - 1 && prev.rows[0]?.length === width) {
				const rows = sameRow(t.rows[0], prev.rows[0]) ? t.rows.slice(1) : t.rows;
				prev.rows.push(...rows);
			} else out.push({ page: i + 1, rows: t.rows.map((r) => [...r]) });
			lastPage = i;
		});
	});
	return out;
}

/** Every line of every page as a row, split into cells wherever there's a wide gap. */
export function pdfLines(pages: PageText[]): PdfTable[] {
	return pages.map((p, i) => ({ page: i + 1, rows: groupLines(p.runs).map((l) => lineCells(l).map((c) => c.text)) }));
}

function sameRow(a: string[] | undefined, b: string[] | undefined): boolean {
	return !!a && !!b && a.length === b.length && a.every((v, i) => v.trim().toLowerCase() === b[i]!.trim().toLowerCase());
}

/**
 * Spreadsheet value for a cell: plain numbers (1234.5, 1,234.50, Indian 1,23,456.78, (450) for
 * negatives, trailing minus) become numbers; everything else stays text.
 */
export function cellValue(text: string): string | number {
	const t = text.trim();
	const m = /^(\()?([-+])?((?:\d{1,3}(?:,\d{2})*,\d{3}|\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?)(\))?(-)?$/.exec(t);
	if (!m || (m[1] && !m[4]) || (!m[1] && m[4])) return t;
	const n = Number(m[3]!.replace(/,/g, ''));
	if (!Number.isFinite(n)) return t;
	// Keep codes with leading zeros (PIN codes, account numbers) as text.
	if (/^0\d/.test(m[3]!) && !m[3]!.includes('.')) return t;
	return m[1] || m[2] === '-' || m[5] ? -n : n;
}

/** CSV text (RFC 4180 quoting) for rows of cells. */
export function toCsv(rows: string[][]): string {
	const q = (v: string) => (/[",\r\n]/.test(v) || /^\s|\s$/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
	return rows.map((r) => r.map(q).join(',')).join('\r\n') + '\r\n';
}
