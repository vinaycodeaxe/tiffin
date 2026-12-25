/**
 * What a page draws, in order: its text, pictures and shapes, each with its place on the page as shown.
 * PDF.js lists a page's drawing operations; its canvas keeps track of the state they draw in. This follows the
 * same state without a canvas, for tools that need to know what's on a page rather than what it looks like.
 */
import type { Area } from './pdf-layout';
import { multiply } from './pdf-extract';

/** PDF.js's operator list (its render() passes this to `operationsFilter`, getOperatorList() returns it). */
export interface OpList {
	fnArray: ArrayLike<number>;
	argsArray: ArrayLike<unknown>;
}

export interface Drawing {
	kind: 'text' | 'picture' | 'mask' | 'shape';
	/** Position in the operator list. */
	index: number;
	/** The part of the page it can touch, in points from the top left. For text, from the baseline to mid-height. */
	area: Area;
	/** Belongs to a comment, stamp or form field rather than to the page. */
	annotation: boolean;
	/** Text: its characters, without spaces. */
	text?: string;
	/** Text: '#rrggbb', or null for a pattern. */
	color?: string | null;
	/** Text: 0–1; 0 when it's there to be searched but isn't shown. */
	opacity?: number;
	/** Text: where its first letter stands, when that doesn't depend on the text before it. */
	at?: { x: number; y: number };
	/** Text: each piece with the same number starts where the one before it ended. */
	chain?: number;
	/** Text: a stencil for what's drawn next, as letters filled with a photo or a gradient are. */
	clips?: boolean;
	/** Text: on a layer that's switched off. */
	off?: boolean;
	/** Text: cut off, wholly or in part, by the edge of a frame or the page. */
	cut?: boolean;
	/** Text: how wide its letters are in the font, as a multiple of its size, and how many there are. */
	advance?: number;
	letters?: number;
	/** Text: extra space after each letter, as a multiple of its size. */
	tracking?: number;
	/** Pictures: PDF.js's name for the image data. */
	id?: string;
	/** Pictures: sides parallel to the page's. */
	upright?: boolean;
	/** Pictures and filled shapes: not see-through. */
	solid?: boolean;
	/** Shapes: their outline, for `touches`. */
	path?: { data: ArrayLike<number>; matrix: number[]; filled: boolean };
}

interface Box {
	x1: number;
	y1: number;
	x2: number;
	y2: number;
}

interface State {
	ctm: number[];
	clip: Box;
	fill: string | null;
	stroke: string | null;
	fillAlpha: number;
	strokeAlpha: number;
	/** Opacity of the groups around this. */
	group: number;
	/** Mixed with what's under it, like a highlighter. */
	blend: boolean;
	/** Drawn into a mask, not onto the page. */
	stencil: boolean;
	mode: number;
	/** Text position: matrix, start of the line, distance between lines and rise. */
	text: number[];
	line: [number, number];
	leading: number;
	rise: number;
	/** How far along the line text has got since it was placed; zero means the next text starts at `line`. */
	along: number;
	size: number;
	stretch: number;
	letterSpace: number;
	wordSpace: number;
}

const IDENTITY = [1, 0, 0, 1, 0, 0];

const intersect = (a: Box, b: Box): Box => ({ x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1), x2: Math.min(a.x2, b.x2), y2: Math.min(a.y2, b.y2) });
const area = (b: Box): Area => ({ x: b.x1, y: b.y1, w: Math.max(0, b.x2 - b.x1), h: Math.max(0, b.y2 - b.y1) });

/** Bounding box of a rectangle after a transform. */
function boxOf(m: number[], x1 = 0, y1 = 0, x2 = 1, y2 = 1): Box {
	const [a = 1, b = 0, c = 0, d = 1, e = 0, f = 0] = m;
	const xs = [x1, x2].flatMap((x) => [y1, y2].map((y) => a * x + c * y + e));
	const ys = [x1, x2].flatMap((x) => [y1, y2].map((y) => b * x + d * y + f));
	return { x1: Math.min(...xs), y1: Math.min(...ys), x2: Math.max(...xs), y2: Math.max(...ys) };
}

/** A text operation's characters, without spaces and invisible marks (as text content counts them), and widths. */
function glyphText(glyphs: unknown, s: State): { text: string; width: number; advance: number; letters: number } {
	let text = '';
	let width = 0;
	let advance = 0;
	let letters = 0;
	for (const glyph of (Array.isArray(glyphs) ? glyphs : []) as ({ unicode?: string; width?: number; isSpace?: boolean } | number | null)[]) {
		if (typeof glyph === 'number') width -= (glyph / 1000) * s.size;
		else if (glyph) {
			const letter = (glyph.unicode ?? '').replace(/[\s\p{Cf}]/gu, '');
			const own = (glyph.width ?? 0) / 1000;
			width += own * s.size + s.letterSpace + (glyph.isSpace ? s.wordSpace : 0);
			if (!letter) continue;
			text += letter;
			advance += own;
			letters++;
		}
	}
	return { text, width: width * s.stretch, advance, letters };
}

/**
 * @param OPS PDF.js's operation codes
 * @param view the viewport's transform (page space → page as shown)
 * @param shown whether a layer (optional content) is visible; default all
 */
export function drawings(list: OpList, OPS: Record<string, number>, view: number[], size: { width: number; height: number }, shown: (layer: unknown) => boolean = () => true): Drawing[] {
	const out: Drawing[] = [];
	const page: Box = { x1: 0, y1: 0, x2: size.width, y2: size.height };
	const start = (): State => ({ ctm: view.slice(), clip: page, fill: '#000000', stroke: '#000000', fillAlpha: 1, strokeAlpha: 1, group: 1, blend: false, stencil: false, mode: 0, text: IDENTITY, line: [0, 0], leading: 0, rise: 0, along: 0, size: 1, stretch: 1, letterSpace: 0, wordSpace: 0 });
	let s = start();
	const stack: State[] = [];
	const layers: boolean[] = [];
	let hidden = 0;
	let clipNext = false;
	let annotation = false;
	let chain = 0;
	const place = (x: number, y: number, matrix = s.text) => {
		s.text = matrix;
		s.line = [x, y];
		s.along = 0;
		chain++;
	};
	const solid = () => s.group * s.fillAlpha > 0.95 && !s.blend && !s.stencil;
	const paints = new Set(['stroke', 'closeStroke', 'fill', 'eoFill', 'fillStroke', 'eoFillStroke', 'closeFillStroke', 'closeEOFillStroke'].map((k) => OPS[k]));
	const save = () => void stack.push({ ...s });
	const restore = () => void (s = stack.pop() ?? s);
	const add = (d: Omit<Drawing, 'annotation'>) => {
		if (!hidden) out.push({ ...d, annotation });
	};
	const named = (name: string, index: number, args: unknown[]) => {
		const box = intersect(boxOf(s.ctm), s.clip);
		const [a = 1, b = 0, c = 0, d = 1] = s.ctm;
		const slack = 0.01 * Math.max(Math.abs(a) + Math.abs(b), Math.abs(c) + Math.abs(d));
		const upright = (Math.abs(b) <= slack && Math.abs(c) <= slack) || (Math.abs(a) <= slack && Math.abs(d) <= slack);
		add({ kind: name === 'picture' && !s.stencil ? 'picture' : 'mask', index, area: area(box), upright, solid: solid(), ...(typeof args[0] === 'string' ? { id: args[0] } : {}) });
	};

	for (let i = 0; i < list.fnArray.length; i++) {
		const fn = list.fnArray[i];
		const args = (list.argsArray[i] ?? []) as unknown[];
		switch (fn) {
			case OPS.save:
				save();
				break;
			case OPS.restore:
				restore();
				break;
			case OPS.transform:
				s.ctm = multiply(s.ctm, Array.from(args as number[]));
				break;
			case OPS.paintFormXObjectBegin: {
				save();
				const [matrix, bbox] = args as [ArrayLike<number> | null, ArrayLike<number> | null];
				if (matrix) s.ctm = multiply(s.ctm, Array.from(matrix));
				if (bbox) s.clip = intersect(s.clip, boxOf(s.ctm, bbox[0], bbox[1], bbox[2], bbox[3]));
				break;
			}
			case OPS.beginGroup:
				save();
				s.group *= s.fillAlpha;
				s.fillAlpha = s.strokeAlpha = 1;
				if ((args[0] as { smask?: unknown } | undefined)?.smask) s.stencil = true;
				break;
			case OPS.paintFormXObjectEnd:
			case OPS.endGroup:
				restore();
				break;
			case OPS.beginAnnotation: {
				stack.push(s);
				s = start();
				annotation = true;
				for (const m of [args[2], args[3]] as (ArrayLike<number> | null | undefined)[]) if (m) s.ctm = multiply(s.ctm, Array.from(m));
				break;
			}
			case OPS.endAnnotation:
				restore();
				annotation = false;
				break;
			case OPS.beginMarkedContent:
			case OPS.beginMarkedContentProps: {
				const visible = args[0] !== 'OC' || shown(args[1]);
				layers.push(visible);
				if (!visible) hidden++;
				break;
			}
			case OPS.endMarkedContent:
				if (layers.pop() === false) hidden--;
				break;
			case OPS.setFillRGBColor:
				s.fill = String(args[0]);
				break;
			case OPS.setStrokeRGBColor:
				s.stroke = String(args[0]);
				break;
			case OPS.setFillColorN:
				s.fill = null;
				break;
			case OPS.setStrokeColorN:
				s.stroke = null;
				break;
			case OPS.setFillTransparent:
				s.fill = 'transparent';
				break;
			case OPS.setStrokeTransparent:
				s.stroke = 'transparent';
				break;
			case OPS.setGState:
				for (const [key, value] of (args[0] ?? []) as [string, unknown][]) {
					if (key === 'ca') s.fillAlpha = Number(value);
					else if (key === 'CA') s.strokeAlpha = Number(value);
					else if (key === 'BM') s.blend = value !== 'source-over';
				}
				break;
			case OPS.beginText:
				place(0, 0, IDENTITY);
				break;
			case OPS.setTextMatrix:
				place(0, 0, Array.from(args[0] as ArrayLike<number>));
				break;
			case OPS.setFont:
				s.size = Math.abs(Number(args[1])) || 0;
				break;
			case OPS.setHScale:
				s.stretch = Number(args[0]) / 100;
				break;
			case OPS.setCharSpacing:
				s.letterSpace = Number(args[0]);
				break;
			case OPS.setWordSpacing:
				s.wordSpace = Number(args[0]);
				break;
			case OPS.setLeading:
				s.leading = -Number(args[0]);
				break;
			case OPS.setTextRise:
				s.rise = Number(args[0]);
				break;
			case OPS.setLeadingMoveText:
				s.leading = Number(args[1]);
				place(s.line[0] + Number(args[0]), s.line[1] + Number(args[1]));
				break;
			case OPS.moveText:
				place(s.line[0] + Number(args[0]), s.line[1] + Number(args[1]));
				break;
			case OPS.nextLine:
				place(s.line[0], s.line[1] + s.leading);
				break;
			case OPS.setTextRenderingMode:
				s.mode = Number(args[0]);
				break;
			case OPS.showText: {
				const { text, width, advance, letters } = glyphText(args[0], s);
				const m = multiply(multiply(s.ctm, s.text), [1, 0, 0, 1, s.line[0] + s.along, s.line[1] + s.rise]);
				const placed = !s.along;
				s.along += width;
				if (!text) break;
				// Modes: 0 fill, 1 outline, 2 both, 3 invisible; 4 more to add the shapes to the clipping path.
				const paint = s.mode % 4;
				const color = paint === 1 ? s.stroke : s.fill;
				const alpha = paint === 3 || color === 'transparent' ? 0 : s.group * (paint === 1 ? s.strokeAlpha : s.fillAlpha);
				const box = area(boxOf(m, 0, 0, width, s.size / 2));
				out.push({
					kind: 'text', index: i, area: box, annotation, text, chain, advance, letters, tracking: s.size ? (s.letterSpace * s.stretch) / s.size : 0,
					color: color === 'transparent' ? null : color,
					opacity: hidden ? 0 : alpha,
					...(placed ? { at: { x: m[4]!, y: m[5]! } } : {}),
					...(overlap(area(s.clip), box) < box.w * box.h * 0.8 ? { cut: true } : {}),
					...(s.mode >= 4 || s.stencil ? { clips: true } : {}),
					...(hidden ? { off: true } : {})
				});
				break;
			}
			case OPS.clip:
			case OPS.eoClip:
				clipNext = true;
				break;
			case OPS.constructPath: {
				const [op, path, bounds] = args as [number, unknown[] | null, ArrayLike<number> | null];
				const box = bounds ? boxOf(s.ctm, bounds[0], bounds[1], bounds[2], bounds[3]) : null;
				if (box && paints.has(op)) {
					const filled = op !== OPS.stroke && op !== OPS.closeStroke;
					const data = path?.[0] as ArrayLike<number> | undefined;
					add({ kind: 'shape', index: i, area: area(intersect(box, s.clip)), solid: filled && solid(), ...(data?.length ? { path: { data, matrix: s.ctm, filled } } : {}) });
				}
				if (clipNext) {
					// Clipping to an empty path hides everything after it.
					s.clip = box ? intersect(s.clip, box) : { x1: 0, y1: 0, x2: 0, y2: 0 };
					clipNext = false;
				}
				break;
			}
			case OPS.rawFillPath:
			case OPS.shadingFill:
			case OPS.paintSolidColorImageMask:
			case OPS.paintImageXObjectRepeat:
			case OPS.paintInlineImageXObjectGroup:
			case OPS.paintImageMaskXObjectRepeat:
			case OPS.paintImageMaskXObjectGroup:
				add({ kind: 'shape', index: i, area: area(s.clip), solid: solid() });
				break;
			case OPS.paintImageXObject:
			case OPS.paintInlineImageXObject:
				named('picture', i, args);
				break;
			case OPS.paintImageMaskXObject:
				named('mask', i, args);
				break;
		}
	}
	return out;
}

const overlap = (a: Area, b: Area) => Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));

/** The boxes a path's lines run through, or those its filled parts lie in. */
function* pieces({ data, matrix, filled }: NonNullable<Drawing['path']>): Generator<Box> {
	const [a = 1, b = 0, c = 0, d = 1, e = 0, f = 0] = matrix;
	const empty = (): Box => ({ x1: Infinity, y1: Infinity, x2: -Infinity, y2: -Infinity });
	const grow = (box: Box, [x, y]: readonly [number, number]) => {
		box.x1 = Math.min(box.x1, x);
		box.y1 = Math.min(box.y1, y);
		box.x2 = Math.max(box.x2, x);
		box.y2 = Math.max(box.y2, y);
	};
	const point = (i: number) => [a * data[i]! + c * data[i + 1]! + e, b * data[i]! + d * data[i + 1]! + f] as const;
	// PDF.js's path codes: 0 move, 1 line, 2 curve, 3 quadratic curve, 4 close; each is followed by its points.
	const points = [1, 1, 3, 2, 0];
	let first: readonly [number, number] = [0, 0];
	let last = first;
	let part = empty();
	for (let i = 0; i < data.length; ) {
		const code = data[i++]!;
		const count = points[code];
		if (count === undefined) return;
		if (code === 0) {
			if (filled && part.x1 < Infinity) yield part;
			part = empty();
			first = last = point(i);
			grow(part, first);
		} else {
			const box = filled ? part : empty();
			grow(box, last);
			for (let k = 0; k < count; k++) grow(box, (last = point(i + k * 2)));
			if (code === 4) grow(box, (last = first));
			if (!filled) yield box;
		}
		i += count * 2;
	}
	if (filled && part.x1 < Infinity) yield part;
}

/**
 * Whether something is drawn across an area: a shape's fill or lines, or a picture. A frame around it, or
 * a line along its edge, isn't across it.
 */
export function touches(d: Drawing, target: Area): boolean {
	const size = target.w * target.h;
	if (overlap(d.area, target) <= size * 0.02 && (!d.path || d.path.filled)) return false;
	if (!d.path) return true;
	const [dx, dy] = [Math.min(3, target.w * 0.1), Math.min(3, target.h * 0.1)];
	const inner: Area = { x: target.x + dx, y: target.y + dy, w: target.w - 2 * dx, h: target.h - 2 * dy };
	for (const box of pieces(d.path)) {
		if (d.path.filled ? overlap(area(box), target) > size * 0.02 : box.x1 < inner.x + inner.w && box.x2 > inner.x && box.y1 < inner.y + inner.h && box.y2 > inner.y) return true;
	}
	return false;
}

/** The share of an area that a picture or a filled shape is painted over, from 0 to 1. */
export function covered(d: Drawing, target: Area): number {
	const size = target.w * target.h;
	if (!d.solid || !size) return 0;
	if (!d.path) return overlap(d.area, target) / size;
	let most = 0;
	for (const box of pieces(d.path)) most = Math.max(most, overlap(area(box), target));
	return Math.min(most, overlap(d.area, target)) / size;
}
