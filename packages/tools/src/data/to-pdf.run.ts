import { PDFDocument, rgb, StandardFonts } from '@cantoo/pdf-lib';
import { renameFile, ToolError, type RunFn } from '@tiffin/core';
import { readTable } from '../lib/data';
import { PDF_MIME, savePdf } from '../lib/pdf';
import { cellText, layoutTable, type LaidRow, type Measure } from '../lib/table-pdf';
import { bool, makeFile, num, str, throwIfAborted, u8Part } from '../lib/util';
import { winAnsi } from '../lib/winansi';

const SIZES: Record<string, [number, number]> = { a4: [595.28, 841.89], letter: [612, 792] };
const MAX_ROWS = 20_000;
const MARGIN = 36;
const PADDING = 4;
const NUMERIC = /^[-+]?[\d,.]+%?$|^[-+]?(Rs\.|[$€£])\s?[\d,.]+$/;

export const run: RunFn = async (files, params, ctx) => {
	const f = files[0]!;
	let table: Awaited<ReturnType<typeof readTable>>;
	try {
		table = await readTable(f);
	} catch (e) {
		throw new ToolError(`Couldn’t read “${f.name}” as a table.`, (e as Error).message);
	}
	if (!table.headers.length) throw new ToolError(`“${f.name}” has no rows to print.`);
	const doc = await PDFDocument.create({ updateMetadata: false });
	const font = await doc.embedFont(StandardFonts.Helvetica);
	const bold = await doc.embedFont(StandardFonts.HelveticaBold);
	const charset = new Set(font.getCharacterSet());
	let lost = 0;
	const clean = (s: string) => {
		const r = winAnsi(s, charset);
		lost += r.replaced;
		return r.text;
	};
	const headers = table.headers.map((h) => clean(h));
	const rows = table.rows.slice(0, MAX_ROWS).map((r) => table.headers.map((h) => clean(cellText(r[h]))));
	const measure: Measure = (t, size, b) => (b ? bold : font).widthOfTextAtSize(t, size);
	const fontSize = num(params.fontSize, 9);
	const [sw, sh] = SIZES[str(params.pageSize, 'a4')] ?? SIZES.a4!;
	let landscape = str(params.orientation, 'auto') === 'landscape';
	if (str(params.orientation, 'auto') === 'auto') {
		const natural = headers.map((h, c) => Math.max(measure(h, fontSize, true), ...rows.slice(0, 200).map((r) => measure(r[c] ?? '', fontSize))) + PADDING * 2);
		landscape = natural.reduce((s, w) => s + w, 0) > (sw - MARGIN * 2) * 1.1;
	}
	const [pw, ph] = landscape ? [sh, sw] : [sw, sh];
	const title = bool(params.title) ? clean(table.sheet ? `${f.name} — ${table.sheet}` : f.name) : '';
	const layout = layoutTable(headers, rows, { pageWidth: pw, pageHeight: ph, margin: MARGIN, fontSize, padding: PADDING, measure, titleHeight: title ? 30 : 0, footerHeight: 20 });
	const numeric = headers.map((_, c) => {
		const values = rows.slice(0, 500).map((r) => r[c] ?? '').filter(Boolean);
		return values.length > 0 && values.filter((v) => NUMERIC.test(v)).length >= values.length * 0.8;
	});
	const tableWidth = layout.widths.reduce((s, w) => s + w, 0);
	const grid = rgb(0.8, 0.81, 0.83);
	const zebra = bool(params.zebra);
	const total = layout.pages.length;

	layout.pages.forEach((body, pi) => {
		throwIfAborted(ctx.signal);
		ctx.progress(pi / total, `Page ${pi + 1} of ${total}`);
		const page = doc.addPage([pw, ph]);
		let y = ph - MARGIN;
		if (pi === 0 && title) {
			page.drawText(title, { x: MARGIN, y: y - 14, size: 14, font: bold, color: rgb(0.1, 0.1, 0.12), maxWidth: pw - MARGIN * 2 });
			y -= 30;
		}
		const drawRow = (row: LaidRow, header: boolean, shade: boolean) => {
			if (header || shade) page.drawRectangle({ x: MARGIN, y: y - row.height, width: tableWidth, height: row.height, color: header ? rgb(0.92, 0.93, 0.95) : rgb(0.975, 0.977, 0.982) });
			let x = MARGIN;
			row.cells.forEach((lines, c) => {
				const width = layout.widths[c]!;
				lines.forEach((line, li) => {
					const f2 = header ? bold : font;
					const tx = !header && numeric[c] ? x + width - PADDING - f2.widthOfTextAtSize(line, fontSize) : x + PADDING;
					page.drawText(line, { x: tx, y: y - PADDING - fontSize * 0.95 - li * layout.lineHeight, size: fontSize, font: f2, color: rgb(0.12, 0.12, 0.14) });
				});
				x += width;
			});
			y -= row.height;
			page.drawLine({ start: { x: MARGIN, y }, end: { x: MARGIN + tableWidth, y }, thickness: header ? 0.8 : 0.4, color: grid });
		};
		const top = y;
		page.drawLine({ start: { x: MARGIN, y }, end: { x: MARGIN + tableWidth, y }, thickness: 0.8, color: grid });
		drawRow(layout.header, true, false);
		body.forEach((row, ri) => drawRow(row, false, zebra && ri % 2 === 1));
		let x = MARGIN;
		for (const w of [0, ...layout.widths]) {
			x += w;
			page.drawLine({ start: { x, y: top }, end: { x, y }, thickness: 0.4, color: grid });
		}
		const label = `Page ${pi + 1} of ${total}`;
		page.drawText(label, { x: (pw - font.widthOfTextAtSize(label, 8)) / 2, y: MARGIN / 2, size: 8, font, color: rgb(0.45, 0.45, 0.5) });
	});
	ctx.log(`${f.name}: ${rows.length.toLocaleString()} rows × ${headers.length} columns → ${total} page${total === 1 ? '' : 's'} (${landscape ? 'landscape' : 'portrait'})`);
	if (table.rows.length > MAX_ROWS) ctx.log(`Only the first ${MAX_ROWS.toLocaleString()} rows were printed.`);
	if (lost) ctx.log(`${lost.toLocaleString()} character(s) outside Latin text printed as “?” — the built-in PDF font covers Latin only.`);
	return [makeFile(renameFile(f.name, { ext: 'pdf' }), PDF_MIME, u8Part(await savePdf(doc)))];
};
