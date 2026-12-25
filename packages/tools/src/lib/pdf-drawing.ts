/** Follows what a page's content draws, and where. */
import type { ContentOp } from './pdf-content';

export type Matrix = [number, number, number, number, number, number];
export const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];

export const multiply = (m: Matrix, by: Matrix): Matrix => [
	m[0] * by[0] + m[1] * by[2], m[0] * by[1] + m[1] * by[3], m[2] * by[0] + m[3] * by[2], m[2] * by[1] + m[3] * by[3],
	m[4] * by[0] + m[5] * by[2] + by[4], m[4] * by[1] + m[5] * by[3] + by[5]
];

/** Undoes a matrix. Undefined for one that flattens everything. */
export function inverse([a, b, c, d, e, f]: Matrix): Matrix | undefined {
	const size = a * d - b * c;
	return size ? [d / size, -b / size, -c / size, a / size, (c * f - d * e) / size, (b * e - a * f) / size] : undefined;
}

export const matrixIn = (values: (number | string | null)[] | number[] | undefined): Matrix | undefined =>
	values?.length === 6 && values.every((v) => typeof v === 'number') ? ([...values] as Matrix) : undefined;

export interface Box {
	left: number;
	bottom: number;
	right: number;
	top: number;
	/** Not all of it is filled: 1 when only the corners are empty, as in a circle, 2 when the middle can be too, as in a ring. */
	loose?: number;
}

export const widthOf = (box: Box) => box.right - box.left;
export const heightOf = (box: Box) => box.top - box.bottom;
export const areaOf = (box: Box) => Math.max(0, widthOf(box)) * Math.max(0, heightOf(box));
/** Whether `box` hides all of `other`, give or take half a point. */
export const covers = (box: Box, other: Box) => box.left <= other.left + 0.5 && box.right >= other.right - 0.5 && box.bottom <= other.bottom + 0.5 && box.top >= other.top - 0.5;
export const EVERYWHERE: Box = { left: -Infinity, bottom: -Infinity, right: Infinity, top: Infinity };
/** The part of a box that is inside another one. Nothing of it can be left. */
export const within = (box: Box, by: Box): Box => ({ left: Math.max(box.left, by.left), bottom: Math.max(box.bottom, by.bottom), right: Math.min(box.right, by.right), top: Math.min(box.top, by.top), loose: Math.max(box.loose ?? 0, by.loose ?? 0) });
export const meets = (box: Box, other: Box) => box.left < other.right && box.right > other.left && box.bottom < other.top && box.top > other.bottom;

export const cornersOf = ({ left, bottom, right, top }: Box): [number, number][] => [[left, bottom], [right, bottom], [left, top], [right, top]];

export function around(points: [number, number][], matrix: Matrix): Box {
	const box: Box = { left: Infinity, bottom: Infinity, right: -Infinity, top: -Infinity };
	for (const [x, y] of points) {
		const px = matrix[0] * x + matrix[2] * y + matrix[4];
		const py = matrix[1] * x + matrix[3] * y + matrix[5];
		box.left = Math.min(box.left, px);
		box.right = Math.max(box.right, px);
		box.bottom = Math.min(box.bottom, py);
		box.top = Math.max(box.top, py);
	}
	return box;
}

function grow(box: Box, by: Box) {
	box.left = Math.min(box.left, by.left);
	box.right = Math.max(box.right, by.right);
	box.bottom = Math.min(box.bottom, by.bottom);
	box.top = Math.max(box.top, by.top);
}

type Point = [number, number];
/** The area between a line and the origin. Added up around a shape, they make the shape's own. */
const triangle = (from: Point, to: Point) => (from[0] * to[1] - to[0] * from[1]) / 2;
/** The same for a curve that two points in between pull at. */
const bow = (from: Point, a: Point, b: Point, to: Point) =>
	(6 * triangle(from, a) + 3 * triangle(from, b) + triangle(from, to) + 3 * triangle(a, b) + 3 * triangle(a, to) + 6 * triangle(b, to)) / 10;

export const UNIT: [number, number][] = [[0, 0], [1, 0], [0, 1], [1, 1]];

/** One closed or open shape of a path. */
export interface Part {
	box: Box;
	lines: number;
	curves: number;
}

export interface Path {
	/** Where it begins in the content. */
	start: number;
	box: Box;
	steps: number;
	clips: boolean;
	parts: Part[];
	area: number;
}

/** Settings for text, which q and Q save and restore with the rest. */
interface TextSettings {
	size: number;
	/** Added after every letter, and after every space. */
	spacing: number;
	words: number;
	stretch: number;
	rise: number;
	leading: number;
	mode: number;
}

/** Where drawing happens: the coordinate system, the text line and the path being built. */
export class Pen {
	text: TextSettings = { size: 0, spacing: 0, words: 0, stretch: 1, rise: 0, leading: 0, mode: 0 };
	/** Letters have been added to the clip, so that what is painted fills them. */
	lettered = false;
	/** How wide lines are drawn. */
	thick = 1;
	private line: Matrix = IDENTITY;
	/** Where the next letter goes. */
	private at: Matrix = IDENTITY;
	private readonly saved: Pick<Pen, 'matrix' | 'clip' | 'text' | 'lettered' | 'thick'>[] = [];
	/** Where the current shape of the path starts, and how far it has got. */
	private first: Point = [0, 0];
	private last: Point = [0, 0];
	path: Path | undefined;

	/** `clip`: nothing shows outside this box. */
	constructor(
		public matrix: Matrix,
		public clip = EVERYWHERE
	) {}

	/** Text that paints nothing itself. */
	get hidden(): boolean {
		return this.text.mode === 3 || this.text.mode === 7;
	}

	/** The box of a piece of text up to the height of its small letters, on the page. The next piece starts at `end`. */
	write(from: number, to: number, end: number, down = false): Box {
		const { size, rise } = this.text;
		const box = down ? { left: -size / 2, right: size / 2, bottom: -to, top: -from } : { left: from, right: to, bottom: rise, top: rise + size / 2 };
		const place = multiply(this.at, this.matrix);
		this.at = multiply([1, 0, 0, 1, down ? 0 : end, down ? -end : 0], this.at);
		return around(cornersOf(box), place);
	}

	private extend(op: ContentOp, points: [number, number][]) {
		const box = around(points, this.matrix);
		const path = (this.path ??= { start: op.start, box: { ...box }, steps: 0, clips: false, parts: [], area: 0 });
		path.steps++;
		grow(path.box, box);
		const [a, b, c, d, e, f] = this.matrix;
		const at = points.map(([x, y]): Point => [a * x + c * y + e, b * x + d * y + f]);
		const to = op.name === 're' ? at[0]! : at.at(-1)!;
		if (op.name === 'm' || op.name === 're') {
			path.area += triangle(this.last, this.first);
			this.first = to;
		} else path.area += at.length === 1 ? triangle(this.last, to) : bow(this.last, op.name === 'v' ? this.last : at[0]!, op.name === 'y' ? to : at.at(-2)!, to);
		if (op.name === 're') path.area += (a * d - b * c) * Number(op.args[2]) * Number(op.args[3]);
		this.last = to;
		let part = path.parts.at(-1);
		if (!part || op.name === 'm' || op.name === 're') {
			part = { box: { ...box }, lines: op.name === 're' ? 4 : 0, curves: 0 };
			// Maps and technical drawings can have hundreds of thousands in one path.
			if (path.parts.length < 20_000) path.parts.push(part);
			return;
		}
		grow(part.box, box);
		if (op.name === 'l') part.lines++;
		else part.curves++;
	}

	/** An upright rectangle has the area of its box. Round and turned shapes have less, frames less or more. */
	private finish(path: Path) {
		const box = areaOf(path.box);
		const share = box ? Math.abs(path.area + triangle(this.last, this.first)) / box : 1;
		path.box.loose = Math.abs(share - 1) <= 0.01 ? 0 : path.parts.length === 1 && share > 0.75 ? 1 : 2;
		if (path.clips) this.clip = within(this.clip, path.box);
		this.first = this.last = [0, 0];
	}

	private move(line: Matrix) {
		this.line = this.at = line;
	}

	private down(x: number, y: number) {
		this.move(multiply([1, 0, 0, 1, x, y], this.line));
	}

	private set(more: Partial<TextSettings>) {
		this.text = { ...this.text, ...more };
	}

	apply(op: ContentOp) {
		const v = op.args.map((arg) => (typeof arg === 'number' ? arg : 0));
		const [a = 0, b = 0, c = 0, d = 0, e = 0, f = 0] = v;
		switch (op.name) {
			case 'q': this.saved.push({ matrix: this.matrix, clip: this.clip, text: this.text, lettered: this.lettered, thick: this.thick }); break;
			case 'Q': Object.assign(this, this.saved.pop()); break;
			case 'cm': this.matrix = multiply(matrixIn(op.args) ?? IDENTITY, this.matrix); break;
			case 'w': this.thick = a; break;
			case 'BT': this.move(IDENTITY); break;
			case 'Tm': this.move(matrixIn(op.args) ?? this.line); break;
			case 'Td': this.down(a, b); break;
			case 'TD': this.set({ leading: -b }); this.down(a, b); break;
			case 'TL': this.set({ leading: a }); break;
			case '"': this.set({ words: a, spacing: b }); this.down(0, -this.text.leading); break;
			case 'T*': case "'": this.down(0, -this.text.leading); break;
			case 'Tf': this.set({ size: b }); break;
			case 'Tc': this.set({ spacing: a }); break;
			case 'Tw': this.set({ words: a }); break;
			case 'Tz': this.set({ stretch: a / 100 }); break;
			case 'Ts': this.set({ rise: a }); break;
			case 'Tr': this.set({ mode: a }); break;
			case 'm': case 'l': this.extend(op, [[a, b]]); break;
			case 'c': this.extend(op, [[a, b], [c, d], [e, f]]); break;
			case 'v': case 'y': this.extend(op, [[a, b], [c, d]]); break;
			case 're': this.extend(op, [[a, b], [a + c, b], [a, b + d], [a + c, b + d]]); break;
			case 'W': case 'W*': if (this.path) this.path.clips = true; break;
			default: if (this.path && ENDS_PATH.has(op.name)) this.finish(this.path);
		}
		if (this.text.mode > 3 && SHOWS_TEXT.has(op.name)) this.lettered = true;
	}
}

export const SHOWS_TEXT = new Set(['Tj', 'TJ', "'", '"']);
export const FILLS = new Set(['f', 'F', 'f*', 'B', 'B*', 'b', 'b*']);
export const ENDS_PATH = new Set([...FILLS, 'S', 's', 'n']);
