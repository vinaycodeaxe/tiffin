import { PDFDocument, rgb, type PDFPage } from '@cantoo/pdf-lib';
import { graphemes, pdfTextFonts, type AssetContext } from './pdf-text';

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
const FOOTER = 'Calculated on your device with Tiffin. Figures are estimates; check with your lender or adviser.';

/** The report with every text made drawable by the standard fonts. */
function standard(report: TableReport): TableReport {
	return {
		...report,
		title: winAnsi(report.title),
		subtitle: report.subtitle === undefined ? undefined : winAnsi(report.subtitle),
		summary: report.summary.map(([k, v]) => [winAnsi(k), winAnsi(v)]),
		columns: report.columns.map(winAnsi),
		rows: report.rows.map((r) => r.map(winAnsi)),
		footer: winAnsi(report.footer ?? FOOTER)
	};
}

/**
 * A clean, paginated A4 table report (used for EMI schedules and GST invoices). With `assets` (where
 * Tiffin's fonts load from) it prints ₹ and India's scripts as typed; without, in the standard fonts.
 */
export async function tablePdf(input: TableReport, assets?: AssetContext): Promise<Uint8Array> {
	const report = assets ? input : standard(input);
	const footer = report.footer ?? FOOTER;
	const doc = await PDFDocument.create();
	doc.setTitle(report.title);
	doc.setProducer('Tiffin (on-device)');
	doc.setCreator('Tiffin');
	const texts = [report.title, report.subtitle ?? '', ...report.summary.flat(), ...report.columns, ...report.rows.flat(), footer, 'Page 1 of 9'];
	const fonts = await pdfTextFonts(doc, assets, texts, { bold: true });
	const [W, H] = A4;
	const tableW = W - MARGIN * 2;
	const n = report.columns.length;
	const weights = report.widths?.length === n ? report.widths : new Array<number>(n).fill(1);
	const total = weights.reduce((a, b) => a + b, 0);
	const colW = weights.map((w) => (w / total) * tableW);
	const align = report.align ?? report.columns.map((_, i) => (i === 0 ? 'left' : 'right'));
	const size = 8.5;
	const rowH = 14;
	/** The text, cut short with “…” (between letters) if it's wider than `width`. */
	const fit = (text: string, size: number, width: number, bold = false): string => {
		if (fonts.measure(text, size, { bold }) <= width) return text;
		const parts = graphemes(text);
		while (parts.length > 1 && fonts.measure(`${parts.join('')}…`, size, { bold }) > width) parts.pop();
		return `${parts.join('')}…`;
	};

	const pages: PDFPage[] = [];
	let page!: PDFPage;
	let y = 0;

	const cells = (row: string[], bold: boolean) => {
		let x = MARGIN;
		row.forEach((cell, i) => {
			if (i >= n) return;
			const text = fit(cell, size, colW[i]! - 6, bold);
			const right = align[i] === 'right';
			fonts.draw(page, text, { x: right ? x + colW[i]! - 3 : x + 3, y, size, bold, align: right ? 'right' : 'left', color: INK });
			x += colW[i]!;
		});
	};

	const header = () => {
		page.drawRectangle({ x: MARGIN, y: y - 4, width: tableW, height: rowH + 2, color: BAND });
		cells(report.columns, true);
		y -= rowH + 2;
	};

	const newPage = (first: boolean) => {
		page = doc.addPage(A4);
		pages.push(page);
		y = H - MARGIN;
		if (first) {
			fonts.draw(page, report.title, { x: MARGIN, y: y - 18, size: 18, bold: true, color: INK });
			y -= 30;
			if (report.subtitle) {
				fonts.draw(page, report.subtitle, { x: MARGIN, y: y - 10, size: 10, color: MUTED });
				y -= 20;
			}
			y -= 6;
			for (const [label, value] of report.summary) {
				fonts.draw(page, label, { x: MARGIN, y, size: 10, color: MUTED });
				fonts.draw(page, value, { x: MARGIN + 190, y, size: 10, bold: true, color: INK });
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
		cells(row, false);
		page.drawLine({ start: { x: MARGIN, y: y - 4 }, end: { x: MARGIN + tableW, y: y - 4 }, thickness: 0.4, color: RULE });
		y -= rowH;
	}

	pages.forEach((p, i) => {
		fonts.draw(p, fit(footer, 7.5, tableW - 70), { x: MARGIN, y: MARGIN - 18, size: 7.5, color: MUTED });
		fonts.draw(p, `Page ${i + 1} of ${pages.length}`, { x: W - MARGIN, y: MARGIN - 18, size: 7.5, align: 'right', color: MUTED });
	});
	return doc.save();
}
