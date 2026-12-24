/** One picture or page spread over ordinary sheets at a chosen final size, to trim and join into a poster. */
import { clip, endPath, popGraphicsState, pushGraphicsState, rectangle, type PDFDocument } from '@cantoo/pdf-lib';
import { phrase, ToolError, type UiMessage } from '@tiffin/core';
import { addSheet, box, circle, drawArt, line, printDocument, type Label, type PageArt, type Shape } from './page-art';
import { savePdf } from './pdf';
import { MM } from './pdf-crop';
import { StandardTextFonts } from './pdf-text';
import type { DrawPicture } from './picture';
import { pageSize, type Paper } from './print';
import { throwIfAborted, tick } from './util';

export const MAX_SHEETS = 200;
export const MAX_SIDE_MM = 10_000;

/** Lengths are millimetres. */
export interface PosterPaper {
	paper: Paper;
	turn: 'auto' | 'portrait' | 'landscape';
	/** Blank edge on every sheet, which most printers can't print on anyway. */
	margin: number;
	/** Printed on both of two neighbours, to glue one over the other. */
	overlap: number;
}

export interface PosterSheet {
	/** Row letter and column number, such as B3. */
	name: string;
	row: number;
	column: number;
	/** The part of the poster on this sheet, from the poster's top left corner. */
	x: number;
	y: number;
	width: number;
	height: number;
}

export interface PosterPlan {
	width: number;
	height: number;
	columns: number;
	rows: number;
	margin: number;
	/** From one sheet's edge to the next one's, across and down. */
	stepX: number;
	stepY: number;
	sheet: { w: number; h: number };
	landscape: boolean;
	sheets: PosterSheet[];
}

/** A, B … Z, AA, AB: rows of a poster several metres tall run past the alphabet. */
export function rowName(row: number): string {
	let name = '';
	for (let n = row + 1; n > 0; n = Math.floor((n - 1) / 26)) name = String.fromCharCode(65 + ((n - 1) % 26)) + name;
	return name;
}

function steps({ paper, margin, overlap }: PosterPaper, landscape: boolean) {
	const sheet = pageSize(paper, landscape);
	return { sheet, areaX: sheet.w - 2 * margin, areaY: sheet.h - 2 * margin, stepX: sheet.w - 2 * margin - overlap, stepY: sheet.h - 2 * margin - overlap };
}

function checkPaper(o: PosterPaper) {
	if (!(o.margin >= 5 && o.margin <= 40)) throw new ToolError('Use a printer margin from 5 to 40 mm.');
	if (!(o.overlap >= 0 && o.overlap <= 50)) throw new ToolError('Use an overlap from 0 to 50 mm.');
	const { stepX, stepY } = steps(o, false);
	if (Math.min(stepX, stepY) < 30) throw new ToolError('The margin and overlap leave too little of each sheet. Reduce them.');
}

const turns = (o: PosterPaper) => (o.turn === 'auto' ? [false, true] : [o.turn === 'landscape']);
/** Sheets needed along one side. A hair over a whole number of sheets is a rounding error, not another sheet. */
const count = (length: number, step: number, overlap: number) => Math.max(1, Math.ceil((length - overlap) / step - 1e-6));

export function posterPlan(width: number, height: number, o: PosterPaper): PosterPlan {
	checkPaper(o);
	if (![width, height].every((n) => Number.isFinite(n) && n >= 20 && n <= MAX_SIDE_MM))
		throw new ToolError('Choose a finished size from 2 cm to 10 m on each side.');
	const [plan] = turns(o)
		.map((landscape) => {
			const s = steps(o, landscape);
			return { ...s, landscape, columns: count(width, s.stepX, o.overlap), rows: count(height, s.stepY, o.overlap) };
		})
		.sort((a, b) => a.columns * a.rows - b.columns * b.rows);
	const { columns, rows, stepX, stepY, areaX, areaY, sheet, landscape } = plan!;
	if (columns * rows > MAX_SHEETS) throw new ToolError(
		phrase('That needs {count} sheets. Choose a smaller poster or larger paper, up to {most} sheets.', { count: columns * rows, most: MAX_SHEETS })
	);
	const sheets: PosterSheet[] = [];
	for (let row = 0; row < rows; row++) for (let column = 0; column < columns; column++) {
		const x = column * stepX;
		const y = row * stepY;
		sheets.push({ name: rowName(row) + (column + 1), row, column, x, y, width: Math.min(areaX, width - x), height: Math.min(areaY, height - y) });
	}
	return { width, height, columns, rows, margin: o.margin, stepX, stepY, sheet, landscape, sheets };
}

/** The largest size, in millimetres, that a picture of this shape reaches on so many sheets, and which way they turn. */
export function sizeOnSheets(columns: number, rows: number, aspect: number, o: PosterPaper): { width: number; height: number; turn: 'portrait' | 'landscape' } {
	checkPaper(o);
	if (![columns, rows].every((n) => Number.isInteger(n) && n >= 1 && n <= 20)) throw new ToolError('Use 1 to 20 sheets across and down.');
	const [best] = turns(o)
		.map((landscape) => {
			const s = steps(o, landscape);
			const width = Math.min(columns * s.stepX + o.overlap, (rows * s.stepY + o.overlap) * aspect);
			return { width, height: width / aspect, turn: landscape ? 'landscape' as const : 'portrait' as const };
		})
		.sort((a, b) => b.width - a.width);
	return best!;
}

/** Eyes can't separate details finer than about a sixtieth of a degree, so distance hides low resolution. */
export function sharpness(pixels: number, mm: number) {
	const ppi = pixels / (mm / 25.4);
	return { ppi, metres: (3437.75 * 25.4) / ppi / 1000 };
}

/** What the picture's own pixels allow at this size. */
export function sharpnessNote(pixels: { width: number; height: number }, plan: Pick<PosterPlan, 'width'>): { warn: boolean; text: UiMessage } {
	const { ppi, metres } = sharpness(pixels.width, plan.width);
	const values = { ppi: Math.round(ppi), metres: metres < 10 ? metres.toFixed(1) : Math.round(metres) };
	if (ppi >= 150) return { warn: false, text: phrase('Sharp up close, at {ppi} pixels per inch.', values) };
	if (ppi >= 80) return { warn: false, text: phrase('Sharp from about {metres} m away, at {ppi} pixels per inch.', values) };
	const cm = (n: number) => Math.max(1, Math.floor((n / 100) * 2.54));
	return {
		warn: true,
		text: phrase('This picture is small for a poster this size. At {ppi} pixels per inch it looks blurred closer than about {metres} m. For a sharper print keep it within {width} × {height} cm, or use a larger picture.', {
			...values, width: cm(pixels.width), height: cm(pixels.height)
		})
	};
}

export interface PosterExtras {
	marks: boolean;
	/** A first page that shows how the sheets go together. */
	guide: boolean;
}

/** Trim marks at the corners of the printed part, and dashes where the next sheet's edge goes. */
export function sheetArt(plan: PosterPlan, s: PosterSheet, marks: boolean): PageArt {
	const { margin: m, sheet, stepX, stepY, columns, rows } = plan;
	const shapes: Shape[] = [];
	const labels: Label[] = [];
	if (marks) {
		const near = 1;
		const far = Math.min(5, m - 0.5);
		const [l, t, r, b] = [m, m, m + s.width, m + s.height];
		const corners = [l, r].flatMap((x) => [...line(x, t - far, x, t - near), ...line(x, b + near, x, b + far)]);
		corners.push(...[t, b].flatMap((y) => [...line(l - far, y, l - near, y), ...line(r + near, y, r + far, y)]));
		shapes.push({ path: corners, stroke: '#222222', width: 0.2 });
		const joins = [];
		if (s.column + 1 < columns && r - (m + stepX) > 0.01) joins.push(...line(m + stepX, t - far, m + stepX, t - near), ...line(m + stepX, b + near, m + stepX, b + far));
		if (s.row + 1 < rows && b - (m + stepY) > 0.01) joins.push(...line(l - far, m + stepY, l - near, m + stepY), ...line(r + near, m + stepY, r + far, m + stepY));
		if (joins.length) shapes.push({ path: joins, stroke: '#222222', width: 0.35, dash: [0.9, 0.6] });
		labels.push({ text: `${s.name}   ${s.row * columns + s.column + 1}/${plan.sheets.length}`, x: m + 3, y: sheet.h - m + 4, size: 8, colour: '#444444' });
	}
	return { width: sheet.w, height: sheet.h, shapes, labels };
}

const STEPS = [
	'1. Print every page at actual size (100%), on one side of the paper.',
	'2. Trim the left edge of each sheet that has a neighbour on its left, and the top',
	'    edge of each sheet that has a neighbour above. Cut along the solid marks.',
	'3. Join the sheets in order. Glue each trimmed edge over the sheet before it, so',
	'    the edge meets the dashed marks.'
];

/** A small picture of the poster with each sheet's name on it, and where to draw the picture. */
export function guideArt(plan: PosterPlan, unit: 'cm' | 'in'): { art: PageArt; place: { x: number; y: number; width: number; height: number } } {
	const { w, h } = plan.sheet;
	const m = Math.max(12, plan.margin);
	const size = (mm: number) => (unit === 'in' ? (mm / 25.4).toFixed(1) : (mm / 10).toFixed(1)).replace(/\.0$/, '');
	const text = Math.min(9, ((w - 2 * m) / 128) * 9);
	const labels: Label[] = [
		{ text: `Poster guide: ${size(plan.width)} × ${size(plan.height)} ${unit}`, x: m, y: m + 5, size: 15, bold: true },
		{ text: `${plan.columns} across × ${plan.rows} down, ${plan.sheets.length} ${plan.sheets.length === 1 ? 'sheet' : 'sheets'}`, x: m, y: m + 11, size: 10 },
		...STEPS.map((step, i): Label => ({ text: step, x: m, y: h - m - (STEPS.length - 1 - i) * text * 0.5, size: text }))
	];
	const top = m + 16;
	const room = h - m - STEPS.length * text * 0.5 - 4 - top;
	const scale = Math.min((w - 2 * m) / plan.width, room / plan.height);
	const place = { x: (w - plan.width * scale) / 2, y: top + (room - plan.height * scale) / 2, width: plan.width * scale, height: plan.height * scale };
	const cuts = [
		...Array.from({ length: plan.columns - 1 }, (_, i) => line(place.x + (i + 1) * plan.stepX * scale, place.y, place.x + (i + 1) * plan.stepX * scale, place.y + place.height)).flat(),
		...Array.from({ length: plan.rows - 1 }, (_, i) => line(place.x, place.y + (i + 1) * plan.stepY * scale, place.x + place.width, place.y + (i + 1) * plan.stepY * scale)).flat()
	];
	// White under dark, so the lines show on any picture.
	const shapes: Shape[] = [
		{ path: [...cuts, ...box(place.x, place.y, place.width, place.height)], stroke: '#ffffff', width: 0.8 },
		{ path: [...cuts, ...box(place.x, place.y, place.width, place.height)], stroke: '#222222', width: 0.3 }
	];
	const cell = Math.min(plan.stepX, plan.stepY) * scale;
	const r = Math.min(5, cell * 0.4);
	for (const s of plan.sheets) {
		const right = s.column + 1 < plan.columns ? s.x + plan.stepX : plan.width;
		const bottom = s.row + 1 < plan.rows ? s.y + plan.stepY : plan.height;
		const x = place.x + ((s.x + right) / 2) * scale;
		const y = place.y + ((s.y + bottom) / 2) * scale;
		shapes.push({ path: circle(x, y, r), fill: '#ffffff', stroke: '#222222', width: 0.2 });
		labels.push({ text: s.name, x, y: y + r * 0.3, size: r * 0.85 * MM * (s.name.length > 2 ? 0.8 : 1), align: 'center', bold: true });
	}
	return { art: { width: w, height: h, shapes, labels }, place };
}

export async function posterPdf(
	plan: PosterPlan,
	extras: PosterExtras,
	unit: 'cm' | 'in',
	embed: (doc: PDFDocument) => Promise<DrawPicture>,
	signal: AbortSignal,
	progress: (message: UiMessage) => void
): Promise<Uint8Array> {
	const doc = await printDocument('Poster');
	const draw = await embed(doc);
	const fonts = new StandardTextFonts(doc);
	throwIfAborted(signal);
	if (extras.guide) {
		const { art, place } = guideArt(plan, unit);
		const page = addSheet(doc, art);
		draw(page, { x: place.x * MM, y: (art.height - place.y - place.height) * MM, width: place.width * MM, height: place.height * MM });
		drawArt(page, art, fonts);
	}
	for (const [i, s] of plan.sheets.entries()) {
		if (i % 10 === 0) {
			progress(phrase('Sheet {index} of {count}…', { index: i + 1, count: plan.sheets.length }));
			await tick();
			throwIfAborted(signal);
		}
		const art = sheetArt(plan, s, extras.marks);
		const page = addSheet(doc, art);
		const m = plan.margin;
		page.pushOperators(
			pushGraphicsState(),
			rectangle(m * MM, (art.height - m - s.height) * MM, s.width * MM, s.height * MM),
			clip(),
			endPath()
		);
		draw(page, { x: (m - s.x) * MM, y: (art.height - m + s.y - plan.height) * MM, width: plan.width * MM, height: plan.height * MM });
		page.pushOperators(popGraphicsState());
		drawArt(page, art, fonts);
	}
	throwIfAborted(signal);
	return savePdf(doc);
}
