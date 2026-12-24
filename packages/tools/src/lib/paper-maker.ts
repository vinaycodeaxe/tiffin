/** Graph, ruled, dotted, isometric and music paper, and handwriting guides, laid out at true size. */
import { PDFName } from '@cantoo/pdf-lib';
import { phrase, ToolError, uiLabel, type UiMessage } from '@tiffin/core';
import {
	addSheet, dot, drawArt, line, printDocument, requireGlyphs, fitText, textLines,
	type Label, type PageArt, type PathStep, type Shape
} from './page-art';
import { savePdf } from './pdf';
import { pdfTextFonts, type AssetContext, type PdfTextFonts } from './pdf-text';
import { pageSize, type Paper } from './print';

export type PaperKind = 'graph' | 'ruled' | 'dots' | 'isometric' | 'music' | 'latin' | 'devanagari';

/** Lengths are millimetres. */
export interface PaperDesign {
	kind: PaperKind;
	paper: Paper;
	landscape: boolean;
	top: number;
	right: number;
	bottom: number;
	left: number;
	/** Squares, rules, dots, triangle sides, staff lines, x-height, or headline to baseline. */
	spacing: number;
	/** Between staves or writing rows. */
	gap: number;
	/** Line width, or three times it for dots. */
	weight: number;
	colour: string;
	/** The margin rule, and the line letters stand on or hang from. */
	accent: string;
	/** Graph paper: draw every nth line heavier. 0 for none. */
	every: number;
	/** Ruled paper: the margin rule's distance from the sheet's left edge. 0 for none. */
	rule: number;
	/** Isometric paper: only the corners of the triangles. */
	dotted: boolean;
	staff: 'single' | 'piano' | 'tab';
	/** Latin rows: a dashed middle line, or four solid lines with the outer two in the accent colour. */
	guide: 'dashed' | 'solid';
	/** Latin rows: degrees between slant lines and the baseline. 0 for none. */
	slant: number;
	heading: string;
	/** A line to measure with a ruler after printing. */
	check: boolean;
}

export const paperKinds: { id: PaperKind; label: string; spacing: string; least: number; most: number }[] = [
	{ id: 'graph', label: 'Graph', spacing: uiLabel('Square size (mm)'), least: 1, most: 50 },
	{ id: 'ruled', label: 'Ruled', spacing: uiLabel('Line spacing (mm)'), least: 3, most: 40 },
	{ id: 'dots', label: 'Dotted', spacing: uiLabel('Dot spacing (mm)'), least: 2, most: 50 },
	{ id: 'isometric', label: 'Isometric', spacing: uiLabel('Triangle side (mm)'), least: 2, most: 50 },
	{ id: 'music', label: 'Music', spacing: uiLabel('Between staff lines (mm)'), least: 1, most: 6 },
	{ id: 'latin', label: 'Latin handwriting', spacing: uiLabel('Small letter height (mm)'), least: 2, most: 25 },
	{ id: 'devanagari', label: 'Devanagari handwriting', spacing: uiLabel('Headline to baseline (mm)'), least: 4, most: 40 }
];

type Preset = { label: string } & Partial<PaperDesign>;

export const paperPresets: Record<PaperKind, [Preset, ...Preset[]]> = {
	graph: [
		{ label: '5 mm squares', spacing: 5 },
		{ label: '1 cm squares', spacing: 10 },
		{ label: '1 mm squares, bold every 10', spacing: 1, every: 10, weight: 0.1 },
		{ label: 'Quarter inch squares', spacing: 6.35 }
	],
	ruled: [
		{ label: 'College rule, 7.1 mm', spacing: 7.1, rule: 32, top: 25 },
		{ label: 'Wide rule, 8.7 mm', spacing: 8.7, rule: 32, top: 25 },
		{ label: 'Narrow rule, 6.4 mm', spacing: 6.4, rule: 32, top: 25 },
		{ label: 'Large lines, 12 mm', spacing: 12, top: 20 }
	],
	dots: [
		{ label: '5 mm dots', spacing: 5 },
		{ label: '1 cm dots', spacing: 10 },
		{ label: 'Quarter inch dots', spacing: 6.35 }
	],
	isometric: [
		{ label: '5 mm triangles', spacing: 5 },
		{ label: '1 cm triangles', spacing: 10 },
		{ label: '5 mm isometric dots', spacing: 5, dotted: true }
	],
	music: [
		{ label: 'Standard staves', spacing: 1.75, gap: 11, weight: 0.15 },
		{ label: 'Large staves', spacing: 3, gap: 14 },
		{ label: 'Piano staves', spacing: 1.75, gap: 9, weight: 0.15, staff: 'piano' },
		{ label: 'Guitar tab', spacing: 3, gap: 12, staff: 'tab' }
	],
	latin: [
		{ label: 'Dashed middle line, large', spacing: 8, gap: 6 },
		{ label: 'Dashed middle line, small', spacing: 4, gap: 4 },
		{ label: 'Four-line copy', spacing: 5, gap: 5, guide: 'solid' },
		{ label: 'Copperplate slant, 55°', spacing: 5, gap: 5, slant: 55 }
	],
	devanagari: [
		{ label: 'Large letters, 14 mm', spacing: 14, gap: 4 },
		{ label: 'Medium letters, 10 mm', spacing: 10, gap: 3 },
		{ label: 'Small letters, 7 mm', spacing: 7, gap: 2 }
	]
};

const ink = '#7ea6cf';
const music = '#3a3f4a';

/** A preset with every other setting back at its usual value. The sheet, heading and colours are kept. */
export function applyPreset(kind: PaperKind, preset: Preset, keep: Pick<PaperDesign, 'paper' | 'landscape'> & Partial<PaperDesign>): PaperDesign {
	const { label: _label, ...own } = preset;
	return {
		kind,
		top: 12, right: 12, bottom: 12, left: 12,
		spacing: 5, gap: 10, weight: 0.2, every: 0, rule: 0,
		dotted: false, staff: 'single', guide: 'dashed', slant: 0,
		...own,
		paper: keep.paper,
		landscape: keep.landscape,
		colour: keep.colour ?? (kind === 'music' ? music : ink),
		accent: keep.accent ?? '#d9707a',
		heading: keep.heading ?? '',
		check: keep.check ?? false
	};
}

const EPS = 1e-6;
const whole = (space: number, step: number) => Math.max(0, Math.floor(space / step + EPS));
const tidy = (n: number) => Number(n.toFixed(2));

/** The part of a straight line inside a rectangle (Liang–Barsky). */
function clipLine(x1: number, y1: number, x2: number, y2: number, w: number, h: number): [number, number, number, number] | null {
	const dx = x2 - x1;
	const dy = y2 - y1;
	let from = 0;
	let to = 1;
	for (const [p, q] of [[-dx, x1], [dx, w - x1], [-dy, y1], [dy, h - y1]] as const) {
		if (Math.abs(p) < EPS) {
			if (q < -EPS) return null;
		} else if (p < 0) from = Math.max(from, q / p);
		else to = Math.min(to, q / p);
	}
	// A line that only touches a corner has no length to draw.
	if ((to - from) * Math.hypot(dx, dy) < 1e-4) return null;
	return [x1 + from * dx, y1 + from * dy, x1 + to * dx, y1 + to * dy];
}

/** A curly brace that joins the two staves of a piano system. */
function brace(x: number, y: number, h: number): PathStep[] {
	const w = 2.4;
	const at = (dx: number, dy: number): [number, number] => [x + dx * w, y + dy * h];
	return [
		['M', ...at(1, 0)],
		['C', ...at(-0.45, 0.17), ...at(1.05, 0.35), ...at(0, 0.5)],
		['C', ...at(1.05, 0.65), ...at(-0.45, 0.83), ...at(1, 1)],
		['C', ...at(0.05, 0.84), ...at(1.4, 0.66), ...at(0, 0.5)],
		['C', ...at(1.4, 0.34), ...at(0.05, 0.16), ...at(1, 0)],
		['Z']
	];
}

export interface PaperLayout extends PageArt {
	/** What fits between the margins. */
	note: UiMessage;
}

function check(d: PaperDesign) {
	const kind = paperKinds.find((k) => k.id === d.kind)!;
	const between = (n: number, low: number, high: number) => Number.isFinite(n) && n >= low && n <= high;
	if (!between(d.spacing, kind.least, kind.most))
		throw new ToolError(phrase('Use a spacing from {least} to {most} mm for this paper.', { least: kind.least, most: kind.most }));
	if (![d.top, d.right, d.bottom, d.left].every((n) => between(n, 0, 100))) throw new ToolError('Use margins from 0 to 100 mm.');
	if (!between(d.weight, 0.05, 1.5)) throw new ToolError('Use a line width from 0.05 to 1.5 mm.');
	if (!between(d.gap, 0, 60)) throw new ToolError('Use a gap from 0 to 60 mm.');
	if (!between(d.rule, 0, 150)) throw new ToolError('Put the margin line up to 150 mm from the left edge.');
	if (![d.colour, d.accent].every((c) => /^#[0-9a-f]{6}$/i.test(c))) throw new ToolError('Enter each colour as # and six digits, such as #7ea6cf.');
	if (d.heading.length > 120) throw new ToolError('Shorten the heading to 120 characters.');
}

export function paperLayout(d: PaperDesign, fonts?: PdfTextFonts): PaperLayout {
	check(d);
	const { w: width, h: height } = pageSize(d.paper, d.landscape);
	const labels: Label[] = [];
	const shapes: Shape[] = [];
	const left = d.left;
	let top = d.top;
	let bottom = height - d.bottom;
	const right = width - d.right;
	const none = () => new ToolError('Nothing fits between these margins. Reduce the margins or the spacing.');
	if (right - left < 5 || bottom - top < 5) throw none();
	if (d.heading.trim()) {
		const text = fitText(fonts!, d.heading.trim().replace(/\s+/g, ' '), { width: right - left, lines: 1, size: 12, min: 7 });
		if (!text.fits) throw new ToolError('The heading is too long for this paper. Shorten it or turn the page.');
		labels.push(...textLines(fonts!, text, { x: left, y: top + 4.5, colour: '#222222' }));
		top += 9;
	}
	if (d.check) {
		if (right - left < 60) throw new ToolError('The 5 cm check line needs at least 60 mm between the side margins.');
		const y = bottom - 2;
		shapes.push({ path: [...line(left, y, left + 50, y), ...line(left, y - 1.5, left, y + 1.5), ...line(left + 50, y - 1.5, left + 50, y + 1.5)], stroke: '#444444', width: 0.2 });
		labels.push({ text: '5 cm', x: left + 52, y: y + 1, size: 8, colour: '#444444', width: 6.2 });
		bottom -= 7;
	}
	const w = right - left;
	const h = bottom - top;
	const s = d.spacing;
	const size = tidy(s);
	const pen = (path: PathStep[], extra: Partial<Shape> = {}) => shapes.push({ path, stroke: d.colour, width: d.weight, ...extra });
	const middle = (space: number, used: number) => (space - used) / 2;
	let note: UiMessage;

	switch (d.kind) {
		case 'graph': {
			let across = whole(w, s);
			let down = whole(h, s);
			// Finish on a heavy line, as printed graph paper does, unless not even one block fits.
			if (d.every > 1 && across >= d.every && down >= d.every) {
				across -= across % d.every;
				down -= down % d.every;
			}
			if (!across || !down) throw none();
			const x0 = left + middle(w, across * s);
			const y0 = top + middle(h, down * s);
			const grades: [PathStep[], PathStep[], PathStep[]] = [[], [], []];
			const grade = (i: number) => (d.every > 1 && i % d.every === 0 ? 2 : d.every === 10 && i % 5 === 0 ? 1 : 0);
			for (let i = 0; i <= across; i++) grades[grade(i)].push(...line(x0 + i * s, y0, x0 + i * s, y0 + down * s));
			for (let i = 0; i <= down; i++) grades[grade(i)].push(...line(x0, y0 + i * s, x0 + across * s, y0 + i * s));
			grades.forEach((path, i) => {
				if (path.length) pen(path, { width: d.weight * [1, 1.7, 2.8][i]! });
			});
			note = phrase('{across} × {down} squares of {size} mm', { across, down, size });
			break;
		}
		case 'ruled': {
			const count = whole(h, s);
			if (!count) throw none();
			const path: PathStep[] = [];
			for (let i = 0; i <= count; i++) path.push(...line(left, top + i * s, right, top + i * s));
			pen(path);
			if (d.rule) {
				if (d.rule <= left || d.rule >= right) throw new ToolError('Put the margin line between the side margins, or set it to 0 to leave it out.');
				pen(line(d.rule, top, d.rule, top + count * s), { stroke: d.accent, width: d.weight * 1.5 });
			}
			note = phrase('{count} lines, {size} mm apart', { count: count + 1, size });
			break;
		}
		case 'dots': {
			const across = whole(w, s);
			const down = whole(h, s);
			if (!across || !down) throw none();
			const x0 = left + middle(w, across * s);
			const y0 = top + middle(h, down * s);
			const path: PathStep[] = [];
			for (let r = 0; r <= down; r++) for (let c = 0; c <= across; c++) path.push(...dot(x0 + c * s, y0 + r * s));
			pen(path, { width: d.weight * 3, round: true });
			note = phrase('{across} × {down} dots, {size} mm apart', { across: across + 1, down: down + 1, size });
			break;
		}
		case 'isometric': {
			// Upright triangle sides, with columns of corners half a side higher and lower in turn.
			const column = (s * Math.sqrt(3)) / 2;
			const across = whole(w, column);
			const down = whole(h, s);
			if (!across || !down) throw none();
			const gw = across * column;
			const gh = down * s;
			const x0 = left + middle(w, gw);
			const y0 = top + middle(h, gh);
			const path: PathStep[] = [];
			if (d.dotted) {
				for (let c = 0; c <= across; c++)
					for (let y = c % 2 ? s / 2 : 0; y <= gh + EPS; y += s) path.push(...dot(x0 + c * column, y0 + y));
				pen(path, { width: d.weight * 3, round: true });
			} else {
				for (let c = 0; c <= across; c++) path.push(...line(x0 + c * column, y0, x0 + c * column, y0 + gh));
				const climb = (across * s) / 2;
				const beyond = Math.ceil(across / 2);
				for (let k = -beyond; k <= down + beyond; k++) {
					for (const turn of [climb, -climb]) {
						const cut = clipLine(0, k * s, gw, k * s + turn, gw, gh);
						if (cut) path.push(...line(x0 + cut[0], y0 + cut[1], x0 + cut[2], y0 + cut[3]));
					}
				}
				pen(path);
			}
			note = phrase('Triangles with {size} mm sides, {across} columns', { size, across });
			break;
		}
		case 'music': {
			const lines = d.staff === 'tab' ? 6 : 5;
			const staff = (lines - 1) * s;
			const paired = d.staff === 'piano';
			// Pairs read together, so more space separates one pair from the next.
			const block = paired ? 2 * staff + d.gap : staff;
			const apart = paired ? d.gap * 1.6 : d.gap;
			const count = whole(h + apart, block + apart);
			const x0 = paired ? left + 3 : left;
			if (!count || right - x0 < 20) throw none();
			const y0 = top + middle(h, count * (block + apart) - apart);
			const path: PathStep[] = [];
			const braces: PathStep[] = [];
			for (let i = 0; i < count; i++) {
				const y = y0 + i * (block + apart);
				for (const from of paired ? [y, y + staff + d.gap] : [y])
					for (let n = 0; n < lines; n++) path.push(...line(x0, from + n * s, right, from + n * s));
				if (paired) {
					path.push(...line(x0, y, x0, y + block));
					braces.push(...brace(x0 - 3, y, block));
				}
			}
			pen(path);
			if (braces.length) shapes.push({ path: braces, fill: d.colour });
			note = phrase(paired ? '{count} pairs of staves, {size} mm between lines' : '{count} staves, {size} mm between lines', { count, size });
			break;
		}
		case 'latin': {
			const row = 3 * s;
			const count = whole(h + d.gap, row + d.gap);
			if (!count) throw none();
			const y0 = top + middle(h, count * (row + d.gap) - d.gap);
			const outer: PathStep[] = [];
			const mid: PathStep[] = [];
			const base: PathStep[] = [];
			const slants: PathStep[] = [];
			for (let i = 0; i < count; i++) {
				const y = y0 + i * (row + d.gap);
				outer.push(...line(left, y, right, y), ...line(left, y + row, right, y + row));
				mid.push(...line(left, y + s, right, y + s));
				base.push(...line(left, y + 2 * s, right, y + 2 * s));
				if (d.slant) {
					const run = row / Math.tan((d.slant * Math.PI) / 180);
					for (let x = -run; x < w; x += Math.max(6, 1.6 * s)) {
						const cut = clipLine(x, row, x + run, 0, w, row);
						if (cut) slants.push(...line(left + cut[0], y + cut[1], left + cut[2], y + cut[3]));
					}
				}
			}
			if (slants.length) pen(slants, { width: d.weight * 0.6 });
			if (d.guide === 'solid') {
				pen(outer, { stroke: d.accent });
				pen([...mid, ...base]);
			} else {
				pen(outer);
				pen(mid, { dash: [2, 1.5] });
				pen(base, { stroke: d.accent, width: d.weight * 1.6 });
			}
			note = phrase('{count} writing rows, small letters {size} mm high', { count, size });
			break;
		}
		case 'devanagari': {
			// Vowel signs above the headline and below the baseline each take about half a letter's height.
			const row = 2 * s;
			const count = whole(h + d.gap, row + d.gap);
			if (!count) throw none();
			const y0 = top + middle(h, count * (row + d.gap) - d.gap);
			const signs: PathStep[] = [];
			const head: PathStep[] = [];
			const base: PathStep[] = [];
			for (let i = 0; i < count; i++) {
				const y = y0 + i * (row + d.gap);
				signs.push(...line(left, y, right, y), ...line(left, y + row, right, y + row));
				head.push(...line(left, y + s / 2, right, y + s / 2));
				base.push(...line(left, y + 1.5 * s, right, y + 1.5 * s));
			}
			pen(signs, { dash: [2, 1.5] });
			pen(base);
			pen(head, { stroke: d.accent, width: d.weight * 1.8 });
			note = phrase('{count} writing rows, letters {size} mm from headline to baseline', { count, size });
			break;
		}
	}
	return { width, height, shapes, labels, note };
}

export function paperName(d: PaperDesign): string {
	const kind = d.kind === 'latin' || d.kind === 'devanagari' ? `${d.kind}-handwriting` : d.kind;
	return `${kind}-paper-${String(tidy(d.spacing)).replace('.', '-')}mm-${d.paper.label.toLowerCase().replace(/\W+/g, '-')}.pdf`;
}

export async function paperPdf(d: PaperDesign, pages: number, assets: AssetContext): Promise<Uint8Array> {
	if (!Number.isInteger(pages) || pages < 1 || pages > 100) throw new ToolError('Make 1 to 100 pages at a time.');
	const kind = paperKinds.find((k) => k.id === d.kind)!;
	const doc = await printDocument(`${kind.label} paper, ${tidy(d.spacing)} mm`);
	const fonts = await pdfTextFonts(doc, assets, [d.heading, '5 cm']);
	requireGlyphs(fonts, [d.heading]);
	const art = paperLayout(d, fonts);
	const first = addSheet(doc, art);
	drawArt(first, art, fonts);
	// Every page is the same, so they share one drawing instead of repeating it.
	for (let i = 1; i < pages; i++) {
		const page = addSheet(doc, art);
		page.node.set(PDFName.Contents, first.node.get(PDFName.Contents)!);
		const resources = first.node.get(PDFName.of('Resources'));
		if (resources) page.node.set(PDFName.of('Resources'), resources);
	}
	return savePdf(doc);
}
