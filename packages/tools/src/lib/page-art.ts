/**
 * Line work and text placed in millimetres from a page's top left corner. The print tools lay a page out
 * once, then draw the same art as vectors in a PDF (page-pdf.ts) and as SVG on screen, so a preview is what
 * prints. Nothing here needs the PDF library, which previews can then do without.
 */
import { phrase, ToolError } from '@tiffin/core';
import { MM } from './pdf-crop';
import type { PdfTextFonts, TextStyle } from './pdf-text';
import { papers, type Paper } from './print';

/** Sheets that home and office printers take. */
export const sheetPapers: Paper[] = [...papers.slice(0, 4), { label: 'US Legal', w: 215.9, h: 355.6 }];

export type PathStep = ['M' | 'L', number, number] | ['C', number, number, number, number, number, number] | ['Z'];

/** Paths drawn with one pen or fill. Colours are #rrggbb, lengths are millimetres. */
export interface Shape {
	path: PathStep[];
	stroke?: string;
	width?: number;
	dash?: number[];
	round?: boolean;
	fill?: string;
}

export interface Label extends TextStyle {
	text: string;
	x: number;
	/** The baseline. */
	y: number;
	/** Points. */
	size: number;
	align?: 'left' | 'center' | 'right';
	colour?: string;
	/** The width it prints at, for previews drawn in another copy of the font. */
	width?: number;
}

export interface PageArt {
	width: number;
	height: number;
	shapes: Shape[];
	labels: Label[];
	/** Printed upside down, for the backs of sheets a printer turns on the other edge. */
	turned?: boolean;
}

/** Far more than any page here needs, and small enough that every PDF reader draws it as a round dot. */
const DOT = 0.005;
/** Control points that turn a cubic curve into a quarter of a circle. */
const ARC = 0.5522847498;

export const line = (x1: number, y1: number, x2: number, y2: number): PathStep[] => [['M', x1, y1], ['L', x2, y2]];

/** Drawn with a round pen, which makes the dot as wide as the line. Some readers skip lines of no length. */
export const dot = (x: number, y: number) => line(x - DOT, y, x + DOT, y);

export function polygon(points: [number, number][]): PathStep[] {
	return [...points.map(([x, y], i): PathStep => [i ? 'L' : 'M', x, y]), ['Z']];
}

export const box = (x: number, y: number, w: number, h: number) =>
	polygon([[x, y], [x + w, y], [x + w, y + h], [x, y + h]]);

/** The outline of a thick line with round ends, and a circle when both ends meet. */
export function capsule(x1: number, y1: number, x2: number, y2: number, r: number): PathStep[] {
	const length = Math.hypot(x2 - x1, y2 - y1);
	const ux = length ? ((x2 - x1) / length) * r : r;
	const uy = length ? ((y2 - y1) / length) * r : 0;
	const k = ARC;
	// (ux, uy) points along the line and (-uy, ux) across it.
	const end = (x: number, y: number, s: 1 | -1): PathStep[] => [
		['C', x - s * uy + s * k * ux, y + s * ux + s * k * uy, x + s * ux - s * k * uy, y + s * uy + s * k * ux, x + s * ux, y + s * uy],
		['C', x + s * ux + s * k * uy, y + s * uy - s * k * ux, x + s * uy + s * k * ux, y - s * ux + s * k * uy, x + s * uy, y - s * ux]
	];
	return [['M', x1 - uy, y1 + ux], ['L', x2 - uy, y2 + ux], ...end(x2, y2, 1), ['L', x1 + uy, y1 - ux], ...end(x1, y1, -1), ['Z']];
}

export const circle = (x: number, y: number, r: number) => capsule(x, y, x, y, r);

/** Finer than any printer, without long fractions in the file. */
export const round = (n: number, places = 3) => {
	const f = 10 ** places;
	const r = Math.round(n * f) / f;
	return r || 0;
};

/** The `d` of an SVG path, in millimetres. */
export function svgPath(path: PathStep[]): string {
	return path.map(([step, ...at]) => step + (at as number[]).map((n) => round(n)).join(' ')).join('');
}

/** Scripts that run from right to left. The fonts have Hebrew letters, but a line that also holds a number or Latin would print in the wrong order. */
export const rightToLeft = /[\p{Script=Arabic}\p{Script=Hebrew}\p{Script=Syriac}\p{Script=Thaana}\p{Script=Nko}]/u;

/** Stop before printing text in the wrong order, or empty boxes in place of letters the fonts lack. */
export function requireGlyphs(fonts: PdfTextFonts, texts: Iterable<string>): void {
	const all = [...texts];
	const reversed = all.find((text) => rightToLeft.test(text));
	if (reversed) throw new ToolError(phrase('“{text}” has letters written from right to left, which can’t be printed here yet. Write it in another script.', { text: reversed.slice(0, 60) }));
	const missing = fonts.unsupported(all);
	if (missing.length) throw new ToolError(
		phrase('The PDF fonts can’t print “{letters}”.', { letters: missing.slice(0, 6).join(' ') }),
		'They cover Latin, Greek, Cyrillic and India’s main scripts. Change those letters and try again.'
	);
}

export interface FitOptions extends TextStyle {
	/** Millimetres. */
	width: number;
	height?: number;
	lines?: number;
	/** Points: the size to use when there's room, and the smallest that's still readable. */
	size: number;
	min: number;
	/** Baseline to baseline, as a multiple of the size. */
	leading?: number;
}

export interface FittedText {
	size: number;
	lines: string[];
	/** False when the text is still too big, or a word had to be split, at the smallest size. */
	fits: boolean;
}

/** The largest size, in half points, at which the text fits its box without splitting a word. */
export function fitText(fonts: PdfTextFonts, text: string, o: FitOptions): FittedText {
	const style: TextStyle = { bold: o.bold, italic: o.italic, family: o.family };
	const width = o.width * MM;
	const height = (o.height ?? Infinity) * MM;
	const leading = o.leading ?? 1.25;
	const at = (size: number) => {
		const lines = fonts.wrap(text, size, width, style);
		return lines.length <= (o.lines ?? Infinity) && lines.length * size * leading <= height + 1e-6 ? lines : null;
	};
	// Widths grow with the size, so one measurement shows where the widest word stops fitting.
	const widest = Math.max(0, ...text.split(/\s+/).map((word) => fonts.measure(word, 100, style))) / 100;
	let low = Math.ceil(o.min * 2);
	let high = Math.floor(Math.min(o.size, widest ? width / widest + 1e-6 : o.size) * 2);
	let best: FittedText | undefined;
	while (low <= high) {
		const middle = (low + high) >> 1;
		const lines = at(middle / 2);
		if (lines) {
			best = { size: middle / 2, lines, fits: true };
			low = middle + 1;
		} else high = middle - 1;
	}
	return best ?? { size: o.min, lines: fonts.wrap(text, o.min, width, style), fits: false };
}

/** Lines of fitted text as labels, from the baseline of the first line. */
export function textLines(
	fonts: PdfTextFonts,
	fitted: FittedText,
	at: Pick<Label, 'x' | 'y' | 'align' | 'colour' | 'bold' | 'italic' | 'family'>,
	leading = 1.25
): Label[] {
	const { size, lines } = fitted;
	return lines.flatMap((text, i) =>
		text ? [{ ...at, text, size, y: at.y + (i * size * leading) / MM, width: fonts.measure(text, size, at) / MM }] : []
	);
}
