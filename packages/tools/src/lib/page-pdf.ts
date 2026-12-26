/** Page art drawn into PDFs, which ask to be printed at their actual size. */
import {
	appendBezierCurve,
	closePath,
	concatTransformationMatrix,
	fill,
	fillAndStroke,
	LineCapStyle,
	lineTo,
	moveTo,
	PDFDocument,
	popGraphicsState,
	PrintScaling,
	pushGraphicsState,
	rgb,
	setDashPattern,
	setFillingColor,
	setLineCap,
	setLineWidth,
	setStrokingColor,
	stroke,
	type PDFOperator,
	type PDFPage
} from '@cantoo/pdf-lib';
import { round, type PageArt, type PathStep, type Shape } from './page-art';
import { MM } from './pdf-crop';
import type { PdfTextFonts } from './pdf-text';

export function inkColour(colour: string) {
	const n = /^#[0-9a-f]{6}$/i.test(colour) ? parseInt(colour.slice(1), 16) : 0;
	return rgb((n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255);
}

/** A path in points for a page this many millimetres tall, where y runs up from the bottom. */
export function pathOperators(path: PathStep[], height: number): PDFOperator[] {
	const x = (n: number) => round(n * MM);
	const y = (n: number) => round((height - n) * MM);
	return path.map((step) => {
		if (step[0] === 'M') return moveTo(x(step[1]), y(step[2]));
		if (step[0] === 'L') return lineTo(x(step[1]), y(step[2]));
		if (step[0] === 'C') return appendBezierCurve(x(step[1]), y(step[2]), x(step[3]), y(step[4]), x(step[5]), y(step[6]));
		return closePath();
	});
}

export function shapeOperators(shapes: Shape[], height: number): PDFOperator[] {
	const ops: PDFOperator[] = [];
	for (const shape of shapes) {
		if (!shape.path.length) continue;
		ops.push(pushGraphicsState());
		if (shape.fill) ops.push(setFillingColor(inkColour(shape.fill)));
		if (shape.stroke) {
			ops.push(setStrokingColor(inkColour(shape.stroke)), setLineWidth(round((shape.width ?? 0.2) * MM)));
			if (shape.round) ops.push(setLineCap(LineCapStyle.Round));
			if (shape.dash) ops.push(setDashPattern(shape.dash.map((n) => round(n * MM)), 0));
		}
		ops.push(...pathOperators(shape.path, height));
		ops.push(shape.fill ? (shape.stroke ? fillAndStroke() : fill()) : stroke(), popGraphicsState());
	}
	return ops;
}

export function drawArt(page: PDFPage, art: PageArt, fonts?: PdfTextFonts): void {
	if (art.turned) page.pushOperators(pushGraphicsState(), concatTransformationMatrix(-1, 0, 0, -1, round(art.width * MM), round(art.height * MM)));
	page.pushOperators(...shapeOperators(art.shapes, art.height));
	for (const { text, x, y, size, align, colour, bold, italic, family } of art.labels)
		fonts!.draw(page, text, {
			x: x * MM, y: (art.height - y) * MM, size, align, bold, italic, family, color: inkColour(colour ?? '#000000')
		});
	if (art.turned) page.pushOperators(popGraphicsState());
}

export const addSheet = (doc: PDFDocument, art: { width: number; height: number }) => doc.addPage([art.width * MM, art.height * MM]);

/** A PDF that asks the print dialog for actual size, so its measurements survive printing. */
export async function printDocument(title: string): Promise<PDFDocument> {
	const doc = await PDFDocument.create();
	doc.setTitle(title);
	doc.setProducer('Tiffin (on-device)');
	doc.catalog.getOrCreateViewerPreferences().setPrintScaling(PrintScaling.None);
	return doc;
}
