import { PDFDocument, rgb, type PDFPage } from '@cantoo/pdf-lib';
import { phrase, ToolError } from '@tiffin/core';
import { pdfTextFonts, type AssetContext } from './pdf-text';
import { receiptText, type RentReceipts } from './rent-receipt';

const PAGE: [number, number] = [595.28, 841.89];
const MARGIN = 40;
const WIDTH = PAGE[0] - 2 * MARGIN;
const PER_PAGE = 3;
const GAP = 16;
const HEIGHT = (PAGE[1] - 2 * 30 - (PER_PAGE - 1) * GAP) / PER_PAGE;
const PAD = 14;
const LABEL = 84;
const STAMP = { width: 54, height: 62 };
const INK = rgb(0.08, 0.09, 0.11);
const MUTED = rgb(0.36, 0.38, 0.43);
const RULE = rgb(0.72, 0.74, 0.78);

/**
 * Three receipts to an A4 page, with a cutting line between them. "Rs." rather than ₹ keeps English receipts in the
 * PDF's built-in fonts, with nothing to download; names in Indian scripts load Tiffin's own fonts.
 */
export async function rentReceiptPdf(sheet: RentReceipts, assets: AssetContext): Promise<Uint8Array> {
	const doc = await PDFDocument.create();
	doc.setTitle('Rent receipts');
	doc.setProducer('Tiffin (on-device)');
	const typed = [sheet.tenant, sheet.landlord, sheet.address];
	const fonts = await pdfTextFonts(doc, assets, [...typed, 'Rent receipt 1234567890 of'], { bold: true });
	const missing = fonts.unsupported(typed);
	if (missing.length)
		throw new ToolError(
			phrase('The PDF fonts cannot print "{value}". Change those characters or use Print.', { value: missing.slice(0, 6).join(' ') })
		);
	const dashes = (page: PDFPage, y: number) =>
		page.drawLine({ start: { x: 0, y }, end: { x: PAGE[0], y }, thickness: 0.6, color: RULE, dashArray: [5, 5] });

	let page!: PDFPage;
	sheet.receipts.forEach((receipt, i) => {
		const text = receiptText(sheet, receipt);
		const slot = i % PER_PAGE;
		if (!slot) page = doc.addPage(PAGE);
		const top = PAGE[1] - 30 - slot * (HEIGHT + GAP);
		const bottom = top - HEIGHT;
		if (slot) dashes(page, top + GAP / 2);
		page.drawRectangle({ x: MARGIN, y: bottom, width: WIDTH, height: HEIGHT, borderColor: RULE, borderWidth: 0.8 });

		const left = MARGIN + PAD;
		const right = MARGIN + WIDTH - PAD;
		fonts.draw(page, text.heading, { x: left, y: top - 25, size: 14, bold: true, color: INK });
		fonts.draw(page, text.number, { x: right, y: top - 19, size: 9, align: 'right', color: MUTED });
		fonts.draw(page, text.date, { x: right, y: top - 31, size: 9, align: 'right', color: INK });
		page.drawLine({ start: { x: left, y: top - 38 }, end: { x: right, y: top - 38 }, thickness: 0.6, color: RULE });

		const line = bottom + 24;
		const plan = (size: number) => {
			let y = top - 54;
			const rows = text.lines.map(([name, value, bold]) => {
				// Lines level with the stamp stop short of it.
				const beside = sheet.stamp && y < bottom + 12 + STAMP.height + 8;
				const lines = fonts.wrap(value, size, right - left - LABEL - (beside ? STAMP.width + 12 : 0), { bold });
				const at = y;
				y -= size * 1.3 * lines.length + 2.5;
				return { name, lines, bold, y: at };
			});
			// Leave room to sign above the line.
			return y + size * 1.3 > line + 20 ? { rows, size } : null;
		};
		const laid = [10, 9, 8].map(plan).find((p) => !!p);
		if (!laid) throw new ToolError('These details don’t fit on a receipt. Shorten the address or the names.');
		for (const row of laid.rows) {
			fonts.draw(page, row.name, { x: left, y: row.y, size: 9, color: MUTED });
			row.lines.forEach((part, n) =>
				fonts.draw(page, part, { x: left + LABEL, y: row.y - n * laid.size * 1.3, size: laid.size, bold: row.bold, color: INK })
			);
		}

		// The signature goes on the right, beside the revenue stamp when there is one.
		if (sheet.stamp) {
			const at = { x: right - STAMP.width, y: bottom + 12 };
			page.drawRectangle({ ...at, ...STAMP, borderColor: MUTED, borderWidth: 0.7, borderDashArray: [3, 3] });
			for (const [n, word] of text.stamp.split(' ').entries())
				fonts.draw(page, word, { x: at.x + STAMP.width / 2, y: at.y + 34 - 10 * n, size: 7.5, align: 'center', color: MUTED });
		}
		const end = sheet.stamp ? right - STAMP.width - 10 : right;
		page.drawLine({ start: { x: end - 170, y: line }, end: { x: end, y: line }, thickness: 0.7, color: INK });
		fonts.draw(page, text.signature, { x: end, y: line - 11, size: 8, align: 'right', color: MUTED });
	});
	return doc.save();
}
