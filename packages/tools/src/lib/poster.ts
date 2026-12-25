/** One picture or page spread over ordinary sheets at a chosen final size, to trim and join into a poster. */
import { phrase, ToolError, type UiMessage } from '@tiffin/core';
import { box, circle, line, type Label, type PageArt, type Shape } from './page-art';
import { MM } from './pdf-crop';
import { pageSize, type Paper } from './print';

export const MAX_SHEETS = 200;
export const MAX_SIDE_MM = 10_000;
/** Room for the marks and names between the picture and the edge that a printer leaves blank. */
const MARKS = 5;

/** Lengths are millimetres. */
export interface PosterPaper {
	paper: Paper;
	turn: 'auto' | 'portrait' | 'landscape';
	/** The edge of every sheet that the printer leaves blank. */
	margin: number;
	/** Printed on both of two neighbours, to glue one over the other. */
	overlap: number;
	/** Marks to cut and join along, and each sheet's name. */
	marks: boolean;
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
	/** From the edge of the paper to the picture. */
	margin: number;
	overlap: number;
	marks: boolean;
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

function steps({ paper, overlap, marks, ...o }: PosterPaper, landscape: boolean) {
	const sheet = pageSize(paper, landscape);
	const margin = o.margin + (marks ? MARKS : 0);
	return { sheet, margin, areaX: sheet.w - 2 * margin, areaY: sheet.h - 2 * margin, stepX: sheet.w - 2 * margin - overlap, stepY: sheet.h - 2 * margin - overlap };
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
	const { columns, rows, stepX, stepY, areaX, areaY, sheet, landscape, margin } = plan!;
	if (columns * rows > MAX_SHEETS) throw new ToolError(
		phrase('That needs {count} sheets. Choose a smaller poster or larger paper, up to {most} sheets.', { count: columns * rows, most: MAX_SHEETS })
	);
	const sheets: PosterSheet[] = [];
	for (let row = 0; row < rows; row++) for (let column = 0; column < columns; column++) {
		const x = column * stepX;
		const y = row * stepY;
		sheets.push({ name: rowName(row) + (column + 1), row, column, x, y, width: Math.min(areaX, width - x), height: Math.min(areaY, height - y) });
	}
	return { width, height, columns, rows, margin, overlap: o.overlap, marks: o.marks, stepX, stepY, sheet, landscape, sheets };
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

/** Trim marks at the corners of the printed part, and dashes where the next sheet's edge goes. */
export function sheetArt(plan: PosterPlan, s: PosterSheet): PageArt {
	const { margin: m, marks, sheet, stepX, stepY, columns, rows } = plan;
	const shapes: Shape[] = [];
	const labels: Label[] = [];
	if (marks) {
		const near = 1;
		const far = MARKS;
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

/** How to put the sheets together, by the marks that are on them. */
const joining = ({ marks, overlap }: PosterPlan) => [
	'1. Print every page at actual size (100%), on one side of the paper.',
	'2. Trim the left edge of each sheet that has a neighbour on its left, and the top',
	`    edge of each sheet that has a neighbour above. Cut ${marks ? 'along the solid marks' : 'off the white edge'}.`,
	'3. Join the sheets in order. Glue each trimmed edge over the sheet before it, so',
	`    ${marks && overlap ? 'the edge meets the dashed marks' : 'the picture lines up'}.`
];

/** Where each sheet ends and what it's called, over a picture of the poster drawn at this scale. */
export function posterMap(plan: PosterPlan, at: { x: number; y: number }, scale: number, pen: number): Pick<PageArt, 'shapes' | 'labels'> {
	const [w, h] = [plan.width * scale, plan.height * scale];
	const cuts = [
		...Array.from({ length: plan.columns - 1 }, (_, i) => line(at.x + (i + 1) * plan.stepX * scale, at.y, at.x + (i + 1) * plan.stepX * scale, at.y + h)).flat(),
		...Array.from({ length: plan.rows - 1 }, (_, i) => line(at.x, at.y + (i + 1) * plan.stepY * scale, at.x + w, at.y + (i + 1) * plan.stepY * scale)).flat(),
		...box(at.x, at.y, w, h)
	];
	// White under dark, so the lines show on any picture.
	const shapes: Shape[] = [{ path: cuts, stroke: '#ffffff', width: pen * 2.7 }, { path: cuts, stroke: '#222222', width: pen }];
	const labels: Label[] = [];
	const cell = Math.min(plan.columns > 1 ? plan.stepX * scale : w, plan.rows > 1 ? plan.stepY * scale : h);
	const r = Math.min(pen * 17, cell * 0.4);
	for (const s of plan.sheets) {
		const right = s.column + 1 < plan.columns ? s.x + plan.stepX : plan.width;
		const bottom = s.row + 1 < plan.rows ? s.y + plan.stepY : plan.height;
		// In the middle of the sheet, but whole even where the last one shows only a narrow strip.
		const x = Math.min(at.x + ((s.x + right) / 2) * scale, at.x + w - r - pen);
		const y = Math.min(at.y + ((s.y + bottom) / 2) * scale, at.y + h - r - pen);
		shapes.push({ path: circle(x, y, r), fill: '#ffffff', stroke: '#222222', width: pen * 0.7 });
		labels.push({ text: s.name, x, y: y + r * 0.3, size: r * 0.85 * MM * (s.name.length > 2 ? 0.8 : 1), align: 'center', bold: true });
	}
	return { shapes, labels };
}

/** A small picture of the poster with each sheet's name on it, and where to draw the picture. */
export function guideArt(plan: PosterPlan, unit: 'cm' | 'in'): { art: PageArt; place: { x: number; y: number; width: number; height: number } } {
	const { w, h } = plan.sheet;
	const m = Math.max(12, plan.margin);
	const size = (mm: number) => (unit === 'in' ? (mm / 25.4).toFixed(1) : (mm / 10).toFixed(1)).replace(/\.0$/, '');
	const text = Math.min(9, ((w - 2 * m) / 128) * 9);
	const how = joining(plan);
	const labels: Label[] = [
		{ text: `Poster guide: ${size(plan.width)} × ${size(plan.height)} ${unit}`, x: m, y: m + 5, size: 15, bold: true },
		{ text: `${plan.columns} across × ${plan.rows} down, ${plan.sheets.length} ${plan.sheets.length === 1 ? 'sheet' : 'sheets'}`, x: m, y: m + 11, size: 10 },
		...how.map((step, i): Label => ({ text: step, x: m, y: h - m - (how.length - 1 - i) * text * 0.5, size: text }))
	];
	const top = m + 16;
	const room = h - m - how.length * text * 0.5 - 4 - top;
	const scale = Math.min((w - 2 * m) / plan.width, room / plan.height);
	const place = { x: (w - plan.width * scale) / 2, y: top + (room - plan.height * scale) / 2, width: plan.width * scale, height: plan.height * scale };
	const map = posterMap(plan, place, scale, 0.3);
	labels.push(...map.labels);
	return { art: { width: w, height: h, shapes: map.shapes, labels }, place };
}
