import { PDFDocument, rgb } from '@cantoo/pdf-lib';
import { formatCount, messageDetail, phrase, renameFile, ToolError, type RunFn } from '@tiffin/core';
import { readTable } from '../lib/data';
import { PDF_MIME, savePdf } from '../lib/pdf';
import { pdfTextFonts } from '../lib/pdf-text';
import { cellText, layoutTable, type LaidRow, type Measure } from '../lib/table-pdf';
import { bool, makeFile, num, str, throwIfAborted, u8Part } from '../lib/util';

const SIZES: Record<string, [number, number]> = { a4: [595.28, 841.89], letter: [612, 792] };
const MAX_ROWS = 20_000;
const MARGIN = 36;
const PADDING = 4;
const NUMERIC = /^[-+]?[\d,.]+%?$|^[-+]?(Rs\.|[$€£₹])\s?[\d,.]+$/;

export const run: RunFn = async (files, params, ctx) => {
	const f = files[0]!;
	let table: Awaited<ReturnType<typeof readTable>>;
	try {
		table = await readTable(f);
	} catch (e) {
		throw new ToolError(phrase('Couldn’t read “{name}” as a table.', { name: f.name }), messageDetail(e));
	}
	if (!table.headers.length) throw new ToolError(phrase('“{name}” has no rows to print.', { name: f.name }));
	const doc = await PDFDocument.create({ updateMetadata: false });
	const headers = table.headers;
	const rows = table.rows.slice(0, MAX_ROWS).map((r) => table.headers.map((h) => cellText(r[h])));
	const title = bool(params.title) ? (table.sheet ? `${f.name} — ${table.sheet}` : f.name) : '';
	// Latin tables print in the built-in Helvetica; other scripts are shaped and set in Tiffin's fonts.
	const texts = [title, ...headers, ...rows.flat()];
	const fonts = await pdfTextFonts(doc, ctx, texts, { bold: true });
	const missing = fonts.unsupported(texts);
	const measure: Measure = (t, size, b) => fonts.measure(t, size, { bold: b });
	const fontSize = num(params.fontSize, 9);
	const [sw, sh] = SIZES[str(params.pageSize, 'a4')] ?? SIZES.a4!;
	let landscape = str(params.orientation, 'auto') === 'landscape';
	if (str(params.orientation, 'auto') === 'auto') {
		const natural = headers.map((h, c) => Math.max(measure(h, fontSize, true), ...rows.slice(0, 200).map((r) => measure(r[c] ?? '', fontSize))) + PADDING * 2);
		landscape = natural.reduce((s, w) => s + w, 0) > (sw - MARGIN * 2) * 1.1;
	}
	const [pw, ph] = landscape ? [sh, sw] : [sw, sh];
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
		ctx.progress(pi / total, phrase('Page {value} of {total}', { value: pi + 1, total }));
		const page = doc.addPage([pw, ph]);
		let y = ph - MARGIN;
		if (pi === 0 && title) {
			// One line, made smaller if the name is long.
			const size = Math.min(14, (14 * (pw - MARGIN * 2)) / Math.max(1, fonts.measure(title, 14, { bold: true })));
			fonts.draw(page, title, { x: MARGIN, y: y - 14, size, bold: true, color: rgb(0.1, 0.1, 0.12) });
			y -= 30;
		}
		const drawRow = (row: LaidRow, header: boolean, shade: boolean) => {
			if (header || shade) page.drawRectangle({ x: MARGIN, y: y - row.height, width: tableWidth, height: row.height, color: header ? rgb(0.92, 0.93, 0.95) : rgb(0.975, 0.977, 0.982) });
			let x = MARGIN;
			row.cells.forEach((lines, c) => {
				const width = layout.widths[c]!;
				lines.forEach((line, li) => {
					const tx = !header && numeric[c] ? x + width - PADDING - fonts.measure(line, fontSize) : x + PADDING;
					fonts.draw(page, line, { x: tx, y: y - PADDING - fontSize * 0.95 - li * layout.lineHeight, size: fontSize, bold: header, color: rgb(0.12, 0.12, 0.14) });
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
		fonts.draw(page, label, { x: pw / 2, y: MARGIN / 2, size: 8, align: 'center', color: rgb(0.45, 0.45, 0.5) });
	});
	ctx.log(
		phrase(
			total === 1
				? '{name}: {count} rows × {count2} columns → {total} page ({value2})'
				: '{name}: {count} rows × {count2} columns → {total} pages ({value2})',
			{
				name: f.name,
				count: formatCount(rows.length),
				count2: headers.length,
				total,
				value2: landscape ? phrase('landscape') : phrase('portrait')
			}
		)
	);
	if (table.rows.length > MAX_ROWS) ctx.log(
		phrase('Only the first {MAX_ROWS} rows were printed.', { MAX_ROWS: formatCount(MAX_ROWS) })
	);
	if (missing.length) ctx.log(
		phrase('Tiffin’s fonts don’t have {value}{value2}: printed as empty boxes.', {
			value: missing.slice(0, 10).join(' '),
			value2: missing.length > 10 ? ' …' : ''
		})
	);
	return [makeFile(renameFile(f.name, { ext: 'pdf' }), PDF_MIME, u8Part(await savePdf(doc)))];
};
