import { PDFDocument, rgb, StandardFonts, type PDFFont, type PDFPage } from '@cantoo/pdf-lib';

export interface TableReport {
	title: string;
	subtitle?: string;
	/** Label → value pairs shown above the table. */
	summary: [string, string][];
	columns: string[];
	/** Per-column alignment (default: first column left, the rest right). */
	align?: ('left' | 'right')[];
	/** Relative column widths (default: equal). */
	widths?: number[];
	rows: string[][];
	footer?: string;
}

// Characters the standard PDF fonts (WinAnsi / Windows-1252) can draw beyond ASCII and Latin-1.
const CP1252_EXTRA = new Set('€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ');

/** Make text drawable with the built-in Helvetica (no font embedding needed). */
export function winAnsi(text: string): string {
	return text
		.replace(/₹\s?/g, 'Rs ')
		.replace(/[\u2212]/g, '-')
		.replace(/[\u2009\u202f\u2007]/g, ' ')
		.replace(/[^\n]/g, (ch) => {
			const c = ch.charCodeAt(0);
			return (c >= 0x20 && c <= 0x7e) || (c >= 0xa0 && c <= 0xff) || CP1252_EXTRA.has(ch) ? ch : '?';
		});
}

const A4: [number, number] = [595.28, 841.89];
const MARGIN = 40;
const INK = rgb(0.08, 0.09, 0.11);
const MUTED = rgb(0.38, 0.4, 0.45);
const RULE = rgb(0.82, 0.84, 0.87);
const BAND = rgb(0.95, 0.96, 0.97);

function fit(text: string, font: PDFFont, size: number, width: number): string {
	if (font.widthOfTextAtSize(text, size) <= width) return text;
	let t = text;
	while (t.length > 1 && font.widthOfTextAtSize(`${t}…`, size) > width) t = t.slice(0, -1);
	return `${t}…`;
}

/** A clean, paginated A4 table report (used for EMI schedules and GST invoices). */
export async function tablePdf(report: TableReport): Promise<Uint8Array> {
	const doc = await PDFDocument.create();
	doc.setTitle(winAnsi(report.title));
	doc.setProducer('Tiffin (on-device)');
	doc.setCreator('Tiffin');
	const font = await doc.embedFont(StandardFonts.Helvetica);
	const bold = await doc.embedFont(StandardFonts.HelveticaBold);
	const [W, H] = A4;
	const tableW = W - MARGIN * 2;
	const n = report.columns.length;
	const weights = report.widths?.length === n ? report.widths : new Array<number>(n).fill(1);
	const total = weights.reduce((a, b) => a + b, 0);
	const colW = weights.map((w) => (w / total) * tableW);
	const align = report.align ?? report.columns.map((_, i) => (i === 0 ? 'left' : 'right'));
	const size = 8.5;
	const rowH = 14;

	const pages: PDFPage[] = [];
	let page!: PDFPage;
	let y = 0;

	const header = () => {
		let x = MARGIN;
		page.drawRectangle({ x: MARGIN, y: y - 4, width: tableW, height: rowH + 2, color: BAND });
		report.columns.forEach((c, i) => {
			const text = fit(winAnsi(c), bold, size, colW[i]! - 6);
			const tw = bold.widthOfTextAtSize(text, size);
			page.drawText(text, { x: align[i] === 'right' ? x + colW[i]! - 3 - tw : x + 3, y, size, font: bold, color: INK });
			x += colW[i]!;
		});
		y -= rowH + 2;
	};

	const newPage = (first: boolean) => {
		page = doc.addPage(A4);
		pages.push(page);
		y = H - MARGIN;
		if (first) {
			page.drawText(winAnsi(report.title), { x: MARGIN, y: y - 18, size: 18, font: bold, color: INK });
			y -= 30;
			if (report.subtitle) {
				page.drawText(winAnsi(report.subtitle), { x: MARGIN, y: y - 10, size: 10, font, color: MUTED });
				y -= 20;
			}
			y -= 6;
			for (const [label, value] of report.summary) {
				page.drawText(winAnsi(label), { x: MARGIN, y, size: 10, font, color: MUTED });
				page.drawText(winAnsi(value), { x: MARGIN + 190, y, size: 10, font: bold, color: INK });
				y -= 15;
			}
			y -= 12;
		} else {
			y -= 8;
		}
		header();
	};

	newPage(true);
	for (const row of report.rows) {
		if (y < MARGIN + 28) newPage(false);
		let x = MARGIN;
		row.forEach((cell, i) => {
			if (i >= n) return;
			const text = fit(winAnsi(cell), font, size, colW[i]! - 6);
			const tw = font.widthOfTextAtSize(text, size);
			page.drawText(text, { x: align[i] === 'right' ? x + colW[i]! - 3 - tw : x + 3, y, size, font, color: INK });
			x += colW[i]!;
		});
		page.drawLine({ start: { x: MARGIN, y: y - 4 }, end: { x: MARGIN + tableW, y: y - 4 }, thickness: 0.4, color: RULE });
		y -= rowH;
	}

	const footer = winAnsi(report.footer ?? 'Calculated on your device with Tiffin. Figures are estimates; check with your lender or adviser.');
	pages.forEach((p, i) => {
		p.drawText(fit(footer, font, 7.5, tableW - 70), { x: MARGIN, y: MARGIN - 18, size: 7.5, font, color: MUTED });
		const label = `Page ${i + 1} of ${pages.length}`;
		p.drawText(label, { x: W - MARGIN - font.widthOfTextAtSize(label, 7.5), y: MARGIN - 18, size: 7.5, font, color: MUTED });
	});
	return doc.save();
}
