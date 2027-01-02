import {
	LineCapStyle, LineJoinStyle, lineTo, moveTo, PDFDocument, popGraphicsState, pushGraphicsState,
	rgb, setLineCap, setLineJoin, setLineWidth, setStrokingRgbColor, stroke
} from '@cantoo/pdf-lib';
import { phrase, renameFile, ToolError, type TFile } from '@tiffin/core';
import { displayToPdf, visiblePage } from './pdf-edit';
import { checkedPdf, reviewPdf } from './pdf-review';
import { flattenSignatures } from './pdf-signatures';
import { isWinAnsi, pdfTextFonts, type AssetContext, type PdfTextFonts } from './pdf-text';
import { throwIfAborted, tick } from './util';

export interface Point { x: number; y: number }
interface Size { width: number; height: number }
/** Page numbers start at 1. Coordinates are measured from the displayed page's top left. */
export type Mark =
	| ({ kind: 'highlight'; page: number } & Point & Size)
	| { kind: 'pen'; page: number; points: Point[] }
	| ({ kind: 'note'; page: number; text: string } & Point & Size);

export const MARK_LIMIT = 200;
export const STROKE_LIMIT = 2000;
export const POINT_LIMIT = 30_000;
export const NOTE_SIZE = 14;
export const NOTE_BASELINE = 17;

function requireGlyphs(fonts: PdfTextFonts, texts: string[]) {
	if (fonts.unsupported(texts).length)
		throw new ToolError('This note contains unsupported characters.', 'Use Latin letters, India’s scripts and common symbols, without emoji.');
}

export async function placeNote(page: number, position: Point, size: Size, text: string, assets: AssetContext): Promise<Mark> {
	text = text.trim();
	if (!text || text.length > 120 || /[\r\n]/.test(text)) throw new ToolError('Enter a single line of up to 120 characters for this note.');
	const fonts = await pdfTextFonts(await PDFDocument.create(), assets, [text]);
	requireGlyphs(fonts, [text]);
	const width = Math.ceil(fonts.measure(text, NOTE_SIZE)) + 10;
	const height = 24;
	if (width > size.width || height > size.height) throw new ToolError('This note does not fit on the page.', 'Try a shorter note.');
	return {
		kind: 'note', page, text, width, height,
		x: Math.min(size.width - width, Math.max(0, position.x)),
		y: Math.min(size.height - height, Math.max(0, position.y))
	};
}

/** Draw into a fresh copy every time: even after previewing an export, Undo applies to the original. */
export async function annotatePdf(file: TFile, marks: Mark[], assets: AssetContext, signal: AbortSignal) {
	if (!marks.length || marks.length > MARK_LIMIT) throw new ToolError(phrase('Add between 1 and {MARK_LIMIT} marks.', { MARK_LIMIT }));
	const { doc } = await reviewPdf(file, signal);
	await flattenSignatures(doc);
	const texts = marks.flatMap((m) => m.kind === 'note' ? [m.text] : []);
	const fonts = await pdfTextFonts(doc, assets, texts);
	requireGlyphs(fonts, texts);
	// A later note in another script must not change how a Latin note was measured.
	const latin = fonts.shaped ? await pdfTextFonts(doc, assets, []) : fonts;
	let pointCount = 0;
	for (const [i, mark] of marks.entries()) {
		if (i % 10 === 0) await tick();
		throwIfAborted(signal);
		if (mark.page < 1 || mark.page > doc.getPageCount()) throw new ToolError('A marked page is missing.');
		const page = doc.getPage(mark.page - 1);
		const { geometry, width, height } = visiblePage(page, mark.page - 1);
		function at(x: number, y: number) {
			if (!(x >= 0 && x <= width + 1e-6 && y >= 0 && y <= height + 1e-6)) throw new ToolError('A mark falls outside the visible page.');
			return displayToPdf(geometry, x, y);
		}
		if (mark.kind === 'pen') {
			if (mark.points.length < 2 || mark.points.length > STROKE_LIMIT) throw new ToolError('Use a shorter stroke with at least two points.');
			pointCount += mark.points.length;
			if (pointCount > POINT_LIMIT) throw new ToolError('Too many pen points for one copy. Undo some strokes.');
			const path = mark.points.map((point, i) => {
				const { x, y } = at(point.x, point.y);
				return i === 0 ? moveTo(x, y) : lineTo(x, y);
			});
			page.pushOperators(
				pushGraphicsState(), setStrokingRgbColor(0.76, 0.09, 0.15), setLineWidth(2.5),
				setLineCap(LineCapStyle.Round), setLineJoin(LineJoinStyle.Round), ...path, stroke(), popGraphicsState()
			);
			continue;
		}
		if (!(mark.width > 0 && mark.height > 0)) throw new ToolError('A mark has no visible area.');
		const top = at(mark.x, mark.y);
		const bottom = at(mark.x + mark.width, mark.y + mark.height);
		page.drawRectangle({
			x: Math.min(top.x, bottom.x), y: Math.min(top.y, bottom.y),
			width: Math.abs(top.x - bottom.x), height: Math.abs(top.y - bottom.y),
			color: mark.kind === 'note' ? rgb(1, 0.95, 0.64) : rgb(1, 0.82, 0),
			opacity: mark.kind === 'note' ? 1 : 0.4
		});
		if (mark.kind === 'note') {
			const face = isWinAnsi(mark.text) ? latin : fonts;
			if (!mark.text.trim() || face.measure(mark.text, NOTE_SIZE) + 5 > mark.width)
				throw new ToolError('A note does not fit on the page.', 'Undo the note and try a shorter one.');
			const baseline = at(mark.x + 5, mark.y + NOTE_BASELINE);
			face.draw(page, mark.text, { ...baseline, size: NOTE_SIZE, rotate: geometry.rotation, color: rgb(0.1, 0.13, 0.2) });
		}
	}
	return checkedPdf(doc, doc.getPages(), renameFile(file.name, { suffix: 'annotated', ext: 'pdf' }), signal);
}
