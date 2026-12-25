/** Follows what a page's content draws, and where. */
import type { ContentOp } from './pdf-content';

export type Matrix = [number, number, number, number, number, number];
export const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];

export const multiply = (m: Matrix, by: Matrix): Matrix => [
	m[0] * by[0] + m[1] * by[2], m[0] * by[1] + m[1] * by[3], m[2] * by[0] + m[3] * by[2], m[2] * by[1] + m[3] * by[3],
	m[4] * by[0] + m[5] * by[2] + by[4], m[4] * by[1] + m[5] * by[3] + by[5]
];

export const matrixIn = (values: (number | string | null)[] | number[] | undefined): Matrix | undefined =>
	values?.length === 6 && values.every((v) => typeof v === 'number') ? ([...values] as Matrix) : undefined;

export interface Box {
	left: number;
	bottom: number;
	right: number;
	top: number;
}

export const widthOf = (box: Box) => box.right - box.left;
export const heightOf = (box: Box) => box.top - box.bottom;
export const areaOf = (box: Box) => Math.max(0, widthOf(box)) * Math.max(0, heightOf(box));
export const holds = (box: Box, x: number, y: number) => x >= box.left && x <= box.right && y >= box.bottom && y <= box.top;
/** Whether `box` hides all of `other`, give or take half a point. */
export const covers = (box: Box, other: Box) => box.left <= other.left + 0.5 && box.right >= other.right - 0.5 && box.bottom <= other.bottom + 0.5 && box.top >= other.top - 0.5;
export const EVERYWHERE: Box = { left: -Infinity, bottom: -Infinity, right: Infinity, top: Infinity };
/** The part of a box that is inside another one. Nothing of it can be left. */
export const within = (box: Box, by: Box): Box => ({ left: Math.max(box.left, by.left), bottom: Math.max(box.bottom, by.bottom), right: Math.min(box.right, by.right), top: Math.min(box.top, by.top) });
export const meets = (box: Box, other: Box) => box.left < other.right && box.right > other.left && box.bottom < other.top && box.top > other.bottom;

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

export const UNIT: [number, number][] = [[0, 0], [1, 0], [0, 1], [1, 1]];

/** One closed or open shape of a path. */
export interface Part {
	box: Box;
	lines: number;
	curves: number;
}

/** Where drawing happens: the coordinate system, the text line and the path being built. */
export class Pen {
	hidden = false;
	private leading = 0;
	private line: Matrix = IDENTITY;
	private readonly saved: { matrix: Matrix; clip: Box; hidden: boolean; leading: number }[] = [];
	path: { start: number; box: Box; steps: number; clips: boolean; parts: Part[] } | undefined;

	/** `clip`: nothing shows outside this box. */
	constructor(
		public matrix: Matrix,
		public clip = EVERYWHERE
	) {}

	/** Where the current line of text starts, on the page. */
	get text(): [number, number] {
		const at = multiply(this.line, this.matrix);
		return [at[4], at[5]];
	}

	private extend(op: ContentOp, points: [number, number][]) {
		const box = around(points, this.matrix);
		const path = (this.path ??= { start: op.start, box: { ...box }, steps: 0, clips: false, parts: [] });
		path.steps++;
		grow(path.box, box);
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

	private down(x: number, y: number) {
		this.line = multiply([1, 0, 0, 1, x, y], this.line);
	}

	apply(op: ContentOp) {
		const v = op.args.map((arg) => (typeof arg === 'number' ? arg : 0));
		const [a = 0, b = 0, c = 0, d = 0, e = 0, f = 0] = v;
		switch (op.name) {
			case 'q': this.saved.push({ matrix: this.matrix, clip: this.clip, hidden: this.hidden, leading: this.leading }); break;
			case 'Q': Object.assign(this, this.saved.pop()); break;
			case 'cm': this.matrix = multiply(matrixIn(op.args) ?? IDENTITY, this.matrix); break;
			case 'BT': this.line = IDENTITY; break;
			case 'Tm': this.line = matrixIn(op.args) ?? this.line; break;
			case 'Td': this.down(a, b); break;
			case 'TD': this.leading = -b; this.down(a, b); break;
			case 'TL': this.leading = a; break;
			case 'T*': case "'": case '"': this.down(0, -this.leading); break;
			case 'Tr': this.hidden = a === 3 || a === 7; break;
			case 'm': case 'l': this.extend(op, [[a, b]]); break;
			case 'c': this.extend(op, [[a, b], [c, d], [e, f]]); break;
			case 'v': case 'y': this.extend(op, [[a, b], [c, d]]); break;
			case 're': this.extend(op, [[a, b], [a + c, b], [a, b + d], [a + c, b + d]]); break;
			case 'W': case 'W*': if (this.path) this.path.clips = true; break;
			default: if (this.path?.clips && ENDS_PATH.has(op.name)) this.clip = within(this.clip, this.path.box);
		}
	}
}

export const SHOWS_TEXT = new Set(['Tj', 'TJ', "'", '"']);
export const FILLS = new Set(['f', 'F', 'f*', 'B', 'B*', 'b', 'b*']);
export const ENDS_PATH = new Set([...FILLS, 'S', 's', 'n']);
