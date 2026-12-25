/** A name and date strip on a photo: its layout, its drawing, and pixel sizes that suit a file-size limit. */
import { phrase, ToolError, uiLabel } from '@tiffin/core';
import { whole } from './amounts';
import { formatLongDate, parseISODate } from './dates';
import { fontFor } from './watermark';
import { wrapText } from './wrap';

export const DATE_FORMATS = ['DD-MM-YYYY', 'DD/MM/YYYY', 'DD.MM.YYYY', 'D Month YYYY'] as const;
export type DateFormat = (typeof DATE_FORMATS)[number];

export function dateText(iso: string, format: DateFormat): string {
	const date = parseISODate(iso);
	if (!date) return '';
	if (format === 'D Month YYYY') return formatLongDate(date);
	const separator = format[2]!;
	return [String(date.d).padStart(2, '0'), String(date.m).padStart(2, '0'), String(date.y).padStart(4, '0')].join(separator);
}

export interface StripOptions {
	name: string;
	/** As it should be printed; '' for no date. */
	date: string;
	place: 'over' | 'below';
	size: 'small' | 'medium' | 'large';
	/** White text on black instead of black on white. */
	dark: boolean;
}

export interface Strip {
	/** The finished picture. */
	width: number;
	height: number;
	/** Photo height inside it. */
	photo: number;
	/** The strip's first row and height. */
	top: number;
	depth: number;
	lines: { text: string; px: number; bold: boolean; middle: number }[];
}

export type MeasureText = (text: string, px: number, bold: boolean) => number;

const SCALE = { small: 0.062, medium: 0.078, large: 0.096 };
/** Below this many pixels letters stop being readable. */
const MIN_TEXT = 7;

export function stripLayout(width: number, height: number, o: StripOptions, measure: MeasureText): Strip {
	const name = o.name.trim().replace(/\s+/g, ' ');
	const date = o.date.trim();
	if (!name && !date) throw new ToolError('Enter a name, a date or both.');
	const base = Math.min(width, height) * SCALE[o.size];
	const room = width * 0.94;
	// Letters are drawn at whole-pixel sizes. Rounding up could push a long name past the edges.
	const fit = (text: string, px: number, bold: boolean) => Math.floor(Math.min(px, (px * room) / Math.max(1, measure(text, px, bold))));

	const rows: { text: string; px: number; bold: boolean }[] = [];
	if (name) {
		const px = fit(name, base, true);
		if (px >= base * 0.62) rows.push({ text: name, px, bold: true });
		else {
			// A long name reads better on two lines than shrunk to fit one.
			let size = base * 0.8;
			let lines = wrapText(name, room, (s) => measure(s, size, true));
			while (lines.length > 2 && size > MIN_TEXT) {
				size *= 0.92;
				lines = wrapText(name, room, (s) => measure(s, size, true));
			}
			for (const text of lines) rows.push({ text, px: size, bold: true });
		}
	}
	if (date) rows.push({ text: date, px: fit(date, base * 0.88, false), bold: false });
	if (rows.some((row) => row.px < MIN_TEXT)) throw new ToolError('This text is too small to read at this size. Shorten it or use a larger photo.');

	const pad = base * 0.3;
	const depth = Math.ceil(rows.reduce((sum, row) => sum + row.px * 1.24, 2 * pad));
	const over = o.place === 'over';
	const top = over ? height - depth : height;
	let y = top + pad;
	const lines = rows.map((row) => {
		const middle = y + row.px * 0.62;
		y += row.px * 1.24;
		return { ...row, middle };
	});
	return { width, height: over ? height : height + depth, photo: height, top, depth, lines };
}

type Canvas2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

export const measureOn = (g: Canvas2D): MeasureText => (text, px, bold) => {
	g.font = fontFor(bold ? 'sans-bold' : 'sans', px);
	return g.measureText(text).width;
};

/** Draws the photo and its strip on a canvas the size of `strip`. */
export function drawStrip(g: Canvas2D, photo: CanvasImageSource, strip: Strip, dark: boolean): void {
	const { width, height, top, depth } = strip;
	// JPG has no transparency, so a see-through picture gets white behind it.
	g.fillStyle = '#ffffff';
	g.fillRect(0, 0, width, height);
	g.imageSmoothingQuality = 'high';
	g.drawImage(photo, 0, 0, width, strip.photo);
	g.fillStyle = dark ? '#000000' : '#ffffff';
	g.fillRect(0, top, width, depth);
	g.fillStyle = dark ? '#ffffff' : '#000000';
	g.textAlign = 'center';
	g.textBaseline = 'middle';
	for (const line of strip.lines) {
		g.font = fontFor(line.bold ? 'sans-bold' : 'sans', line.px);
		g.fillText(line.text, width / 2, line.middle);
	}
}

export interface SizeRange {
	/** In KB, as entered. */
	min: number;
	max: number;
}

/**
 * Forms count a KB as 1,000 or 1,024 bytes. Keeping under max × 1,000 and over min × 1,024 satisfies both.
 */
export function sizeRange(minText: string, maxText: string): SizeRange {
	const max = whole(maxText, uiLabel('Largest size (KB)'), 5, 5000);
	const min = minText.trim() ? whole(minText, uiLabel('Smallest size (KB)'), 0, 5000) : 0;
	if (min * 1024 > max * 1000 * 0.98) throw new ToolError('Leave a wider gap between the smallest and largest size.');
	return { min, max };
}

/** Compressed bytes per pixel at which a portrait and small text still look clear. */
const CLEAR = 0.09;
export const LONGEST_SIDE = 2400;

/** Pixel size for a photo that has to fit `maxKB`: fewer, clearer pixels rather than a full-size smudge. */
export function fitPixels(width: number, height: number, maxKB: number): { width: number; height: number } {
	const k = Math.min(1, LONGEST_SIDE / Math.max(width, height), Math.sqrt((maxKB * 1000) / (CLEAR * width * height)));
	return { width: Math.max(1, Math.round(width * k)), height: Math.max(1, Math.round(height * k)) };
}

/** Said when even the smallest useful version is too big. */
export const tooBig = (maxKB: number) =>
	new ToolError(phrase('Couldn’t get this photo under {max} KB. Allow a larger file.', { max: maxKB }));
