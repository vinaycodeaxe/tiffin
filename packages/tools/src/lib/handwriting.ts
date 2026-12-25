/** Typed text as handwriting: line breaks, natural variation, paper and ink. Lengths are in millimetres. */
import { phrase, ToolError } from '@tiffin/core';
import { splitByScript, type Script } from './fonts';
import { graphemes, wrapText } from './wrap';

export const MAX_HANDWRITTEN = 30_000;
export const MAX_SHEETS = 20;

/** Font family names the page registers for the bundled fonts, so a device's own Kalam or Caveat isn't used instead. */
export const KALAM = 'Tiffin Kalam';
export const CAVEAT = 'Tiffin Caveat';

export const STYLES = {
	neat: { label: 'Neat print' },
	flowing: { label: 'Flowing' }
};
export const INKS = {
	blue: { label: 'Blue', colour: '#1f3f9e' },
	navy: { label: 'Blue-black', colour: '#1a2750' },
	black: { label: 'Black', colour: '#1d1d20' },
	red: { label: 'Red', colour: '#b0232c' }
};
export const PAPERS = {
	ruled: { label: 'Ruled' },
	plain: { label: 'Plain' },
	squared: { label: 'Squares' },
	dotted: { label: 'Dots' }
};
export const TINTS = {
	white: { label: 'White', colour: '#ffffff' },
	cream: { label: 'Cream', colour: '#fcf6e4' }
};
export const SHEET_SIZES = {
	a4: { label: 'A4', width: 210, height: 297 },
	a5: { label: 'A5', width: 148, height: 210 },
	letter: { label: 'US Letter', width: 215.9, height: 279.4 }
};
/** Distance between lines. */
export const WRITING_SIZES = {
	small: { label: 'Small', gap: 7 },
	medium: { label: 'Medium', gap: 8.5 },
	large: { label: 'Large', gap: 10.5 }
};
export const VARIATIONS = {
	even: { label: 'Even', amount: 0 },
	natural: { label: 'Natural', amount: 1 },
	loose: { label: 'Loose', amount: 2 }
};
export const RULE_COLOUR = '#a9c1df';
export const MARGIN_COLOUR = '#e39a9a';

export interface HandwritingOptions {
	style: keyof typeof STYLES;
	paper: keyof typeof PAPERS;
	sheet: keyof typeof SHEET_SIZES;
	size: keyof typeof WRITING_SIZES;
	variation: keyof typeof VARIATIONS;
}

/** A piece of text drawn in one go, from its baseline at (x, y). */
export interface Stroke {
	text: string;
	family: string;
	size: number;
	x: number;
	y: number;
	/** Radians, clockwise. */
	angle: number;
	/** Ink strength, 0–1. */
	press: number;
}

export interface Sheet {
	width: number;
	height: number;
	gap: number;
	left: number;
	/** Width of a line of writing. */
	room: number;
	/** Baseline rule of the first line. */
	first: number;
	lines: number;
	rules: { x1: number; y1: number; x2: number; y2: number; margin?: true }[];
	dots: { x: number; y: number }[];
}

/** The paper: where its lines are and where writing goes. Shared by the preview, the PNG and the PDF. */
export function sheetFor(o: Pick<HandwritingOptions, 'paper' | 'sheet' | 'size'>): Sheet {
	const { width, height } = SHEET_SIZES[o.sheet];
	const { gap } = WRITING_SIZES[o.size];
	const ruled = o.paper === 'ruled';
	const margin = ruled ? width * 0.12 : 0;
	const left = ruled ? margin + 3 : width * 0.085;
	const room = width - left - width * 0.06;
	const first = ruled ? height * 0.1 + gap : Math.ceil(18 / gap) * gap;
	const lines = Math.floor((height - 11 - first) / gap) + 1;
	const rules: Sheet['rules'] = [];
	const dots: Sheet['dots'] = [];
	if (ruled) {
		for (let i = -1; i < lines; i++) rules.push({ x1: 0, y1: first + i * gap, x2: width, y2: first + i * gap });
		rules.push({ x1: margin, y1: 0, x2: margin, y2: height, margin: true });
	} else if (o.paper !== 'plain') {
		for (let y = gap; y < height; y += gap) {
			if (o.paper === 'squared') rules.push({ x1: 0, y1: y, x2: width, y2: y });
			else for (let x = gap; x < width; x += gap) dots.push({ x, y });
		}
		if (o.paper === 'squared') for (let x = gap; x < width; x += gap) rules.push({ x1: x, y1: 0, x2: x, y2: height });
	}
	return { width, height, gap, left, room, first, lines, rules, dots };
}

/** Repeatable randomness (mulberry32), so the preview, the PNG and the PDF are the same page. */
function dice(seed: number) {
	return () => {
		seed = (seed + 0x6d2b79f5) | 0;
		let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
	};
}

/** Width of `text` in a font family, at size 1. */
export type MeasureInk = (text: string, family: string) => number;

/**
 * Characters found in the bundled font files (Kalam for both scripts, with Caveat adding a few accented letters).
 * Anything else is drawn in a font from the device, so people are told which ones.
 */
const WRITABLE =
	/[\s\u0020-\u007e\u00a0-\u017e\u0192\u0218-\u021b\u02bc\u02c6\u02c7\u02c9\u02da\u02dc\u02dd\u0901-\u0903\u0905-\u090d\u090f-\u0911\u0913-\u0928\u092a-\u0933\u0935-\u0939\u093c-\u0945\u0947-\u0949\u094b-\u094d\u0950\u0958-\u095e\u0960-\u0970\u0972\u1e0c\u1e0d\u1e24\u1e25\u1e44\u1e45\u1e5a\u1e5b\u1e62\u1e63\u1e6c\u1e6d\u1e80-\u1e85\u1e92\u1e93\u1ef2\u1ef3\u200b-\u200d\u2013\u2014\u2018-\u201a\u201c-\u201e\u2020\u2022\u2026\u2032\u2033\u2039\u203a\u2044\u20a8\u20ac\u20b9\u20ba\u20bd\u2113\u2122\u2212\u2215]/u;

/** Accents joined to their letters and one kind of hyphen: pasted text often has forms the fonts lack. */
const inkable = (text: string) => text.normalize('NFC').replace(/[\u2010-\u2012]/g, '-').replace(/\u2015/g, '\u2014');

export function unwritable(text: string): string[] {
	return [...new Set(graphemes(inkable(text)).filter((g) => ![...g].every((ch) => WRITABLE.test(ch))))];
}

function pen(style: HandwritingOptions['style'], script: Script, gap: number) {
	// Kalam covers both scripts. Caveat is Latin only and drawn smaller on its em, so it's set larger to match.
	const flowing = style === 'flowing' && script === 'latin';
	return flowing
		? { family: `"${CAVEAT}", "${KALAM}", cursive`, size: gap * 0.86 }
		: { family: `"${KALAM}", "${CAVEAT}", cursive`, size: gap * 0.68 };
}

export function handwrite(text: string, o: HandwritingOptions, measure: MeasureInk): { sheet: Sheet; pages: Stroke[][] } {
	if (text.length > MAX_HANDWRITTEN) throw new ToolError(phrase('Use up to {count} characters at a time.', { count: MAX_HANDWRITTEN }));
	const sheet = sheetFor(o);
	const { gap, room, left, first, lines } = sheet;
	const amount = VARIATIONS[o.variation].amount;
	const width = (s: string) =>
		splitByScript(s).reduce((sum, run) => {
			const { family, size } = pen(o.style, run.script, gap);
			return sum + measure(run.text, family) * size;
		}, 0);
	const space = width(' ');

	const rows: { text: string; indent: number }[] = [];
	for (const paragraph of inkable(text).replace(/\t/g, '    ').split(/\r\n|\r|\n/)) {
		const indent = Math.min((/^ */.exec(paragraph)![0].length * space), room * 0.4);
		// Uneven gaps can make a line slightly longer than measured.
		for (const line of wrapText(paragraph, room - indent - amount * 1.5, width)) rows.push({ text: line, indent });
	}
	while (rows.length > 1 && !rows.at(-1)!.text) rows.pop();
	const count = Math.ceil(rows.length / lines);
	if (count > MAX_SHEETS)
		throw new ToolError(phrase('This needs {count} pages. Use up to {max} at a time, or smaller writing.', { count, max: MAX_SHEETS }));

	const pages: Stroke[][] = Array.from({ length: count }, () => []);
	const roll = dice(20260814);
	const wobble = (size: number) => (roll() * 2 - 1) * size * amount;
	rows.forEach((row, i) => {
		const strokes = pages[Math.floor(i / lines)]!;
		const slope = wobble(0.0016);
		let x = left + row.indent + Math.abs(wobble(0.9));
		const start = x;
		const base = first + (i % lines) * gap - gap * 0.1;
		for (const word of row.text ? row.text.split(' ') : []) {
			const y = base + (x - start) * slope + wobble(0.13);
			const angle = slope + wobble(0.006);
			const press = 1 - roll() * 0.09 * amount;
			for (const run of splitByScript(word)) {
				const { family, size } = pen(o.style, run.script, gap);
				const draw = (piece: string, dx: number, loose: number) =>
					strokes.push({
						text: piece, family, press,
						size: size * (1 + wobble(0.012 * loose)),
						x: x + dx, y: y + wobble(0.05 * loose), angle: angle + wobble(0.013 * loose)
					});
				// Kalam has one shape per letter, so each Latin letter varies a little. Caveat alternates its shapes only
				// within a word, and Devanagari letters hang from a shared line: both are drawn whole.
				if (amount && o.style === 'neat' && run.script === 'latin') {
					let before = '';
					for (const letter of graphemes(run.text)) {
						draw(letter, before ? measure(before + letter, family) * size - measure(letter, family) * size : 0, 1);
						before += letter;
					}
				} else draw(run.text, 0, 0);
				x += measure(run.text, family) * size;
			}
			x += space * (1 + wobble(0.14));
		}
	});
	return { sheet, pages };
}

type Canvas2D = CanvasRenderingContext2D;

/** Paper lines for a canvas at `scale` pixels per millimetre. */
export function drawPaper(g: Canvas2D, sheet: Sheet, tint: string, scale: number): void {
	g.fillStyle = tint;
	g.fillRect(0, 0, sheet.width * scale, sheet.height * scale);
	// Whole pixels, so no line looks fainter than the next.
	const thick = Math.max(1, Math.round(0.18 * scale));
	for (const r of sheet.rules) {
		g.fillStyle = r.margin ? MARGIN_COLOUR : RULE_COLOUR;
		const [x, y] = [r.x1, r.y1].map((n) => Math.round(n * scale - thick / 2)) as [number, number];
		if (r.x1 === r.x2) g.fillRect(x, 0, thick, sheet.height * scale);
		else g.fillRect(0, y, sheet.width * scale, thick);
	}
	g.fillStyle = RULE_COLOUR;
	for (const d of sheet.dots) {
		g.beginPath();
		g.arc(d.x * scale, d.y * scale, 0.28 * scale, 0, 2 * Math.PI);
		g.fill();
	}
}

/**
 * Ink colour for how hard the pen presses. Lighter ink is a paler colour, not see-through, or letters that overlap
 * (as they do along the top line of Devanagari) would show darker spots.
 */
export function inkOn(ink: string, paper: string): (press: number) => string {
	const parts = [1, 3, 5].map((i) => [parseInt(ink.slice(i, i + 2), 16), parseInt(paper.slice(i, i + 2), 16)] as const);
	return (press) => `rgb(${parts.map(([a, b]) => Math.round(a * press + b * (1 - press))).join(' ')})`;
}

export function drawInk(g: Canvas2D, strokes: Stroke[], colour: (press: number) => string, scale: number): void {
	g.save();
	g.textBaseline = 'alphabetic';
	g.textAlign = 'left';
	g.textRendering = 'geometricPrecision';
	// One font size per family and a transform per piece: parsing a new font for every letter is slow.
	const px = 100;
	let family = '';
	for (const s of strokes) {
		if (s.family !== family) g.font = `${px}px ${(family = s.family)}`;
		const k = (s.size * scale) / px;
		const cos = Math.cos(s.angle) * k;
		const sin = Math.sin(s.angle) * k;
		g.setTransform(cos, sin, -sin, cos, s.x * scale, s.y * scale);
		g.fillStyle = colour(s.press);
		g.fillText(s.text, 0, 0);
	}
	g.restore();
}

export const measureInk = (g: Canvas2D): MeasureInk => {
	const widths = new Map<string, number>();
	return (text, family) => {
		const key = `${family}\n${text}`;
		let width = widths.get(key);
		if (width === undefined) {
			g.font = `100px ${family}`;
			g.textRendering = 'geometricPrecision';
			widths.set(key, (width = g.measureText(text).width / 100));
		}
		return width;
	};
};
