/** Reading PDF page content: which resources it draws with, and where it puts its pictures and forms. */
import { PDFName } from '@cantoo/pdf-lib';

export type Kind = 'XObject' | 'Font' | 'Pattern' | 'Shading' | 'ColorSpace' | 'ExtGState' | 'Properties';
/** The names some content uses, for each kind of resource. For fonts, also the character codes it shows. */
export type Uses = Map<Kind, Map<PDFName, Set<number>>>;
/** [a, b, c, d, e, f], as in PDF. */
export type Matrix = [number, number, number, number, number, number];
/** Left, bottom, right, top. */
export type Box = [number, number, number, number];

/** Where something shows. A rough one has another shape than its box. */
export interface Window {
	box: Box;
	rough?: boolean;
}

export interface Scan {
	uses: Uses;
	/** What `Do` draws, in order. The clip is where anything showed at that point, if something was cut off. */
	drawn: { name: PDFName; matrix: Matrix; clip?: Window }[];
	/** Shows text in the font of whoever draws this. */
	borrowsFont: boolean;
}

/** Content that can't be followed for sure. */
export class Unclear extends Error {}

export const WHOLE: Matrix = [1, 0, 0, 1, 0, 0];

/** First `m`, then `n`. */
export const multiply = (m: Matrix, n: Matrix): Matrix => [
	m[0] * n[0] + m[1] * n[2],
	m[0] * n[1] + m[1] * n[3],
	m[2] * n[0] + m[3] * n[2],
	m[2] * n[1] + m[3] * n[3],
	m[4] * n[0] + m[5] * n[2] + n[4],
	m[4] * n[1] + m[5] * n[3] + n[5]
];

const around = (box: Box | undefined, [x, y]: [number, number]): Box => (box ? [Math.min(box[0], x), Math.min(box[1], y), Math.max(box[2], x), Math.max(box[3], y)] : [x, y, x, y]);

const at = ([a, b, c, d, e, f]: Matrix, x: number, y: number): [number, number] => [a * x + c * y + e, b * x + d * y + f];

export const transform = ([x0, y0, x1, y1]: Box, m: Matrix): Box => [at(m, x1, y0), at(m, x0, y1), at(m, x1, y1)].reduce<Box>(around, around(undefined, at(m, x0, y0)));

export const overlap = (a: Box, b: Box): Box => [Math.max(a[0], b[0]), Math.max(a[1], b[1]), Math.min(a[2], b[2]), Math.min(a[3], b[3])];

/** Whether a box stays one: turned by a quarter, at most. */
export const straight = ([a, b, c, d]: Matrix) => {
	const least = 1e-4 * Math.max(...[a, b, c, d].map(Math.abs));
	return Math.max(Math.abs(b), Math.abs(c)) <= least || Math.max(Math.abs(a), Math.abs(d)) <= least;
};

export function cutOff(window: Window, clip: Window | undefined, matrix: Matrix = WHOLE): Window {
	if (!clip) return window;
	return { box: overlap(window.box, transform(clip.box, matrix)), rough: window.rough || clip.rough || !straight(matrix) };
}

/** Back from `m`, unless it leaves nothing. */
export function inverse([a, b, c, d, e, f]: Matrix): Matrix | undefined {
	const size = a * d - b * c;
	if (!size || !Number.isFinite(size)) return undefined;
	return [d / size, -b / size, -c / size, a / size, (c * f - d * e) / size, (b * e - a * f) / size];
}

export function use(uses: Uses, kind: Kind, name: PDFName, codes?: Iterable<number>): void {
	const names = uses.get(kind) ?? new Map<PDFName, Set<number>>();
	uses.set(kind, names);
	const all = names.get(name) ?? new Set<number>();
	names.set(name, all);
	for (const code of codes ?? []) all.add(code);
}

// ── Tokens ─────────────────────────────────────────────────────────────────

type Arg = number | PDFName | string | Arg[];

const SPACE = '\\0\\t\\n\\f\\r ';
const TOKEN = new RegExp(`[${SPACE}]+|%[^\\r\\n]*|(/[^${SPACE}/%()<>[\\]{}]*)|(<<|>>|[[\\]{}])|<([\\da-fA-F${SPACE}]*)>|(\\()|([^${SPACE}/%()<>[\\]{}]+)`, 'y');
/** A number, perhaps with an operator right after it. */
const NUMBER = /^([+-]*(?:\d+\.?\d*|\.\d*))(?:-[\d.]*)?(.*)$/s;
const ESCAPES: Record<string, string> = { n: '\n', r: '\r', t: '\t', b: '\b', f: '\f' };

/** Names can be written with codes. */
const nameOf = (text: string) => PDFName.of(text.replace(/#([\da-f]{2})/gi, (_, hex: string) => String.fromCharCode(parseInt(hex, 16))));

function fromHex(text: string): string {
	const digits = text.replace(/[^\da-f]/gi, '');
	return (digits.length % 2 ? `${digits}0` : digits).replace(/../g, (pair) => String.fromCharCode(parseInt(pair, 16)));
}

/** The string that starts at `from`, after its parenthesis, and where it ends. */
function literal(content: string, from: number): [string, number] {
	const parts = /[^()\\]+|\\(?:([0-7]{1,3})|(\r\n|[\s\S]))|([()])/y;
	let text = '';
	let depth = 1;
	for (parts.lastIndex = from; ; ) {
		const part = parts.exec(content);
		if (!part) throw new Unclear();
		const [all, octal, escaped, bracket] = part;
		if (bracket === ')' && !--depth) return [text, parts.lastIndex];
		if (bracket === '(') depth++;
		if (octal) text += String.fromCharCode(parseInt(octal, 8) & 255);
		else if (escaped) text += /[\r\n]/.test(escaped) ? '' : (ESCAPES[escaped] ?? escaped);
		else text += all;
	}
}

/** Where an inline picture's data ends: at an EI that text comes after, not more data. */
function pastPicture(content: string, from: number): number {
	const end = new RegExp(`EI(?=[${SPACE}]|$)`, 'g');
	end.lastIndex = from;
	for (let found = end.exec(content); found; found = end.exec(content)) if (/^[\0\t\n\f\r -~]*$/.test(content.slice(end.lastIndex, end.lastIndex + 10))) return end.lastIndex;
	throw new Unclear();
}

// ── Content ────────────────────────────────────────────────────────────────

interface State {
	matrix: Matrix;
	clip?: Window;
	font?: PDFName;
}

/** Whether some content puts anything on the page. */
export const paints = (content: string) => /(?:^|[^\w/.*'"-])(?:Do|Tj|TJ|['"]|[fBb]\*?|[FSs]|sh|EI)(?![\w.*])/.test(content);

/** `content` has one character per byte. */
export function scan(content: string): Scan {
	const uses: Uses = new Map();
	const drawn: Scan['drawn'] = [];
	let borrowsFont = false;
	const saved: State[] = [];
	let state: State = { matrix: WHOLE };
	let args: Arg[] = [];
	const outer: Arg[][] = [];
	/** The path so far: what it takes up, and its first points if it has no curves. Also whether it's to cut off what comes next. */
	let path: Box | undefined;
	let corners: [number, number][] | undefined = [];
	let cuts = false;

	const named = (kind: Kind, arg: Arg | undefined) => {
		if (arg instanceof PDFName) use(uses, kind, arg);
	};
	const numbers = (count: number) => {
		const last = args.slice(-count);
		if (last.length < count || last.some((arg) => typeof arg !== 'number')) throw new Unclear();
		return last as number[];
	};
	const show = (arg: Arg | undefined) => {
		if (typeof arg === 'string' && arg) {
			if (state.font) use(uses, 'Font', state.font, [...arg].map((c) => c.charCodeAt(0)));
			else borrowsFont = true;
		}
		if (Array.isArray(arg)) for (const part of arg) show(part);
	};
	const point = (x: number, y: number) => {
		const place = at(state.matrix, x, y);
		path = around(path, place);
		if (corners && corners.length < 9) corners.push(place);
	};
	const isBox = ([x0, y0, x1, y1]: Box) => {
		const near = (value: number, ...sides: number[]) => sides.some((side) => Math.abs(side - value) < 0.01);
		return !!corners && corners.length < 6 && corners.every(([x, y]) => near(x, x0, x1) && near(y, y0, y1));
	};

	function run(operator: string, position: number): number {
		const last = args.at(-1);
		switch (operator) {
			case 'q':
				saved.push(state);
				state = { ...state };
				break;
			case 'Q':
				state = saved.pop() ?? state;
				break;
			case 'cm':
				state.matrix = multiply(numbers(6) as Matrix, state.matrix);
				break;
			case 'Do':
				named('XObject', last);
				if (last instanceof PDFName) drawn.push({ name: last, matrix: state.matrix, ...(state.clip ? { clip: state.clip } : {}) });
				break;
			case 'Tf':
				named('Font', args.at(-2));
				state.font = args.at(-2) instanceof PDFName ? (args.at(-2) as PDFName) : undefined;
				break;
			case 'Tj':
			case "'":
			case '"':
			case 'TJ':
				show(last);
				break;
			case 'gs':
				named('ExtGState', last);
				break;
			case 'cs':
			case 'CS':
				named('ColorSpace', last);
				break;
			case 'scn':
			case 'SCN':
				named('Pattern', last);
				break;
			case 'sh':
				named('Shading', last);
				break;
			case 'BDC':
			case 'DP':
				named('Properties', last);
				break;
			case 're': {
				const [x, y, w, h] = numbers(4) as Box;
				for (const [px, py] of [[x, y], [x + w, y], [x, y + h], [x + w, y + h]] as const) point(px, py);
				break;
			}
			case 'm':
			case 'l':
			case 'v':
			case 'y':
			case 'c': {
				const all = numbers(operator === 'c' ? 6 : operator === 'v' || operator === 'y' ? 4 : 2);
				for (let i = 0; i < all.length; i += 2) point(all[i]!, all[i + 1]!);
				if (operator !== 'm' && operator !== 'l') corners = undefined;
				break;
			}
			case 'W':
			case 'W*':
				cuts = true;
				break;
			case 'n':
			case 'S':
			case 's':
			case 'f':
			case 'F':
			case 'f*':
			case 'B':
			case 'B*':
			case 'b':
			case 'b*':
				if (cuts) {
					const box: Box = path ?? [0, 0, 0, 0];
					const clip: Window = { box, rough: !isBox(box) };
					state.clip = state.clip ? cutOff(state.clip, clip) : clip;
				}
				cuts = false;
				path = undefined;
				corners = [];
				break;
			case 'ID':
				for (let i = 0; i + 1 < args.length; i += 2) if (args[i] === PDFName.of('CS') || args[i] === PDFName.of('ColorSpace')) named('ColorSpace', args[i + 1]);
				position = pastPicture(content, position);
				break;
		}
		args = [];
		return position;
	}

	for (let position = 0; position < content.length; ) {
		TOKEN.lastIndex = position;
		const token = TOKEN.exec(content);
		if (!token) throw new Unclear();
		position = TOKEN.lastIndex;
		const [, name, mark, hex, open, word] = token;
		if (name !== undefined) args.push(nameOf(name.slice(1)));
		else if (hex !== undefined) args.push(fromHex(hex));
		else if (open) {
			const [text, end] = literal(content, position);
			args.push(text);
			position = end;
		} else if (mark === '[' || mark === '<<') {
			outer.push(args);
			args = [];
		} else if (mark === ']' || mark === '>>') {
			const inner = args;
			const before = outer.pop();
			if (!before) throw new Unclear();
			args = before;
			args.push(inner);
		} else if (word !== undefined) {
			const number = NUMBER.exec(word);
			if (number) args.push(parseFloat(number[1]!.replace(/^[+-]+(?=[+-])/, '')) || 0);
			const operator = number ? number[2]! : word;
			// Inside brackets there are only values, such as true and null.
			if (operator && !outer.length && !/^(true|false|null)$/.test(operator)) position = run(operator, position);
			else if (operator) args.push(0);
		}
	}
	if (outer.length) throw new Unclear();
	return { uses, drawn, borrowsFont };
}
