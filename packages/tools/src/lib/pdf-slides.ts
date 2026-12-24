/**
 * The text of a PDF page as PowerPoint text boxes. Lines that belong together become one box that can be edited
 * as a paragraph, a list or a title, placed where they were. Pure: PDF.js supplies the text and what the page
 * draws (pdf/to-powerpoint.run.ts), pptx.ts writes the result.
 *
 * Text that becomes a box is left out of the picture behind it, so every character has to be accounted for:
 * whatever can't be matched, read or lifted off cleanly stays in the picture and still looks right.
 */
import type { Pixels } from './pdf-blank';
import { multiply } from './pdf-extract';
import type { Area, LinkArea } from './pdf-layout';
import { covered, touches, type Drawing } from './pdf-ops';
import type { SlideParagraph, SlideRun, SlideText } from './pptx';

export interface PageFont {
	/** As in the PDF, e.g. 'ABCDEF+Calibri-BoldItalic'. */
	name: string;
	/** What PDF.js would use instead: 'sans-serif', 'serif' or 'monospace'. */
	fallback?: string;
	bold?: boolean;
	italic?: boolean;
	vertical?: boolean;
}

/** Text on one baseline in one style, on the page as shown. */
export interface PageRun {
	text: string;
	/** Start of the baseline, in points from the page's top left. */
	x: number;
	y: number;
	w: number;
	size: number;
	/** Which way it runs, in degrees clockwise from left to right. */
	angle: number;
	font: PageFont;
	/** '#rrggbb', or null when only the picture shows it. */
	color: string | null;
	opacity: number;
	rtl?: boolean;
	link?: string;
	/** Extra space between letters, in points: what the PDF adds, and for spaced-out words what keeps them apart. */
	spacing?: number;
	apart?: boolean;
	underline?: boolean;
	/** Something is painted over it later, which may hide it. */
	doubtful?: boolean;
	/** The text layer of a scan: words as recognised, whose letters are in the picture. Their size is a guess. */
	recognised?: { text: string; x: number; w: number }[];
}

/** PDF.js's text content, taken with `disableNormalization` so it matches the drawing operations. */
export interface TextItem {
	str?: string;
	dir?: string;
	transform?: number[];
	width?: number;
	fontName?: string;
}

/** Width of a text at size 1, or null when this computer doesn't have the font. */
export type Measure = (text: string, font: { family: string; bold: boolean; italic: boolean }) => number | null;

export interface PageLetters {
	/** Can be left out of the picture and set as text. */
	shown: PageRun[];
	/** Readable, but the picture has to be drawn with it (or with something that looks like it): see `lift`. */
	within: PageRun[];
	/** Drawing operations to leave out of the picture: the ones behind `shown`. */
	skip: Set<number>;
	/** Letters that can't be read, so they stay in the picture. */
	unread: number;
}

// ── Reading ────────────────────────────────────────────────────────────────

const plain = (text: string) => text.replace(/[\s\p{Cf}]/gu, '');

/** Symbol fonts put list marks where Unicode has no characters. */
const SYMBOLS: Record<string, string> = { '\uf0b7': '•', '\uf0a7': '▪', '\uf0d8': '➢', '\uf076': '❖', '\uf0fc': '✓', '\uf0a8': '□', '\uf06f': '○', '\uf0e0': '→' };

/** Fonts from before Unicode that draw Indian scripts in place of Latin letters: their text reads as nonsense. */
const LEGACY = /^(kruti|devlys|chanakya|shusha|shivaji|shree-?(dev|guj|tam|tel|kan|ban|pun|ori|lipi)|akruti|walkman|aps-|dv-?tt|gopika|terafont|lmg-|sutonny|anmollipi|gurbani|nudi|bamini)/i;

const bare = (font: PageFont) => font.name.replace(/^[A-Z]{6}\+/, '').trim();

/** Fonts that draw pictures in place of letters. Their usual list marks have a character of their own. */
const PICTURES = /wingding|webding|dingbat|glyphicon|awesome|icon|ornament|marlett|bullet/i;
const WINGDINGS: Record<string, string> = { '§': '▪', Ø: '➢', ü: '✓', q: '❑', v: '❖', n: '■', l: '●', u: '◆', à: '→', è: '➔', '¨': '□', o: '□' };

/** Icons, and letters whose font doesn't say what they are. One is enough: a word with a letter missing is wrong. */
const isOdd = (text: string) => [...text].some((c) => /[\p{Co}\p{Cc}\p{Cn}\ufffd]/u.test(c) && !/\s/.test(c) && !SYMBOLS[c]);

const INDIC = /[\u0900-\u0dff]/;

/**
 * Fonts whose Indian text comes out scrambled: letters without a code, or stored in the order they're drawn, so
 * the vowel sign of कि comes before its letter and the hook of र्क after it. The page looks right; the text isn't.
 */
export function scrambled(items: TextItem[]): Set<string> {
	const indic = new Set<string>();
	const odd = new Set<string>();
	let previous: TextItem | undefined;
	for (const item of items) {
		const text = item.str ?? '';
		const name = item.fontName ?? '';
		if (INDIC.test(text)) indic.add(name);
		if (isOdd(text)) odd.add(name);
		const [, , , size = 1, x = 0, y = 0] = item.transform ?? [];
		const [, , , , px = 0, py = 0] = previous?.transform ?? [];
		const joined = !!previous && /\S$/.test(previous.str ?? '') && Math.abs(y - py) < Math.abs(size) * 0.3 && Math.abs(x - px - (previous.width ?? 0)) < Math.abs(size) * 0.12;
		if (INDIC.test(text) && ((!joined && /^\p{M}/u.test(text)) || /\s\p{M}/u.test(text) || /[\u093e-\u094c]\u0930\u094d(\s|$)/.test(text))) odd.add(name);
		if (text) previous = item;
	}
	return new Set([...odd].filter((name) => indic.has(name)));
}

const tidy = (text: string, font?: PageFont) =>
	[...(font && /wingdings/i.test(bare(font)) ? [...text].map((c) => WINGDINGS[c] ?? c).join('') : text)]
		.map((c) => SYMBOLS[c] ?? c)
		.join('')
		.replace(/[\p{Co}\p{Cc}\p{Cn}\ufffd]/gu, '')
		// Ligatures and other presentation forms → the letters they stand for.
		.replace(/[\ufb00-\ufdff\ufe70-\ufeff]+/g, (s) => s.normalize('NFKC'))
		.replace(/\s+/g, ' ');

interface Match {
	item: TextItem;
	/** Place in the joined text of all drawings. */
	from: number;
	key: string;
}

/**
 * Which drawings each piece of text content came from. Both list a page's text in the same order, but text
 * content leaves out what's beyond the page's edges and turns right-to-left text around. Pieces without a
 * certain match are left out.
 */
function match(items: TextItem[], texts: Drawing[], owner: Int32Array, stream: string, view: number[]): Match[] {
	const used = new Uint8Array(stream.length);
	const starts: number[] = [];
	for (let i = 0; i < stream.length; i++) if (owner[i] !== owner[i - 1]) starts[owner[i]!] = i;
	const sorted = (text: string) => [...text].sort().join('');
	const out: Match[] = [];
	let at = 0;
	let low = 0;
	for (const item of items) {
		const key = plain(item.str ?? '');
		if (!key || !item.transform) continue;
		const bag = item.dir === 'rtl' ? sorted(key) : '';
		const m = multiply(view, item.transform);
		const [a = 1, b = 0, c = 0, d = 1, x = 0, y = 0] = m;
		const [run, size] = [Math.hypot(a, b) || 1, Math.hypot(c, d)];
		/** Null when the place can't be checked. */
		const placed = (from: number): boolean | null => {
			const start = texts[owner[from]!]!.at;
			if (!start || starts[owner[from]!] !== from) return null;
			const [dx, dy] = [x - start.x, y - start.y];
			// Along the line there may be spaces before it; across it, nothing should differ.
			return Math.abs(dx * b - dy * a) / run <= size * 0.6 && (dx * a + dy * b) / run >= -size;
		};
		const fits = (from: number, sure = false) => {
			const end = from + key.length;
			if (end > stream.length || used[from] || used[end - 1]) return false;
			if (bag ? sorted(stream.slice(from, end)) !== bag : !stream.startsWith(key, from)) return false;
			return placed(from) ?? !sure;
		};
		const search = (start: number, end: number): number => {
			if (bag) {
				for (let k = owner[start] ?? texts.length, tries = 0; k < texts.length && starts[k]! < end && tries < 400; k++, tries++) if (fits(starts[k]!, true)) return starts[k]!;
				return -1;
			}
			for (let from = stream.indexOf(key, start), tries = 0; from >= 0 && from < end && tries < 400; from = stream.indexOf(key, from + 1), tries++)
				if (fits(from, from - start > 60 && key.length < 12)) return from;
			return -1;
		};
		while (used[low]) low++;
		let from = fits(at) ? at : search(at, stream.length);
		if (from < 0) from = search(low, at);
		if (from < 0) continue;
		used.fill(1, from, from + key.length);
		at = from + key.length;
		out.push({ item, from, key });
	}
	return out;
}

/** @param drawn what the page draws, @param view the viewport's transform at 72 dpi */
export function pageRuns(items: TextItem[], drawn: Drawing[], view: number[], font: (id: string) => PageFont, width: Measure, links: LinkArea[] = []): PageLetters {
	const texts = drawn.filter((d) => d.kind === 'text' && !d.annotation);
	const stream = texts.map((d) => d.text).join('');
	const owner = new Int32Array(stream.length);
	let filled = 0;
	texts.forEach((d, i) => owner.fill(i, filled, (filled += d.text!.length)));
	const garbled = scrambled(items);
	const readable = (item: TextItem, owners: Drawing[]) => {
		const style = font(item.fontName ?? '');
		const text = plain(item.str!);
		if (isOdd(text) || garbled.has(item.fontName ?? '') || style.vertical || LEGACY.test(bare(style))) return false;
		if (PICTURES.test(bare(style)) && [...text].some((c) => /[\p{L}\p{N}]/u.test(c) && !(/wingdings/i.test(bare(style)) && WINGDINGS[c]))) return false;
		// Digits and small letters as wide as they're tall are pictures too, whatever the font is called.
		return !/^[0-9a-ln-vx-z]+$/.test(text) || !owners.every((d) => d.advance! / d.letters! >= 0.95);
	};
	const found = match(items, texts, owner, stream, view).map((m) => {
		const owners = new Set<Drawing>();
		for (let i = m.from; i < m.from + m.key.length; i++) owners.add(texts[owner[i]!]!);
		const [, , c = 0, d = 1] = multiply(view, m.item.transform!);
		return { ...m, owners: [...owners], size: Math.hypot(c, d), readable: readable(m.item, [...owners]) && Math.hypot(c, d) >= 0.5 };
	});

	// What has to be drawn in the picture: anything not fully accounted for, and whatever that depends on.
	const counted = new Map<Drawing, number>();
	for (const m of found) if (m.readable) for (let i = m.from; i < m.from + m.key.length; i++) counted.set(texts[owner[i]!]!, (counted.get(texts[owner[i]!]!) ?? 0) + 1);
	const keep = new Set(texts.filter((d) => counted.get(d) !== d.text!.length || d.clips || d.cut || d.color === null || d.opacity === 0));
	for (let changed = true; changed; ) {
		changed = false;
		const hold = (d: Drawing) => {
			if (keep.has(d)) return;
			keep.add(d);
			changed = true;
		};
		// Text that starts where other text ended would move if that were left out.
		let chain = -1;
		for (const d of [...texts].reverse()) {
			if (keep.has(d)) chain = d.opacity === 0 && !d.clips ? chain : d.chain!;
			else if (d.chain === chain) hold(d);
		}
		for (const m of found) if (m.owners.some((d) => keep.has(d))) m.owners.forEach(hold);
	}

	const lids = drawn.filter((d) => d.solid && d.kind !== 'text');
	const out: PageLetters = { shown: [], within: [], skip: new Set(), unread: texts.reduce((n, d) => n + (d.opacity && !d.cut && !counted.get(d) ? d.text!.length : 0), 0) };
	for (const m of found) {
		if (!m.readable || m.owners.some((d) => d.off || d.cut)) continue;
		const within = m.owners.some((d) => keep.has(d));
		if (!within) for (const d of m.owners) out.skip.add(d.index);
		for (const run of styledRuns(m, texts, owner, view, font(m.item.fontName ?? ''))) {
			const middle = middleOf(run);
			const link = links.find((l) => middle.x >= l.x - 1 && middle.x <= l.x + l.w + 1 && middle.y >= l.y - 1 && middle.y <= l.y + l.h + 1);
			if (link) run.link = link.url;
			const box = boxOf(run);
			const last = Math.max(...m.owners.map((d) => d.index));
			if (!within && lids.some((d) => d.index > last && covered(d, box) > 0.4)) run.doubtful = true;
			out[within ? 'within' : 'shown'].push(run);
		}
	}
	for (const runs of [out.shown, out.within]) closeUp(runs, width);
	for (const line of underlined(out.shown, drawn)) out.skip.add(line);
	return out;
}

/**
 * S p a c e d - o u t capitals come with a space after every letter. Puts them back together and keeps the
 * distance, also for short words beside a longer one that's clearly spaced out.
 */
function closeUp(runs: PageRun[], width: Measure): void {
	const spaced = runs.filter((r) => /^(?:\S ){3,}\S$/u.test(r.text.trim()));
	const arial = (text: string, bold: boolean) => width(text, { family: 'Arial', bold, italic: false }) ?? [...text].length * 0.6;
	for (const run of runs) {
		const beside = spaced.some((r) => r === run || (r.y === run.y && r.angle === run.angle && near(r.size, run.size, 0.1) && r.font.name === run.font.name));
		if (!beside || !/^\S(?: \S)*$/u.test(run.text.trim())) continue;
		run.text = run.text.replace(/ /g, '');
		run.apart = true;
		run.spacing = Math.min(run.size, Math.max(0, (run.w - arial(run.text, isBold(run.font)) * run.size) / Math.max(1, [...run.text].length - 1)));
	}
}

/** Lines drawn just below text, as long as the text, become its underline, so they move with it. */
function underlined(runs: PageRun[], drawn: Drawing[]): number[] {
	const level = runs.filter((r) => !r.angle);
	const lines: number[] = [];
	for (const d of drawn) {
		const a = d.area;
		if (d.kind !== 'shape' || d.annotation || !d.path || a.w < 3 || a.h > 4) continue;
		const above = level.filter((r) => a.y + a.h / 2 > r.y && a.y + a.h / 2 < r.y + r.size * 0.35 && a.h < r.size * 0.16 && r.x > a.x - r.size * 0.25 && r.x + r.w < a.x + a.w + r.size * 0.25);
		if (!above.length) continue;
		const size = Math.max(...above.map((r) => r.size));
		if (Math.min(...above.map((r) => r.x)) - a.x > size * 0.3 || a.x + a.w - Math.max(...above.map((r) => r.x + r.w)) > size * 0.3) continue;
		for (const run of above) run.underline = true;
		lines.push(d.index);
	}
	return lines;
}

/** One piece of text content, split where its colour changes. */
function styledRuns({ item, from, key }: Match, texts: Drawing[], owner: Int32Array, view: number[], font: PageFont): PageRun[] {
	const [a = 1, b = 0, c = 0, d = 1, x = 0, y = 0] = multiply(view, item.transform!);
	const angle = Math.round(((Math.atan2(b, a) * 180) / Math.PI) * 2) / 2;
	const [cos, sin] = [Math.cos((angle * Math.PI) / 180), Math.sin((angle * Math.PI) / 180)];
	const w = (item.width ?? 0) * Math.hypot(view[0] ?? 1, view[1] ?? 0);
	const chars = [...item.str!];
	const rtl = item.dir === 'rtl';
	const runs: PageRun[] = [];
	const add = (start: number, end: number, source: Drawing) => {
		const text = tidy(chars.slice(start, end).join(''), font);
		if (!text.trim()) return;
		const offset = (w * start) / chars.length;
		runs.push({
			text, size: Math.hypot(c, d), angle, font, w: (w * (end - start)) / chars.length, x: x + offset * cos, y: y + offset * sin,
			color: source.opacity && !source.clips ? (source.color ?? null) : null,
			opacity: source.opacity || 1,
			...(rtl ? { rtl } : {}),
			...(Math.abs(source.tracking ?? 0) > 0.002 ? { spacing: source.tracking! * Math.hypot(c, d) } : {}),
			...(source.opacity || source.clips ? {} : { recognised: words(text, x, w, texts, owner, from, key.length) })
		});
	};
	let source = texts[owner[from]!]!;
	if (!rtl) {
		let start = 0;
		let at = from;
		chars.forEach((char, i) => {
			if (!plain(char)) return;
			const next = texts[owner[Math.min(at, from + key.length - 1)]!]!;
			at += char.length;
			if (next !== source && (next.color !== source.color || next.opacity !== source.opacity)) {
				add(start, i, source);
				start = i;
			}
			source = next;
		});
		add(start, chars.length, source);
	} else add(0, chars.length, source);
	return runs;
}

/** The words of a text layer with their own places, when it was drawn word by word. */
function words(text: string, x: number, w: number, texts: Drawing[], owner: Int32Array, from: number, length: number): { text: string; x: number; w: number }[] {
	const own = [...new Set(Array.from({ length }, (_, i) => texts[owner[from + i]!]!))];
	const split = text.trim().split(' ');
	return own.length === split.length && own.every((d, i) => d.text === plain(split[i]!)) ? own.map((d) => ({ text: d.text!, x: d.area.x, w: d.area.w })) : [{ text: text.trim(), x, w }];
}

/** How far letters reach above and below the baseline, as a share of their size. */
const reach = (text: string) => (INDIC.test(text) ? [1.05, 0.45] : [0.95, 0.3]) as [number, number];

const turn = (run: PageRun) => [Math.cos((run.angle * Math.PI) / 180), Math.sin((run.angle * Math.PI) / 180)] as const;

function middleOf(run: PageRun) {
	const [cos, sin] = turn(run);
	return { x: run.x + (run.w / 2) * cos + (run.size / 3) * sin, y: run.y + (run.w / 2) * sin - (run.size / 3) * cos };
}

/** The part of the page a run covers. */
export function boxOf(run: PageRun): Area {
	const [cos, sin] = turn(run);
	const [up, down] = reach(run.text);
	const corners = [0, run.w].flatMap((along) => [-up * run.size, down * run.size].map((across) => [run.x + along * cos - across * sin, run.y + along * sin + across * cos] as const));
	const xs = corners.map((p) => p[0]);
	const ys = corners.map((p) => p[1]);
	return { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
}

/** Whether two pictures of the same page differ there: with and without its text, that's whether it shows. */
export function differs(a: Pixels, b: Pixels, scale: number, box: Area): boolean {
	const [x1, y1] = [Math.max(0, Math.floor(box.x * scale)), Math.max(0, Math.floor(box.y * scale))];
	const [x2, y2] = [Math.min(a.width, b.width, Math.ceil((box.x + box.w) * scale)), Math.min(a.height, b.height, Math.ceil((box.y + box.h) * scale))];
	let count = 0;
	for (let y = y1; y < y2; y++)
		for (let x = x1; x < x2; x++) {
			const [i, j] = [(y * a.width + x) * 4, (y * b.width + x) * 4];
			if (Math.abs(a.data[i]! - b.data[j]!) + Math.abs(a.data[i + 1]! - b.data[j + 1]!) + Math.abs(a.data[i + 2]! - b.data[j + 2]!) > 30 && ++count > 3) return true;
		}
	return false;
}

// ── Text that's in the picture ─────────────────────────────────────────────

type Colour = [number, number, number];

/** A word as it would look in a plain font with or without serifs: how much of each cell is ink, row by row. */
export type Sketch = (text: string, serif: boolean, columns: number, rows: number) => Float32Array | null;

/** How far a sketch reaches above and below the baseline, as a share of the size, and its rows. */
export const SKETCH = { up: 0.8, down: 0.28, rows: 12 };

/** How alike two grids are, from 1 (the same) through 0 (unrelated). */
function likeness(a: ArrayLike<number>, b: ArrayLike<number>): number {
	const n = a.length;
	let [sa, sb, saa, sbb, sab] = [0, 0, 0, 0, 0];
	for (let i = 0; i < n; i++) {
		sa += a[i]!;
		sb += b[i]!;
		saa += a[i]! ** 2;
		sbb += b[i]! ** 2;
		sab += a[i]! * b[i]!;
	}
	const spread = Math.sqrt((saa - sa ** 2 / n) * (sbb - sb ** 2 / n));
	return spread ? (sab - (sa * sb) / n) / spread : 0;
}

/**
 * A line that looks less like the scan than this was read in the wrong language, or put in the wrong place. Real
 * text scores 0.65 or more, whatever its typeface; short words can score 0.55 by chance.
 */
const ALIKE = 0.6;
/** Below this a word in a line that's right isn't there at all. */
const WORD_ALIKE = 0.15;

/**
 * Takes text off the picture it's part of, such as the lines of a scan with a text layer: paints over the
 * letters with the paper around them, and returns them as text. Text on a photo or another uneven background
 * stays where it is, and so do words that don't look like what's in the picture. Changes `image`.
 */
export function lift(runs: PageRun[], image: Pixels & { data: Uint8ClampedArray | Uint8Array }, scale: number, width: Measure, sketch: Sketch): PageRun[] {
	const { data, width: across, height: down } = image;
	const px = (x: number, y: number) => (Math.min(down - 1, Math.max(0, Math.round(y))) * across + Math.min(across - 1, Math.max(0, Math.round(x)))) * 4;
	const at = (i: number): Colour => [data[i]!, data[i + 1]!, data[i + 2]!];
	const apart = (a: Colour, b: Colour) => Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]), Math.abs(a[2] - b[2]));
	const middle = (colours: Colour[]): Colour => [0, 1, 2].map((c) => colours.map((v) => v[c]!).sort((a, b) => a - b)[colours.length >> 1] ?? 255) as Colour;

	const rows: PageRun[][] = [];
	for (const run of runs) {
		if (run.angle) continue;
		const last = rows.at(-1)?.at(-1);
		const gap = last ? run.x - last.x - last.w : 0;
		if (last && !last.recognised === !run.recognised && near(last.y, run.y, Math.max(last.size, run.size) * 0.6) && gap > -run.size && gap < Math.max(last.size, run.size) * 2.5) rows.at(-1)!.push(run);
		else rows.push([run]);
	}

	/** How many points a line drops for each point along it, on a sheet that lay crooked in the scanner. */
	const slopeOf = (row: PageRun[]): number => {
		const words = row.flatMap((r) => (r.recognised ?? []).map((w) => ({ x: w.x + w.w / 2, y: r.y })));
		if (words.length < 4) return 0;
		const [mx, my] = [words.reduce((n, w) => n + w.x, 0) / words.length, words.reduce((n, w) => n + w.y, 0) / words.length];
		const slope = words.reduce((n, w) => n + (w.x - mx) * (w.y - my), 0) / (words.reduce((n, w) => n + (w.x - mx) ** 2, 0) || 1);
		return Math.abs(slope) < 0.06 ? slope : 0;
	};

	/** Paper colour around a line, or null when it isn't even. */
	const paperAround = (row: PageRun[], base: (x: number) => number, size: number): Colour | null => {
		const [up, below] = reach(row.map((r) => r.text).join(''));
		const [x1, x2] = [Math.min(...row.map((r) => r.x)) - size * 0.12, Math.max(...row.map((r) => r.x + r.w)) + size * 0.12];
		const [top, bottom] = [-(up + 0.05) * size, (below + 0.08) * size];
		const ring: Colour[] = [];
		for (let x = x1; x <= x2; x += Math.max(1 / scale, (x2 - x1) / 300)) for (const y of [top, bottom]) ring.push(at(px(x * scale, (base(x) + y) * scale)));
		for (let y = top; y <= bottom; y += Math.max(1 / scale, (bottom - top) / 60)) for (const x of [x1, x2]) ring.push(at(px(x * scale, (base(x) + y) * scale)));
		const paper = middle(ring);
		return ring.filter((c) => apart(c, paper) <= 36).length >= ring.length * 0.7 ? paper : null;
	};
	const inkOn = (paper: Colour) => (i: number) => Math.abs(data[i]! - paper[0]) > 44 || Math.abs(data[i + 1]! - paper[1]) > 44 || Math.abs(data[i + 2]! - paper[2]) > 44;

	/** Where a line is and how large, if it's set in this kind of font, and how much each run looks like it. */
	const read = (row: PageRun[], serif: boolean) => {
		const slope = slopeOf(row);
		const middle = (Math.min(...row.map((r) => r.x)) + Math.max(...row.map((r) => r.x + r.w))) / 2;
		const claimed = { base: row.reduce((n, r) => n + r.y - slope * (r.x + r.w / 2 - middle), 0) / row.length, size: row.map((r) => r.size).sort((a, b) => a - b)[row.length >> 1]! };
		const at = (base: number) => (x: number) => base + slope * (x - middle);
		if (!row[0]!.recognised) return { base: at(claimed.base), middle, size: claimed.size, paper: paperAround(row, at(claimed.base), claimed.size), alike: null };
		// Text recognition boxes each word, so sizes differ from word to word. Widths don't mislead.
		const words = row.flatMap((r, run) => r.recognised!.map((w) => ({ ...w, run })));
		const natural = words.reduce((n, w) => n + (width(w.text, { family: serif ? 'Times New Roman' : 'Arial', bold: false, italic: false }) ?? w.w / claimed.size), 0);
		const size = Math.min(claimed.size * 3, Math.max(claimed.size * 0.5, words.reduce((n, w) => n + w.w, 0) / natural));
		const paper = paperAround(row, at(claimed.base), size);
		if (!paper) return { base: at(claimed.base), middle, size, paper, alike: null };
		const isInk = inkOn(paper);
		// The line is where its words look most like the ink, up to half a letter from where it's said to be. Each
		// word is sampled once, in thirds of a sketch's rows, and then compared at every height.
		const cell = (SKETCH.up + SKETCH.down) / SKETCH.rows;
		const shifts = Math.round(0.5 / (cell / 3));
		const deep = SKETCH.rows * 3 + shifts * 2;
		const samples = words.map((w) => {
			const columns = Math.min(240, Math.max(5, Math.round((w.w / size) * 9)));
			const drawn = sketch(w.text, serif, columns, SKETCH.rows);
			const fine = new Float32Array(columns * deep);
			const [cw, ch] = [(w.w * scale) / columns, (cell / 3) * size * scale];
			const [nu, nv] = [Math.ceil(cw), Math.ceil(ch)];
			const top = (at(claimed.base)(w.x + w.w / 2) - SKETCH.up * size) * scale;
			for (let y = 0; y < deep; y++)
				for (let x = 0; x < columns; x++) {
					let ink = 0;
					for (let v = 0; v < nv; v++) for (let u = 0; u < nu; u++) if (isInk(px(w.x * scale + (x + (u + 0.5) / nu) * cw - 0.5, top + (y - shifts + (v + 0.5) / nv) * ch - 0.5))) ink++;
					fine[y * columns + x] = ink / (nu * nv);
				}
			return { ...w, columns, drawn, fine };
		});
		let best = { shift: 0, score: -1, alike: samples.map(() => 0) };
		for (let shift = -shifts; shift <= shifts; shift++) {
			const alike = samples.map(({ columns, drawn, fine }) => {
				if (!drawn) return 0;
				const seen = new Float32Array(columns * SKETCH.rows);
				for (let y = 0; y < SKETCH.rows * 3; y++) for (let x = 0; x < columns; x++) seen[Math.floor(y / 3) * columns + x]! += fine[(y + shifts + shift) * columns + x]! / 3;
				return likeness(seen, drawn);
			});
			const score = alike.reduce((n, v, i) => n + v * samples[i]!.w, 0) / samples.reduce((n, w) => n + w.w, 0);
			if (score > best.score) best = { shift, score, alike };
		}
		const alike = row.map((_, run) => {
			const own = samples.flatMap((w, i) => (w.run === run ? [{ w: w.w, v: best.alike[i]! }] : []));
			return own.reduce((n, o) => n + o.v * o.w, 0) / own.reduce((n, o) => n + o.w, 0);
		});
		return { base: at(claimed.base + best.shift * (cell / 3) * size), middle, size, paper, alike };
	};

	const readings = rows.map((row) => ({ row, sans: read(row, false), serif: row[0]!.recognised ? read(row, true) : null }));
	const total = (kind: 'sans' | 'serif') => readings.reduce((n, r) => n + (r[kind]?.alike?.reduce((m, v, i) => m + v * r.row[i]!.w, 0) ?? 0), 0);
	const serif = total('serif') > total('sans');
	const font: PageFont = serif ? { name: 'Times New Roman', fallback: 'serif' } : { name: 'Arial', fallback: 'sans-serif' };

	const out: PageRun[] = [];
	for (const reading of readings) {
		const { row } = reading;
		const { base, middle: centre, size, paper, alike } = (serif && reading.serif) || reading.sans;
		if (!paper) continue;
		const other = (serif ? reading.sans : reading.serif)?.alike;
		const looks = alike?.map((v, k) => Math.max(v, other?.[k] ?? 0));
		if (looks) {
			const letters = row.reduce((n, r) => n + plain(r.text).length, 0);
			const whole = looks.reduce((n, v, k) => n + v * row[k]!.w, 0) / row.reduce((n, r) => n + r.w, 0);
			// One or two letters look like almost anything.
			if (whole < ALIKE + 0.05 * Math.max(0, 4 - letters)) continue;
		}
		const isInk = inkOn(paper);
		const [up, below] = reach(row.map((r) => r.text).join(''));
		// How far to clear above and below the baseline, in pixels. Ruled lines stay.
		let [over, under] = [Math.floor(-up * size * scale), Math.ceil(below * size * scale)];
		const [left, right] = [Math.floor(Math.min(...row.map((r) => r.x)) * scale), Math.max(...row.map((r) => r.x + r.w)) * scale];
		const ruled = (offset: number) => {
			let n = 0;
			for (let x = left; x <= right; x++) if (isInk(px(x, base(x / scale) * scale + offset))) n++;
			return n > (right - left) * 0.85;
		};
		const inside = Math.round(-size * 0.3 * scale);
		for (let y = inside; y >= over; y--) if (ruled(y)) over = y + 2;
		for (let y = inside; y <= under; y++) if (ruled(y)) under = y - 2;

		for (const [k, run] of row.entries()) {
			if (looks && looks[k]! < WORD_ALIKE) continue;
			const own = base(run.x + run.w / 2) * scale;
			const [top, bottom] = [Math.max(0, Math.floor(own + over)), Math.min(down - 1, Math.ceil(own + under))];
			const [x1, x2] = [Math.max(0, Math.floor((run.x - size * 0.07) * scale)), Math.min(across - 1, Math.ceil((run.x + run.w + size * 0.07) * scale))];
			const ink: { colour: Colour; far: number }[] = [];
			for (let y = top; y <= bottom; y++) for (let x = x1; x <= x2; x++) {
				const i = px(x, y);
				if (isInk(i)) ink.push({ colour: at(i), far: apart(at(i), paper) });
			}
			// Nothing there: it's hidden for good, under a black box for example.
			if (ink.length < Math.max(4, (x2 - x1) * (bottom - top) * 0.004)) continue;
			ink.sort((a, b) => b.far - a.far);
			const around = (cx: number, cy: number): Colour => {
				const colours: Colour[] = [];
				const r = Math.max(2, Math.round(size * scale * 0.2));
				for (let dy = -r; dy <= r; dy += Math.ceil(r / 6)) for (let dx = -r; dx <= r; dx += Math.ceil(r / 6)) {
					const colour = at(px(cx + dx, cy + dy));
					if (apart(colour, paper) <= 36) colours.push(colour);
				}
				return colours.length > 4 ? middle(colours) : paper;
			};
			const corners = [around(x1, top), around(x2, top), around(x1, bottom), around(x2, bottom)] as const;
			for (let y = top; y <= bottom; y++) for (let x = x1; x <= x2; x++) {
				const [u, v] = [(x - x1) / Math.max(1, x2 - x1), (y - top) / Math.max(1, bottom - top)];
				const i = (y * across + x) * 4;
				for (let c = 0; c < 3; c++) data[i + c] = Math.round((corners[0][c]! * (1 - u) + corners[1][c]! * u) * (1 - v) + (corners[2][c]! * (1 - u) + corners[3][c]! * u) * v);
			}
			const colour = middle(ink.slice(0, Math.ceil(ink.length * 0.3)).map((p) => p.colour));
			out.push({ ...run, ...(run.recognised ? { y: base(centre), font } : {}), size, color: run.color ?? `#${colour.map((v) => v.toString(16).padStart(2, '0')).join('')}` });
		}
	}
	return out;
}

// ── Pictures ───────────────────────────────────────────────────────────────

export interface LoosePicture extends Area {
	/** Drawing operations it's made of. */
	parts: number[];
}

/**
 * Pictures that can be placed on the slide by themselves. The rest stay in the picture behind the text: ones
 * at an angle, full-page backgrounds, and any with something drawn across them, which would end up behind.
 */
export function loosePictures(drawn: Drawing[], page: { width: number; height: number }, limit = 40): LoosePicture[] {
	const others = drawn.filter((d) => d.kind !== 'text' && (d.area.w > 0 || d.area.h > 0));
	const joined: (LoosePicture & { last: number })[] = [];
	for (const d of others) {
		if (d.kind !== 'picture' || !d.upright || d.annotation || !d.solid) continue;
		const a = d.area;
		// Some programs store a picture as strips.
		const strip = joined.at(-1);
		const [close, same] = [(p: number, q: number) => Math.abs(p - q) <= 1, (p: number, q: number) => Math.abs(p - q) <= 0.5];
		if (strip && same(strip.x, a.x) && same(strip.w, a.w) && (close(strip.y + strip.h, a.y) || close(a.y + a.h, strip.y))) {
			const [top, bottom] = [Math.min(strip.y, a.y), Math.max(strip.y + strip.h, a.y + a.h)];
			Object.assign(strip, { y: top, h: bottom - top, last: d.index });
			strip.parts.push(d.index);
		} else if (strip && same(strip.y, a.y) && same(strip.h, a.h) && (close(strip.x + strip.w, a.x) || close(a.x + a.w, strip.x))) {
			const [left, right] = [Math.min(strip.x, a.x), Math.max(strip.x + strip.w, a.x + a.w)];
			Object.assign(strip, { x: left, w: right - left, last: d.index });
			strip.parts.push(d.index);
		} else joined.push({ ...a, parts: [d.index], last: d.index });
	}
	return joined
		.filter((p) => p.w >= 12 && p.h >= 12 && p.w * p.h < page.width * page.height * 0.85 && !others.some((d) => d.index > p.last && touches(d, p)))
		.sort((a, b) => b.w * b.h - a.w * a.h)
		.slice(0, limit)
		.sort((a, b) => a.last - b.last)
		.map(({ last: _, ...picture }) => picture);
}

// ── Fonts ──────────────────────────────────────────────────────────────────

const KNOWN: [RegExp, string][] = [
	[/^arialnarrow/, 'Arial Narrow'],
	[/^arialblack/, 'Arial Black'],
	[/^(arial|helvetica|liberationsans|nimbussan|arimo|albany|freesans|cmss|sfss|lmsans|symbol|wingdings|zapfdingbats|glyphless|hidden|ocr)/, 'Arial'],
	[/^(timesnewroman|times|liberationserif|nimbusrom|tinos|thorndale|freeserif|cmr|cmbx|cmti|cmcsc|cmmi|cmsy|cmsl|cmmib|msam|msbm|eufm|lmroman|lmmath|sfrm|sfbx|sfti|sfcc)/, 'Times New Roman'],
	[/^(couriernew|courier|liberationmono|nimbusmon|cousine|cumberland|freemono|cmtt|sftt|lmmono)/, 'Courier New'],
	[/^(calibri|carlito)/, 'Calibri'],
	[/^(cambria|caladea)/, 'Cambria'],
	[/^trebuchet/, 'Trebuchet MS'],
	[/^comicsans/, 'Comic Sans MS'],
	[/^segoeui/, 'Segoe UI']
];
const STYLE_WORDS = /[-_, ]*(?:bold|semibold|demibold|demi|extrabold|ultrabold|black|heavy|medium|regular|roman|book|light|extralight|thin|italic|oblique|ital|obli|condensed|cond|psmt|mt|ps|(?:lt|mt|itc)?(?:std|pro|com)(?=$|-)|lt(?=$|-)|[-](?:bd|bdit|it|blk|blkit|hv|lt|ltit|md|mdit|rg|cn|bdcn)|w\d)+$/i;
/** Names that aren't words run together. */
const WHOLE = /\b(Deja Vu|Jet Brains|Sim Sun|Sim Hei|Ya Hei|Fang Song|Ping Fang)\b/g;

/** 'ABCDEF+TimesNewRomanPS-BoldMT' → 'Times New Roman', 'OpenSans-SemiBold' → 'Open Sans'. */
export function officeFont(font: PageFont): string {
	const name = bare(font);
	const key = name.toLowerCase().replace(/[^a-z]/g, '');
	for (const [pattern, family] of KNOWN) if (pattern.test(key)) return family;
	const family = name
		.replace(STYLE_WORDS, '')
		.replace(/[-_,]+/g, ' ')
		.replace(/([a-z])([A-Z])|([A-Z]{2,})(?=[A-Z][a-z])/g, (_, low, high, caps) => (caps ? `${caps} ` : `${low} ${high}`))
		.replace(WHOLE, (s) => s.replace(' ', ''))
		.trim();
	if (/^[A-Za-z][A-Za-z0-9 ]{2,40}$/.test(family) && /[A-Za-z]{3}/.test(family) && !/^(font|unknown|cid|type|[a-z]{1,2}\d)/i.test(family)) return family;
	return font.fallback === 'serif' ? 'Times New Roman' : font.fallback === 'monospace' ? 'Courier New' : 'Arial';
}

/** 'NimbusRomNo9L-MediItal' → 'MediItal', 'HelveticaNeueLTStd-BdIt' → 'BdIt'. */
const styleOf = (f: PageFont) => /[-,]([A-Za-z]+)$/.exec(bare(f))?.[1] ?? '';
const isBold = (f: PageFont) => !!f.bold || /bold|black|heavy|demi|^(cmbx|cmssbx|sfbx|ptmb|phvb)/i.test(bare(f)) || /^(medi(?!um)|bd|bl[kc]?(?![a-z]{3})|hv|xb)/i.test(styleOf(f));
const isItalic = (f: PageFont) => !!f.italic || /italic|oblique|^(cmti|cmmi|cmsl|cmbxti|sfti|ptmri|ptmbi|phvro)/i.test(bare(f)) || /(^|[a-z])(it|ital|obl|ita)$|^i$/i.test(styleOf(f));
const isMono = (f: PageFont) => f.fallback === 'monospace' || officeFont(f) === 'Courier New';

/** PowerPoint sets Indian scripts in the "complex script" font; Windows has Nirmala UI for all of them. */
const complexFont = (text: string, family: string) => (INDIC.test(text) && !/noto|mangal|nirmala|kohinoor|lohit|kokila|aparajita|utsaah/i.test(family) ? 'Nirmala UI' : undefined);

/** How far a font's letters may hang below the baseline, as a share of the size. */
const DESCENT: Record<string, number> = { Arial: 0.21, Calibri: 0.25, 'Times New Roman': 0.22, Cambria: 0.22, 'Courier New': 0.3 };

// ── Lines ──────────────────────────────────────────────────────────────────

interface Line {
	x: number;
	right: number;
	y: number;
	size: number;
	runs: PageRun[];
	/** Where the text after a list mark starts. */
	textX: number;
	marker?: string;
	rtl: boolean;
}

const BULLET = /^[•●◦○▪▫■□‣⁃∙➢❖✓✔►▶–—*-]$/;
const NUMBER = /^\(?(?:\d{1,3}|[a-zA-Z]|[ivxIVX]{1,4})[.)]$/;
const START = /^([•●◦○▪▫■□‣⁃∙➢❖✓✔►▶]|[–—*-](?=\s)|\(?(?:\d{1,3}|[a-zA-Z]|[ivxIVX]{1,4})[.)](?=\s))\s*/;
const isMark = (text: string) => BULLET.test(text) || NUMBER.test(text);

const near = (a: number, b: number, slack: number) => Math.abs(a - b) <= slack;

/** Text drawn twice a hair apart is a shadow or a fake bold: the one on top is enough. */
function withoutEchoes(runs: PageRun[]): PageRun[] {
	const kept: PageRun[] = [];
	const seen = new Map<string, PageRun[]>();
	for (const run of [...runs].reverse()) {
		const same = seen.get(plain(run.text)) ?? [];
		if (same.some((r) => near(r.x, run.x, run.size * 0.15) && near(r.y, run.y, run.size * 0.15))) continue;
		seen.set(plain(run.text), [...same, run]);
		kept.push(run);
	}
	return kept.reverse();
}

function toLines(runs: PageRun[]): Line[] {
	const rows: { y: number; size: number; runs: PageRun[] }[] = [];
	for (const run of [...runs].sort((a, b) => a.y - b.y || a.x - b.x)) {
		const beside = (r: PageRun) => {
			const gap = Math.max(run.x - r.x - r.w, r.x - run.x - run.w);
			return gap > -0.5 * Math.min(r.size, run.size) && gap < 0.6 * Math.min(r.size, run.size);
		};
		const row = rows
			.slice(-16)
			.reverse()
			.find((r) => {
				const [off, size] = [Math.abs(r.y - run.y), Math.max(r.size, run.size)];
				// Raised and lowered small print shares the line it stands beside.
				return off <= size * 0.08 || (near(r.size, run.size, size * 0.2) && off <= size * 0.25) || (off <= size * 0.5 && !near(r.size, run.size, 0.3) && r.runs.some(beside));
			});
		if (!row) rows.push({ y: run.y, size: run.size, runs: [run] });
		else {
			row.runs.push(run);
			if (run.size > row.size) Object.assign(row, { y: run.y, size: run.size });
		}
	}
	const lines: Line[] = [];
	for (const row of rows) {
		let part: PageRun[] = [];
		let right = 0;
		const close = () => {
			if (part.length) lines.push(toLine(part));
			part = [];
		};
		for (const run of row.runs.sort((a, b) => a.x - b.x)) {
			const size = Math.max(run.size, part.at(-1)?.size ?? 0);
			if (part.length && run.x - right > size * (part.length === 1 && isMark(part[0]!.text.trim()) ? 5 : 1.25)) close();
			right = part.length ? Math.max(right, run.x + run.w) : run.x + run.w;
			part.push(run);
		}
		close();
	}
	return lines.sort((a, b) => a.y - b.y || a.x - b.x);
}

function toLine(runs: PageRun[]): Line {
	const base = runs.reduce((a, b) => (b.size > a.size ? b : a));
	const x = runs[0]!.x;
	const first = runs[0]!.text.trim();
	// Word's second-level bullet is an o in Courier.
	const alone = isMark(first) || (first === 'o' && isMono(runs[0]!.font) && runs.length > 1 && !isMono(runs[1]!.font));
	const inside = alone ? null : START.exec(runs[0]!.text.trimStart());
	const letters = runs.reduce((n, r) => n + r.text.length, 0);
	return {
		x,
		right: Math.max(...runs.map((r) => r.x + r.w)),
		y: base.y,
		size: base.size,
		runs,
		textX: alone && runs[1] ? runs[1].x : inside ? x + (runs[0]!.w * inside[0].length) / runs[0]!.text.length : x,
		...(alone && runs[1] ? { marker: first } : inside && !alone ? { marker: inside[1]! } : {}),
		rtl: runs.reduce((n, r) => n + (r.rtl ? r.text.length : 0), 0) > letters / 2
	};
}

// ── Boxes ──────────────────────────────────────────────────────────────────

type Align = 'left' | 'center' | 'right';

interface Block {
	lines: Line[];
	/** Alignments every line so far agrees with. */
	align: Align[];
}

/** The alignments left if this line joins the block, or null if it doesn't belong to it. */
function joins(block: Block, line: Line): Align[] | null {
	const last = block.lines.at(-1)!;
	const size = Math.max(last.size, line.size);
	const step = line.y - last.y;
	if (!near(last.size, line.size, size * 0.12) || last.rtl !== line.rtl || step < size * 0.7 || step > size * 2.2) return null;
	const steps = block.lines.slice(1).map((l, i) => l.y - block.lines[i]!.y);
	if (steps.length && step > Math.min(...steps) * 1.9) return null;
	const left = Math.min(...block.lines.map((l) => l.x));
	const list = !!line.marker || block.lines.some((l) => l.marker);
	const fits: Record<Align, boolean> = {
		left:
			block.lines.some((l) => near(l.x, line.x, size * 0.35)) ||
			// Under the text of a list item, a deeper or shallower item, or after a first line that's set in.
			(!!last.marker && near(line.x, last.textX, size * 0.6)) ||
			(list && !!line.marker && near(line.x, left, size * 4)) ||
			(block.lines.length === 1 && last.x > line.x && last.x - line.x <= size * 4 && near(last.right, line.right, size * 4)),
		center: near(line.x + line.right, last.x + last.right, size * 0.6),
		right: near(line.right, last.right, size * 0.3)
	};
	const align = block.align.filter((a) => fits[a]);
	return align.length ? align : null;
}

function toBlocks(lines: Line[]): Block[] {
	const blocks: Block[] = [];
	for (const line of lines) {
		let best: { block: Block; align: Align[] } | undefined;
		for (const block of blocks) {
			const align = joins(block, line);
			if (align && (!best || block.lines.at(-1)!.y > best.block.lines.at(-1)!.y)) best = { block, align };
		}
		if (best) {
			best.block.lines.push(line);
			best.block.align = best.align;
		} else blocks.push({ lines: [line], align: ['left', 'center', 'right'] });
	}
	return blocks;
}

const HAN = '\\u2e80-\\u9fff\\uf900-\\ufaff\\uff00-\\uffef';
const HAN_START = new RegExp(`^\\s*[${HAN}]`);
const HAN_END = new RegExp(`[${HAN}]$`);

const lineText = (line: Line) => line.runs.map((r) => r.text).join(' ').trim();

/** Width of a line's first word, estimated from its characters. */
function firstWord(line: Line): number {
	const run = line.runs[0]!;
	const word = (HAN_START.exec(run.text) ?? /^\s*\S+/.exec(run.text))?.[0] ?? run.text;
	return (run.w * word.length) / Math.max(1, run.text.length);
}

/** @param extra space to add between letters, beyond the PDF's own */
function toRuns(line: Line, skipMarker: boolean, extra: number): SlideRun[] {
	const runs = line.rtl ? [...line.runs].sort((a, b) => b.x - a.x) : line.runs;
	const out: SlideRun[] = [];
	let previous: PageRun | undefined;
	let marker = skipMarker ? line.marker! : '';
	for (const run of runs) {
		let text = run.text;
		if (marker) {
			const cut = text.trimStart();
			text = cut.startsWith(marker) ? cut.slice(marker.length).trimStart() : cut;
			marker = '';
			if (!text) continue;
		}
		const gap = previous ? (line.rtl ? previous.x - run.x - run.w : run.x - previous.x - previous.w) : 0;
		// Text recognition works word by word, so its pieces are words however close they stand.
		if (previous && out.length && (gap > Math.min(previous.size, run.size) * 0.15 || (run.recognised && previous.recognised))) {
			const before = out.at(-1)!;
			// A number and its heading stand apart, and a symbol may be left in the picture there. Otherwise one
			// space will do, however wide the line is set.
			const wide = gap > run.size * (out.length === 1 && before.text.trim().length <= 8 ? 0.7 : 0.95);
			before.text = `${before.text.trimEnd()}${' '.repeat(wide ? Math.round(gap / (run.size * 0.28)) : 1)}`;
			text = text.trimStart();
		}
		previous = run;
		const family = officeFont(run.font);
		const complex = complexFont(text, family);
		const raised = line.y - run.y;
		const small = run.size < line.size * 0.95 && (raised > line.size * 0.15 || raised < -line.size * 0.08);
		const spacing = (run.spacing ?? 0) + (run.apart ? 0 : extra);
		const next: SlideRun = {
			text,
			size: small ? line.size : run.size,
			font: family,
			...(run.font.fallback ? { generic: run.font.fallback } : {}),
			color: run.color ?? '#000000',
			...(complex ? { complexFont: complex } : {}),
			...(run.opacity < 1 ? { opacity: run.opacity } : {}),
			...(isBold(run.font) ? { bold: true } : {}),
			...(isItalic(run.font) ? { italic: true } : {}),
			...(run.underline ? { underline: true } : {}),
			...(small ? { shift: raised > 0 ? 0.3 : -0.25 } : {}),
			...(spacing ? { spacing } : {}),
			...(run.link ? { link: run.link } : {})
		};
		const last = out.at(-1);
		if (last && sameLook(last, next)) last.text += next.text;
		else out.push(next);
	}
	if (out[0]) out[0].text = out[0].text.trimStart();
	for (const run of out) run.text = accented(run.text);
	return out;
}

const ACCENTS: Record<string, string> = { '\u00a8': '\u0308', '\u00b4': '\u0301', '\u02c6': '\u0302', '\u02dc': '\u0303', '\u00b8': '\u0327', '\u02c7': '\u030c', '\u02d8': '\u0306', '\u02d9': '\u0307', '\u02da': '\u030a', '\u02dd': '\u030b' };
/** Older TeX files draw é as an accent and an e. */
const accented = (text: string) => text.replace(/([\u00a8\u00b4\u02c6\u02dc\u00b8\u02c7\u02d8-\u02da\u02dd]) ?([a-zA-Z\u0131])/g, (_, mark: string, letter: string) => `${letter === '\u0131' ? 'i' : letter}${ACCENTS[mark]}`.normalize('NFC'));

const sameLook = (a: SlideRun, b: SlideRun) =>
	a.font === b.font && a.color === b.color && a.link === b.link && a.shift === b.shift && a.complexFont === b.complexFont &&
	!!a.bold === !!b.bold && !!a.italic === !!b.italic && !!a.underline === !!b.underline && (a.opacity ?? 1) === (b.opacity ?? 1) && near(a.size, b.size, 0.3) && near(a.spacing ?? 0, b.spacing ?? 0, 0.02);

/** Recognised lines come out a little larger or smaller, darker or lighter than each other: use the usual. */
function evenOut({ lines }: Block): void {
	const runs = lines.flatMap((l) => l.runs);
	if (!runs.every((r) => r.recognised)) return;
	const usual = <T extends number | string>(values: T[]): T => values.sort()[values.length >> 1]!;
	const size = Math.round([...lines.map((l) => l.size)].sort((a, b) => a - b)[lines.length >> 1]! * 2) / 2;
	const color = usual(runs.map((r) => r.color ?? '#000000'));
	for (const line of lines) {
		line.size = size;
		line.runs = line.runs.map((r) => ({ ...r, size, color }));
	}
}

/** Which edge the lines keep to. A first line that's set in doesn't count against the left. */
function alignment({ lines, align }: Block, page?: number): Align {
	const size = lines[0]!.size;
	if (lines[0]!.rtl && align.includes('right')) return 'right';
	if (lines.length === 1 && page) {
		const { x, right, marker } = lines[0]!;
		// A line in the middle of the page is meant to be there.
		return !marker && x > page * 0.12 && near((x + right) / 2, page / 2, page * 0.008) ? 'center' : 'left';
	}
	const level = (some: Line[]) => Math.max(...some.map((l) => l.x)) - Math.min(...some.map((l) => l.x)) <= size * 0.35;
	const left = align.includes('left') && (lines.some((l) => l.marker) || level(lines) || (lines.length > 2 && level(lines.slice(1))));
	return left ? 'left' : (align.find((a) => a !== 'left') ?? 'left');
}

/** How wide a line comes out in the slide's fonts, and how many letters and spaces it has. */
function natural(line: Line, measure: Measure): { width: number; letters: number } {
	let width = 0;
	let letters = 0;
	let previous: PageRun | undefined;
	for (const run of [...line.runs].sort((a, b) => a.x - b.x)) {
		const text = run.text.trim();
		const own = run.apart ? null : measure(accented(text), { family: officeFont(run.font), bold: isBold(run.font), italic: isItalic(run.font) });
		width += own === null || INDIC.test(text) ? run.w : own * run.size + (run.spacing ?? 0) * [...text].length;
		letters += [...text].length;
		const gap = previous ? run.x - previous.x - previous.w : 0;
		// Between columns a gap is as wide as it was; between words it's a space.
		if (gap > run.size * 0.15) {
			width += gap > run.size * 0.7 ? gap : run.size * 0.27;
			letters++;
		}
		previous = run;
	}
	return { width, letters };
}

/** One block of lines as a text box, with its lines joined into paragraphs. */
function toBox(block: Block, angle: number, room: number, measure: Measure): SlideText {
	evenOut(block);
	const { lines } = block;
	const left = Math.min(...lines.map((l) => l.x));
	const right = Math.max(...lines.map((l) => l.right));
	const widest = right - left;
	const rtl = lines[0]!.rtl;
	const align = alignment(block, angle ? undefined : room);
	const width = (l: Line) => l.right - (align === 'left' ? left : l.x);
	// In running text nearly every line but the last is full, and few start with a capital. Otherwise it's a list.
	const mono = lines.every((l) => l.runs.every((r) => isMono(r.font)));
	const starts = lines.slice(1).map(lineText);
	const prose =
		lines.slice(0, -1).filter((l) => width(l) >= widest * 0.82).length >= (lines.length - 1) * 0.6 &&
		(lines.length < 3 || starts.filter((t) => !/^\P{L}*\p{Lu}/u.test(t)).length >= starts.length * 0.4);
	const steps = lines.slice(1).map((l, i) => l.y - lines[i]!.y).sort((a, b) => a - b);
	const step = steps[Math.floor(steps.length / 4)] ?? 0;
	const continues = (above: Line, line: Line) => {
		if (mono || line.marker || line.y - above.y > step * 1.12 || width(above) + above.size * 0.25 + firstWord(line) * 1.1 < widest) return false;
		const text = lineText(line);
		if (/^\p{Ll}/u.test(text)) return true;
		return prose && (lines.length > 2 || /^\p{Lo}/u.test(text) || /[,;-]$/.test(lineText(above)));
	};
	const groups: Line[][] = [];
	for (const [i, line] of lines.entries()) {
		if (i > 0 && continues(lines[i - 1]!, line)) groups.at(-1)!.push(line);
		else groups.push([line]);
	}
	const broken = groups.flatMap((g) => g.slice(0, -1));
	const justified = align === 'left' && !rtl && broken.length >= 2 && broken.every((l) => near(l.right, right, l.size * 0.12));

	// Lines have to break at the same words, so each must fit the box, but not with the next word added.
	const sizes = new Map(lines.map((l) => [l, natural(l, measure)]));
	const breaks = groups.flatMap((g) => g.slice(0, -1).map((l, i) => ({ line: l, next: firstWord(g[i + 1]!) + l.size * 0.25 })));
	const offset = (l: Line) => (align === 'left' ? l.x - left : 0);
	const longest = Math.max(...lines.map((l) => offset(l) + sizes.get(l)!.width));
	const shortest = Math.min(...breaks.map(({ line, next }) => offset(line) + sizes.get(line)!.width + next));
	// Apps measure text a little differently, so a line mustn't fit only just.
	const margin = lines[0]!.size * 0.35;
	const same = !breaks.length || (justified ? longest < widest - margin && shortest > widest + margin : shortest - longest > margin * 2);
	/** A hair more or less between letters makes a line as long as it was, where that decides what fits. */
	const spacing = (l: Line): number => {
		const { width: now, letters } = sizes.get(l)!;
		const own = l.right - l.x;
		const limit = widest - offset(l) - margin;
		const broken = breaks.some((b) => b.line === l);
		const goal = !breaks.length ? own : justified && broken ? limit : Math.min(own, limit);
		if (!letters || (breaks.length ? same || (!broken && now <= limit) : now <= own * 1.03)) return 0;
		return Math.min(l.size * 0.12, Math.max(-l.size * 0.12, (goal - now) / letters));
	};
	let previous: Line | undefined;
	let top = 0;
	let height = 0;
	const paragraphs = groups.map((group): SlideParagraph => {
		const first = group[0]!;
		const gap = previous ? first.y - previous.y : Infinity;
		const lineHeight = Math.min(gap, group.length > 1 ? (group.at(-1)!.y - first.y) / (group.length - 1) : first.size * 1.2);
		const before = previous ? gap - lineHeight : 0;
		if (!previous) top = first.y - lineHeight + first.size * (DESCENT[officeFont(first.runs[0]!.font)] ?? 0.22);
		height += before + lineHeight * group.length;
		// Text that returns to the edge under its bullet isn't set as a list: there the bullet is just a character.
		const hangs = !group[1] || near(group[1].x, first.textX, first.size * 0.6);
		const bullet = first.marker && BULLET.test(first.marker) && hangs ? first.marker : undefined;
		const runs: SlideRun[] = [];
		group.forEach((line, i) => {
			const next = toRuns(line, i === 0 && !!bullet, spacing(line));
			const last = runs.at(-1);
			if (last && next[0]) {
				if (!/[\s-]$/.test(last.text) && !(HAN_END.test(last.text) && HAN_START.test(next[0].text))) last.text += ' ';
				if (sameLook(last, next[0])) last.text += next.shift()!.text;
			}
			runs.push(...next);
		});
		previous = group.at(-1)!;
		const inset = (x: number) => (align === 'left' && !rtl && x - left > first.size * 0.2 ? x - left : 0);
		const start = inset(first.x);
		const text = first.marker && hangs ? inset(first.textX) : group[1] ? inset(group[1].x) : start;
		return {
			runs,
			align: justified && group.length > 1 ? 'justify' : align,
			...(rtl ? { rtl } : {}),
			lineHeight,
			...(before > 0.05 ? { before } : {}),
			...(text ? { indent: text } : {}),
			...(start !== text ? { firstLine: start } : {}),
			...(bullet ? { bullet: { char: bullet, color: first.runs[0]!.color ?? '#000000' } } : {})
		};
	});
	// Halfway between too narrow and too wide, so a font a little wider or narrower breaks lines at the same words.
	// Lines that aren't to break get room to spare.
	const [low, high] = same ? [longest, shortest] : [widest, Math.min(...breaks.map(({ line, next }) => line.right - (align === 'left' ? left : line.x) + next))];
	const w = !breaks.length
		? Math.max(widest * 1.02 + 1, Math.min(widest * 1.1 + lines[0]!.size, room - (align === 'left' ? left : 0)))
		: justified
			? widest + 0.5
			: low + Math.max(1, (Math.min(high, low + lines[0]!.size * 6) - low) / 2);
	const x = align === 'left' ? left : align === 'right' ? right - w : (left + right - w) / 2;
	return turned({ kind: 'text', x, y: top, w, h: height, paragraphs }, angle);
}

/** Boxes are laid out level and then turned about their middle, which has to land in the right place. */
function turned(box: SlideText, angle: number): SlideText {
	if (!angle) return box;
	const [cos, sin] = [Math.cos((angle * Math.PI) / 180), Math.sin((angle * Math.PI) / 180)];
	const [mx, my] = [box.x + box.w / 2, box.y + box.h / 2];
	return { ...box, x: mx * cos - my * sin - box.w / 2, y: mx * sin + my * cos - box.h / 2, rotate: angle };
}

/** All of a page's text as boxes, the largest near the top marked as the slide's title. */
export function textBoxes(runs: PageRun[], page: { width: number; height: number }, measure: Measure): SlideText[] {
	const angles = new Map<number, PageRun[]>();
	for (const run of withoutEchoes(runs)) angles.set(run.angle, [...(angles.get(run.angle) ?? []), run]);
	const boxes: { box: SlideText; size: number; text: string }[] = [];
	for (const [angle, group] of angles) {
		const [cos, sin] = [Math.cos((angle * Math.PI) / 180), Math.sin((angle * Math.PI) / 180)];
		const level = angle ? group.map((r) => ({ ...r, x: r.x * cos + r.y * sin, y: r.y * cos - r.x * sin })) : group;
		for (const block of toBlocks(toLines(level))) boxes.push({ box: toBox(block, angle, angle ? Infinity : page.width, measure), size: block.lines[0]!.size, text: block.lines.map(lineText).join(' ') });
	}
	const largest = Math.max(0, ...boxes.map((b) => b.size));
	const others = boxes.filter((b) => b.size < largest * 0.95);
	const title = boxes.find((b) => b.size >= largest * 0.95 && !b.box.rotate && b.text.length <= 160 && b.box.paragraphs.length <= 3 && b.box.y < page.height * (others.length ? 0.5 : 0.35));
	if (title && (!others.length || largest >= Math.max(...others.map((b) => b.size)) * 1.12)) title.box.title = true;
	return boxes.map((b) => b.box);
}
