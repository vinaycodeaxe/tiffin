import { PDFDocument, rgb, type PDFPage } from '@cantoo/pdf-lib';
import { phrase, ToolError } from '@tiffin/core';
import type { BusinessDocument } from './business-docs';
import { pdfTextFonts, type AssetContext } from './pdf-text';

/** Unlike a compact report, a purchase request or credit must never shorten a cell to fit. */
export async function businessPdf(sheet: BusinessDocument, assets: AssetContext): Promise<Uint8Array> {
	const doc = await PDFDocument.create();
	doc.setTitle(sheet.title);
	doc.setProducer('Tiffin (on-device)');
	const texts = [sheet.title, ...sheet.details.flat(), ...sheet.columns, ...sheet.rows.flat(),
		...sheet.totals.flat(), ...sheet.notes.flat(), 'Page 1234567890 of'];
	const fonts = await pdfTextFonts(doc, assets, texts, { bold: true });
	const missing = fonts.unsupported(texts);
	if (missing.length) throw new ToolError(
		phrase('The PDF fonts cannot print "{value}". Change those characters or use Print.', {
			value: missing.slice(0, 6).join(' ')
		})
	);

	const ink = rgb(0.08, 0.13, 0.2);
	const accent = rgb(0.04, 0.32, 0.33);
	const band = rgb(0.91, 0.96, 0.96);
	const margin = 40;
	const width = 515;
	const widths = sheet.widths.map((weight) => width * weight / 100);
	let page: PDFPage;
	let y = 0;

	function newPage() {
		page = doc.addPage([595, 842]);
		page.drawRectangle({ x: margin, y: 798, width, height: 3, color: accent });
		fonts.draw(page, sheet.title, { x: margin, y: 770, size: 19, bold: true, color: accent });
		y = 748;
	}

	function pairs(items: [string, string][], totals = false) {
		for (const [label, value] of items) {
			const lines = fonts.wrap(value, 10, width - 158, { bold: totals });
			const height = 14 * lines.length + 6;
			if (y - height < 56) newPage();
			fonts.draw(page, label, { x: margin, y: y - 11, size: 9, color: accent, bold: true });
			for (const line of lines) {
				fonts.draw(page, line, {
					x: totals ? margin + width : margin + 158, y: y - 11, size: 10,
					align: totals ? 'right' : 'left', color: ink, bold: totals
				});
				y -= 14;
			}
			y -= 6;
		}
		y -= 10;
	}

	function row(values: string[], header = false) {
		const cells = values.map((v, i) => fonts.wrap(v, 9, widths[i]! - 12, { bold: header }));
		const height = 12 * Math.max(...cells.map((lines) => lines.length)) + 10;
		if (!header && y - height < 56) {
			newPage();
			row(sheet.columns, true);
		}
		if (y - height < 56) throw new ToolError('A row is too tall to print. Shorten the description or split it into two lines.');
		if (header) page.drawRectangle({ x: margin, y: y - height, width, height, color: band });
		let x = margin;
		cells.forEach((lines, i) => {
			const right = i === values.length - 1;
			for (const [j, line] of lines.entries()) {
				fonts.draw(page, line, {
					x: right ? x + widths[i]! - 6 : x + 6, y: y - 13 - j * 12, size: 9,
					bold: header, color: ink, align: right ? 'right' : 'left'
				});
			}
			x += widths[i]!;
		});
		y -= height;
		page.drawLine({ start: { x: margin, y }, end: { x: margin + width, y }, color: band, thickness: 1 });
	}

	newPage();
	pairs(sheet.details);
	if (y < 132) newPage();
	row(sheet.columns, true);
	for (const values of sheet.rows) row(values);
	y -= 12;
	if (y < 56 + 20 * sheet.totals.length) newPage();
	pairs(sheet.totals, true);
	pairs(sheet.notes);
	const pages = doc.getPages();
	pages.forEach((p, i) => {
		fonts.draw(p, `Page ${i + 1} of ${pages.length}`, { x: margin + width, y: 28, align: 'right', size: 8, color: ink });
	});
	return doc.save();
}
