/**
 * Documents set in pages. A page is laid out once, as marks at fixed places. The PDF (typeset-pdf.ts), the preview
 * and the picture (typeset-canvas.ts) all draw those same marks, so they can't differ. Lengths are points from the
 * page's top left corner. Nothing here needs a browser.
 *
 *   const flow = new Flow(fonts, 480, ids());
 *   flow.text('H2', [{ text: 'Experience' }], heading, { keep: true });
 *   flow.text('P', [{ text: 'Example Foods', bold: true }, { text: ', Pune' }], body, { right: [{ text: '2022' }] });
 *   const pages = paginate(flow.strips, () => 700);
 */
import { splitByScript, type Script } from './fonts';
import type { PathStep } from './page-art';
import type { PdfTextFonts, TextStyle } from './pdf-text';
import { graphemes } from './wrap';

export type Measure = Pick<PdfTextFonts, 'measure'>;

export interface TextMark extends TextStyle {
	kind: 'text';
	text: string;
	x: number;
	/** The baseline. */
	y: number;
	size: number;
	colour: string;
	width: number;
	/** Where the text links to. */
	href?: string;
}

export interface PathMark {
	kind: 'path';
	path: PathStep[];
	fill?: string;
	stroke?: string;
	width?: number;
	dash?: number[];
	round?: boolean;
}

export interface PhotoMark {
	kind: 'photo';
	x: number;
	y: number;
	width: number;
	height: number;
	/** How round its corners are. */
	radius: number;
}

export type Mark = TextMark | PathMark | PhotoMark;

/** What marks are to a screen reader. It skips an artifact, such as a border or a page number. */
export type Role = 'H1' | 'H2' | 'H3' | 'P' | 'LI' | 'Figure' | 'Artifact';

/** Marks that belong together, in reading order. The parts of a paragraph on two pages have the same id. */
export interface Group {
	role: Role;
	id: number;
	marks: Mark[];
}

export interface SetPage {
	width: number;
	height: number;
	groups: Group[];
}

/** How a piece of text looks. Spans can differ from the rest of their paragraph. */
export interface Type extends TextStyle {
	size: number;
	colour: string;
	/** Baseline to baseline, as a multiple of the size. Scripts with taller letters get more. */
	lead: number;
}

export interface Span extends TextStyle {
	text: string;
	colour?: string;
	size?: number;
	href?: string;
}

/** A strip of a column that stays in one piece, such as a line of text. */
export interface Strip {
	/** Space above it, left out at the top of a page. */
	gap: number;
	height: number;
	role: Role;
	id: number;
	marks: Mark[];
	/** The next strip has to be on the same page. */
	keep: boolean;
}

/** How far letters reach above and below the baseline, and comfortable line spacing, as multiples of the size. */
const REACH: Record<Script, { up: number; down: number; lead: number }> = {
	latin: { up: 0.9, down: 0.22, lead: 0 },
	devanagari: { up: 0.92, down: 0.32, lead: 1.44 },
	bengali: { up: 0.92, down: 0.33, lead: 1.44 },
	gurmukhi: { up: 0.92, down: 0.3, lead: 1.42 },
	gujarati: { up: 0.92, down: 0.3, lead: 1.42 },
	oriya: { up: 0.92, down: 0.3, lead: 1.42 },
	tamil: { up: 0.9, down: 0.33, lead: 1.42 },
	telugu: { up: 0.9, down: 0.48, lead: 1.54 },
	kannada: { up: 0.9, down: 0.53, lead: 1.58 },
	malayalam: { up: 0.9, down: 0.35, lead: 1.46 }
};
/** The Latin line spacing that the other scripts' figures above go with. */
const USUAL = 1.32;

const scripts = (text: string) => new Set(splitByScript(text).map((run) => run.script));

const styleOf = (span: Span, type: Type): TextStyle & { size: number } => ({
	size: span.size ?? type.size, bold: span.bold ?? type.bold, italic: span.italic ?? type.italic, family: span.family ?? type.family
});

/** The room one line takes, and where its baseline is in that. */
function lineBox(texts: { text: string; size: number }[], lead: number): { height: number; base: number } {
	let up = 0;
	let down = 0;
	let height = 0;
	for (const { text, size } of texts)
		for (const script of scripts(text)) {
			const reach = REACH[script];
			up = Math.max(up, reach.up * size);
			down = Math.max(down, reach.down * size);
			height = Math.max(height, size * Math.max(lead, (reach.lead * lead) / USUAL));
		}
	height = Math.max(height, up + down);
	return { height, base: (height - up - down) / 2 + up };
}

interface Part {
	/** Which span it's from. */
	span: number;
	text: string;
	width: number;
}

/** Text that a line can only hold whole, with a space before it or not. */
interface Atom {
	parts: Part[];
	width: number;
	space: boolean;
}

export interface Line {
	parts: (Part & { x: number })[];
	width: number;
}

/** A word can also break after a hyphen, dash or slash between two letters. */
const JOINTS = /(?<=\p{L}[-\u2010\u2013\u2014/])(?=\p{L})/u;
/** Where a web or email address is best cut. */
const SEPARATORS = /(?<=[/._@?&=#~+:,;-])/;

/** Breaks text into lines no wider than `width`. A longer word is cut, an address after one of its separators. */
export function breakLines(fonts: Measure, spans: Span[], type: Type, width: number): Line[] {
	const styles = spans.map((span) => styleOf(span, type));
	const measure = (text: string, i: number) => fonts.measure(text, styles[i]!.size, styles[i]);
	const atoms: Atom[] = [];
	let space = false;
	let open = false;
	spans.forEach((span, i) => {
		for (const piece of span.text.split(/( +)/)) {
			if (!piece) continue;
			if (piece.startsWith(' ')) {
				space = true;
				open = false;
				continue;
			}
			for (const [k, text] of piece.split(JOINTS).entries()) {
				const part = { span: i, text, width: measure(text, i) };
				if (!k && open) {
					const last = atoms.at(-1)!;
					last.parts.push(part);
					last.width += part.width;
				} else atoms.push({ parts: [part], width: part.width, space: !k && space });
				open = true;
				space = false;
			}
		}
	});

	/** As much of a word as fits, and the rest of it. */
	const cut = (atom: Atom, room: number): [Atom, Atom | null] => {
		const pieces = atom.parts.flatMap(({ span, text }) =>
			text.split(SEPARATORS).flatMap((chunk) => graphemes(chunk).map((letter, i, all) => ({ span, text: letter, ends: i === all.length - 1 })))
		);
		/** How many letters fit by the width that each has on its own, and that width. An early separator would leave a short line. */
		const most = (room: number): [count: number, width: number] => {
			let end: [number, number] = [0, 0];
			let best: [number, number] | undefined;
			for (const { text, span, ends } of pieces) {
				const wide = end[1] + measure(text, span);
				if (end[0] && wide > room) return best ?? end;
				end = [end[0] + 1, wide];
				if (ends && wide > room * 0.4) best = end;
			}
			return end;
		};
		const join = (from: number, to: number): Atom => {
			const parts: Part[] = [];
			for (const { span, text } of pieces.slice(from, to)) {
				const last = parts.at(-1);
				if (last?.span === span) last.text += text;
				else parts.push({ span, text, width: 0 });
			}
			for (const part of parts) part.width = measure(part.text, part.span);
			return { parts, width: parts.reduce((n, part) => n + part.width, 0), space: false };
		};
		let [count, wide] = most(room);
		let first = join(0, count);
		// Beside each other they can take more, see below.
		while (count > 1 && first.width > room + 0.5) {
			[count, wide] = most(Math.min(wide - 0.01, (wide * room) / first.width));
			first = join(0, count);
		}
		return [first, count < pieces.length ? join(count, pieces.length) : null];
	};

	/** Words beside each other, as one text for each span. */
	const joined = (row: Atom[]): Line => {
		const parts: Line['parts'] = [];
		for (const [i, atom] of row.entries())
			for (const [k, part] of atom.parts.entries()) {
				const last = parts.at(-1);
				if (last && i && !k && atom.space) last.text += ' ';
				if (last?.span === part.span) last.text += part.text;
				else parts.push({ ...part, x: 0 });
			}
		let x = 0;
		for (const part of parts) {
			part.x = x;
			part.width = measure(part.text, part.span);
			x += part.width;
		}
		return { parts, width: x };
	};

	const lines: Line[] = [];
	let row: Atom[] = [];
	let used = 0;
	const queue = atoms.reverse();
	do {
		let atom = queue.pop();
		const gap = row.length && atom?.space ? measure(' ', atom.parts[0]!.span) : 0;
		if (atom && (!row.length || used + gap + atom.width <= width + 0.01)) {
			if (atom.width > width + 0.01) {
				const [first, rest] = cut(atom, width);
				if (rest) queue.push(rest);
				atom = { ...first, space: atom.space };
			}
			used += gap + atom.width;
			row.push(atom);
			continue;
		}
		if (atom) queue.push(atom);
		let line = joined(row);
		// Digits and spaces beside Hindi letters are in their font, which can be wider than when they're on their own.
		while (row.length > 1 && line.width > width + 0.5) {
			queue.push(row.pop()!);
			line = joined(row);
		}
		// Copied text and screen readers need the space that the line break replaces.
		if (line.parts.length && queue.at(-1)?.space) line.parts.at(-1)!.text += ' ';
		lines.push(line);
		row = [];
		used = 0;
	} while (queue.length || row.length);
	return lines;
}

export interface TextOptions {
	align?: 'left' | 'center';
	/** Stay with what comes next. */
	keep?: boolean;
	/** Text at the right end of the first line. */
	right?: Span[];
	/** Room on the left, where the first line can have a mark such as a bullet or a label. */
	indent?: number;
	marker?: Span[];
	/** Where that mark ends. Without this it starts at the left. */
	markerEnd?: number;
	/** Drawn behind the whole text. Its marks are placed from the first line's top left. */
	behind?: (width: number, height: number) => Mark[];
}

/** Short texts with a mark between them, and which of them share a line. No line starts or ends with a mark. */
export function rowLines(fonts: Measure, items: Span[], type: Type, mark: Span, width: number) {
	const set = (span: Span) => breakLines(fonts, [span], type, Infinity)[0]!;
	const space = type.size * 0.55;
	const middle = set(mark);
	const lines: { span: Span; parts: Line['parts']; width: number; x: number }[][] = [];
	let x = 0;
	for (const span of items) {
		if (!span.text.trim()) continue;
		const whole = set(span);
		// Longer than a line, so it's cut like any other text.
		const pieces = whole.width > width ? breakLines(fonts, [span], type, width) : [whole];
		for (const [i, piece] of pieces.entries()) {
			const gap = 2 * space + middle.width;
			if (!lines.length || i || x + gap + piece.width > width) {
				lines.push([]);
				x = 0;
			} else x += gap;
			lines.at(-1)!.push({ span, parts: piece.parts, width: piece.width, x });
			x += piece.width;
		}
	}
	return { lines, middle, space };
}

/** One column of a document, set from top to bottom. paginate() then cuts it into pages. */
export class Flow {
	readonly strips: Strip[] = [];
	/** How far down the column is, as long as it's on one page. */
	height = 0;
	private gap = 0;
	private narrow = { until: 0, by: 0 };

	constructor(
		private readonly fonts: Measure,
		private readonly full: number,
		private readonly id: () => number
	) {}

	/** Room for the next text: less of it beside a photo. */
	get width(): number {
		return this.full - (this.height + this.gap < this.narrow.until ? this.narrow.by : 0);
	}

	/** Space before what comes next. When asked twice, the larger counts. */
	space(points: number): void {
		this.gap = Math.max(this.gap, points);
	}

	/** Leave room for a photo on the right, `by` wide, down to `until` from the top of the column. */
	beside(until: number, by: number): void {
		this.narrow = { until, by };
	}

	/** What comes next is the first of a new list. The points of one list have numbers that follow each other. */
	list(): void {
		this.id();
	}

	add(strip: Pick<Strip, 'height' | 'marks'> & Partial<Strip>): void {
		const gap = this.strips.length ? this.gap : 0;
		this.gap = 0;
		this.strips.push({ gap, role: 'Artifact', id: strip.id ?? this.id(), keep: false, ...strip });
		this.height += gap + strip.height;
	}

	/** A paragraph, or a heading with what belongs at the end of its line. */
	text(role: Role, spans: Span[], type: Type, o: TextOptions = {}): void {
		const indent = o.indent ?? 0;
		const width = this.width - indent;
		const line = (parts: Span[], room: number) => breakLines(this.fonts, parts, type, room);
		let right = o.right?.some((s) => s.text) ? line(o.right, Infinity)[0]! : undefined;
		let below: Span[] | undefined;
		// Something long there would squeeze the text, so it goes on a line of its own.
		if (right && right.width > width * 0.45) {
			right = undefined;
			below = o.right;
		}
		const lines = line(spans, right ? width - right.width - type.size : width);
		const id = this.id();
		const boxes = lines.map((l, i) => {
			const all = [
				...l.parts.map((p) => ({ text: p.text, size: spans[p.span]!.size ?? type.size })),
				...(i ? [] : [...(right ? o.right! : []), ...(o.marker ?? [])].map((s) => ({ text: s.text, size: s.size ?? type.size })))
			];
			return lineBox(all, type.lead);
		});
		const total = boxes.reduce((n, b) => n + b.height, 0);
		lines.forEach((l, i) => {
			const { height, base } = boxes[i]!;
			const marks: Mark[] = [];
			const put = (from: Span[], parts: Line['parts'], x: number) => {
				for (const p of parts) {
					const s = from[p.span]!;
					const mark: TextMark = { kind: 'text', text: p.text, x: x + p.x, y: base, width: p.width, colour: s.colour ?? type.colour, ...styleOf(s, type) };
					marks.push(s.href ? { ...mark, href: s.href } : mark);
				}
			};
			if (!i) {
				marks.push(...(o.behind?.(width + indent, total) ?? []));
				if (o.marker) {
					const mark = line(o.marker, Infinity)[0]!;
					put(o.marker, mark.parts, o.markerEnd === undefined ? 0 : o.markerEnd - mark.width);
				}
			}
			put(spans, l.parts, indent + (o.align === 'center' ? (width - l.width) / 2 : 0));
			if (!i && right) put(o.right!, right.parts, indent + width - right.width);
			// A page never starts or ends with just one line of a longer paragraph.
			const together = lines.length > 1 && (i === 0 || i === lines.length - 2);
			const end = i === lines.length - 1;
			this.add({ role, id, height, marks, keep: together || (end && (!!below || !!o.keep)) });
		});
		if (below) this.text(role, below, type, { indent, keep: o.keep, align: o.align });
	}

	/** Short items beside each other with a mark between them, on as many lines as they need. */
	row(items: Span[], type: Type, mark: Span, o: Pick<TextOptions, 'align' | 'keep'> = {}): void {
		const { width } = this;
		const { lines, middle, space } = rowLines(this.fonts, items, type, mark, width);
		const id = this.id();
		lines.forEach((line, i) => {
			const last = line.at(-1)!;
			const { height, base } = lineBox(line.map(({ span }) => ({ text: span.text, size: span.size ?? type.size })), type.lead);
			const left = o.align === 'center' ? (width - last.x - last.width) / 2 : 0;
			const marks: Mark[] = [];
			const put = (from: Span, parts: Line['parts'], at: number, end: string) => {
				for (const part of parts) {
					const own: TextMark = { kind: 'text', text: part.text, x: left + at + part.x, y: base, width: part.width, colour: from.colour ?? type.colour, ...styleOf(from, type) };
					marks.push(from.href ? { ...own, href: from.href } : own);
				}
				// Copied text needs a space where the page only has a gap.
				(marks.at(-1) as TextMark).text += end;
			};
			line.forEach(({ span, parts, width: wide, x: at }, k) => {
				put(span, parts, at, k < line.length - 1 ? ' ' : '');
				if (k < line.length - 1) put(mark, middle.parts, at + wide + space, ' ');
			});
			this.add({ role: 'P', id, height, marks, keep: i < lines.length - 1 || !!o.keep });
		});
	}

	/** A line across the column. */
	rule(colour: string, thickness: number, o: { keep?: boolean; width?: number; center?: boolean } = {}): void {
		const width = o.width ?? this.width;
		const x = o.center ? (this.width - width) / 2 : 0;
		const y = thickness / 2;
		this.add({ height: thickness, keep: o.keep ?? false, marks: [{ kind: 'path', path: [['M', x, y], ['L', x + width, y]], stroke: colour, width: thickness }] });
	}
}

export interface Placed {
	strip: Strip;
	/** From the top of the column on its page. */
	y: number;
}

/**
 * Cuts a column into pages. `room` is the height a page has for it. A heading goes with what follows it. A page with
 * less room than the next one stays empty when what belongs together doesn't fit there.
 */
export function paginate(strips: Strip[], room: (page: number) => number): Placed[][] {
	const pages: Placed[][] = [];
	for (let start = 0; start < strips.length; ) {
		const page: Placed[] = [];
		const most = room(pages.length);
		let y = 0;
		let end = start;
		while (end < strips.length) {
			const strip = strips[end]!;
			const top = page.length ? y + strip.gap : 0;
			if (page.length && top + strip.height > most + 0.01) break;
			page.push({ strip, y: top });
			y = top + strip.height;
			end++;
		}
		const full = y > most + 0.01;
		if (end < strips.length || full) {
			let cut = end;
			while (cut > start && strips[cut - 1]!.keep) cut--;
			if ((cut === start || full) && room(pages.length + 1) > most + 0.01) {
				pages.push([]);
				continue;
			}
			// Unless that leaves nothing: more is tied together than any page holds.
			if (cut > start) {
				page.length = cut - start;
				end = cut;
			}
		}
		pages.push(page);
		start = end;
	}
	return pages;
}

const shift = (path: PathStep[], x: number, y: number): PathStep[] =>
	path.map(([step, ...at]) => [step, ...at.map((n, i) => n + (i % 2 ? y : x))] as PathStep);

export const moved = (mark: Mark, x: number, y: number): Mark =>
	mark.kind === 'path' ? { ...mark, path: shift(mark.path, x, y) } : { ...mark, x: mark.x + x, y: mark.y + y };

/** Puts a part of a column on a page. */
export function place(page: SetPage, column: Placed[], x: number, top: number): void {
	for (const { strip, y } of column) {
		const marks = strip.marks.map((mark) => moved(mark, x, top + y));
		const last = page.groups.at(-1);
		if (last?.id === strip.id) last.marks.push(...marks);
		else page.groups.push({ role: strip.role, id: strip.id, marks });
	}
}

/** Numbers for the groups of one document. */
export function ids(): () => number {
	let last = 0;
	return () => ++last;
}

/** The path of a rectangle with round corners, or of a circle when they're round enough. */
export function rounded(x: number, y: number, w: number, h: number, r: number): PathStep[] {
	r = Math.min(r, w / 2, h / 2);
	// How far the curve's control points stay from the corner.
	const k = r * 0.4477152502;
	const [e, b] = [x + w, y + h];
	return [
		['M', x + r, y], ['L', e - r, y], ['C', e - k, y, e, y + k, e, y + r],
		['L', e, b - r], ['C', e, b - k, e - k, b, e - r, b],
		['L', x + r, b], ['C', x + k, b, x, b - k, x, b - r],
		['L', x, y + r], ['C', x, y + k, x + k, y, x + r, y], ['Z']
	];
}

/** Between two values: `loose` at 0 and `tight` at 1. */
export const between = (loose: number, tight: number, at: number) => loose + (tight - loose) * at;

const STEPS = 12;

export interface Fitted {
	pages: SetPage[];
	/** From 0 (as designed) to 1 (as tight as stays readable). */
	tight: number;
}

/** The loosest setting that needs just one page. Null when even the tightest isn't enough. */
export function onOnePage(lay: (tight: number) => SetPage[]): Fitted | null {
	let best: Fitted | null = null;
	let low = 0;
	let high = STEPS;
	while (low <= high) {
		// The tightest comes first. If that needs more pages, so do all the others.
		const step: number = best ? (low + high) >> 1 : high;
		const tight = step / STEPS;
		const pages = lay(tight);
		if (pages.length > 1) {
			if (!best) return null;
			low = step + 1;
		} else {
			best = { pages, tight };
			high = step - 1;
		}
	}
	return best;
}

export interface Layout extends Fitted {
	/** Whether it would fit on one page while it stays readable. Null when it does without that. */
	fits: boolean | null;
}

/** The pages as designed, or on one page where that's wanted and possible. */
export function layOut(lay: (tight: number) => SetPage[], onePage: boolean): Layout {
	const pages = lay(0);
	if (pages.length < 2) return { pages, tight: 0, fits: null };
	const one = onOnePage(lay);
	return { ...((onePage && one) || { pages, tight: 0 }), fits: !!one };
}

/** Every piece of text on these pages, for the fonts to load. */
export const textsOf = (pages: SetPage[]): TextMark[] =>
	pages.flatMap((p) => p.groups.flatMap((g) => g.marks.filter((m): m is TextMark => m.kind === 'text')));
