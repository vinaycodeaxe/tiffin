/** Lay out a table on PDF pages: column widths, word wrap, pagination, repeated header. Pure. */

export type Measure = (text: string, size: number, bold?: boolean) => number;

export interface TableLayoutOptions {
	pageWidth: number;
	pageHeight: number;
	margin: number;
	fontSize: number;
	/** Cell padding in points. */
	padding: number;
	measure: Measure;
	/** Height reserved at the top of the first page (title). */
	titleHeight?: number;
	/** Height reserved at the bottom of every page (page number). */
	footerHeight?: number;
}

export interface LaidRow {
	/** Wrapped lines per cell. */
	cells: string[][];
	height: number;
}

export interface TableLayout {
	widths: number[];
	lineHeight: number;
	header: LaidRow;
	/** Body rows on each page (the header repeats on top of every page). */
	pages: LaidRow[][];
}

/** Word-wrap text into lines no wider than `width` (long words are split). */
export function wrap(text: string, width: number, size: number, measure: Measure, bold = false): string[] {
	const out: string[] = [];
	for (const para of text.split(/\r?\n/)) {
		let line = '';
		for (const word of para.split(/\s+/).filter(Boolean)) {
			const candidate = line ? `${line} ${word}` : word;
			if (measure(candidate, size, bold) <= width) {
				line = candidate;
				continue;
			}
			if (line) out.push(line);
			// A single word wider than the column is broken into pieces.
			let rest = word;
			while (measure(rest, size, bold) > width && rest.length > 1) {
				let n = rest.length - 1;
				while (n > 1 && measure(rest.slice(0, n), size, bold) > width) n--;
				out.push(rest.slice(0, n));
				rest = rest.slice(n);
			}
			line = rest;
		}
		out.push(line);
	}
	return out.length ? out : [''];
}

/** Natural widths, squeezed to fit: narrow columns keep their size, wide ones share the rest. */
export function columnWidths(natural: number[], available: number, minimum = 36): number[] {
	const total = natural.reduce((s, w) => s + w, 0);
	if (total <= available) return natural.map((w) => (w / total) * available);
	let cap = available / natural.length;
	for (let i = 0; i < 40; i++) {
		const used = natural.reduce((s, w) => s + Math.min(w, cap), 0);
		if (Math.abs(used - available) < 0.5) break;
		cap *= available / used;
	}
	const widths = natural.map((w) => Math.max(Math.min(minimum, available / natural.length), Math.min(w, cap)));
	const sum = widths.reduce((s, w) => s + w, 0);
	return widths.map((w) => (w / sum) * available);
}

export function layoutTable(headers: string[], rows: string[][], o: TableLayoutOptions): TableLayout {
	const cols = Math.max(headers.length, ...rows.map((r) => r.length), 1);
	const available = o.pageWidth - o.margin * 2;
	const sample = rows.slice(0, 400);
	const natural = Array.from({ length: cols }, (_, c) => {
		let w = o.measure(headers[c] ?? '', o.fontSize, true);
		for (const r of sample) w = Math.max(w, ...(r[c] ?? '').split(/\r?\n/).map((l) => o.measure(l, o.fontSize)));
		return Math.min(w, available * 0.6) + o.padding * 2;
	});
	const widths = columnWidths(natural, available);
	const lineHeight = o.fontSize * 1.25;
	const lay = (cells: string[], bold: boolean): LaidRow => {
		const wrapped = widths.map((w, c) => wrap(cells[c] ?? '', w - o.padding * 2, o.fontSize, o.measure, bold));
		return { cells: wrapped, height: Math.max(...wrapped.map((l) => l.length)) * lineHeight + o.padding * 2 };
	};
	const header = lay(headers, true);
	const usable = (first: boolean) => o.pageHeight - o.margin * 2 - (o.footerHeight ?? 0) - (first ? (o.titleHeight ?? 0) : 0) - header.height;
	const pages: LaidRow[][] = [[]];
	let left = usable(true);
	for (const r of rows) {
		const row = lay(r, false);
		// Very tall rows are cut to one page rather than looping forever.
		const cap = usable(false);
		if (row.height > cap) {
			const lines = Math.max(1, Math.floor((cap - o.padding * 2) / lineHeight));
			row.cells = row.cells.map((l) => (l.length > lines ? [...l.slice(0, lines - 1), `${l[lines - 1] ?? ''}…`] : l));
			row.height = lines * lineHeight + o.padding * 2;
		}
		if (row.height > left && pages.at(-1)!.length) {
			pages.push([]);
			left = usable(false);
		}
		pages.at(-1)!.push(row);
		left -= row.height;
	}
	return { widths, lineHeight, header, pages };
}

/** Spreadsheet cell → printable text. */
export function cellText(v: unknown): string {
	if (v === null || v === undefined) return '';
	if (v instanceof Date) return Number.isNaN(v.getTime()) ? '' : v.toISOString().slice(0, v.getUTCHours() || v.getUTCMinutes() ? 16 : 10).replace('T', ' ');
	if (typeof v === 'object') return JSON.stringify(v);
	return String(v);
}
