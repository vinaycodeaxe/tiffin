/** Borders for the biodata designs, drawn for Tiffin from a few curves. Lengths are points from the top left. */
import type { BiodataDesign } from './biodata';
import { tint } from './document-text';
import { circle, polygon, type PathStep } from './page-art';
import type { PathMark } from './typeset';

type Point = [number, number];
type Turn = (x: number, y: number) => Point;

/** A muted gold that goes with every colour. It's only for ornaments, never for text. */
export const GOLD = '#b8914a';

const fill = (colour: string, ...paths: PathStep[][]): PathMark => ({ kind: 'path', path: paths.flat(), fill: colour });
const pen = (colour: string, width: number, ...paths: PathStep[][]): PathMark => ({ kind: 'path', path: paths.flat(), stroke: colour, width, round: true });

const box = (x: number, y: number, w: number, h: number) => polygon([[x, y], [x + w, y], [x + w, y + h], [x, y + h]]);

function mapped(path: PathStep[], turn: Turn): PathStep[] {
	return path.map(([step, ...at]) => {
		const out: number[] = [];
		for (let i = 0; i < at.length; i += 2) out.push(...turn(at[i]!, at[i + 1]!));
		return [step, ...out] as PathStep;
	});
}

/** From drawing at the origin to a place on the page: turned by `angle`, in radians. */
const from = (x: number, y: number, angle: number): Turn => {
	const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
	return (px, py) => [x + px * cos - py * sin, y + px * sin + py * cos];
};

/** A leaf that grows from a point. Its belly is nearer the stem. */
const leaf = (x: number, y: number, angle: number, length: number, width: number): PathStep[] =>
	mapped([
		['M', 0, 0],
		['C', length * 0.22, -width, length * 0.68, -width * 0.86, length, 0],
		['C', length * 0.68, width * 0.42, length * 0.3, width * 0.62, 0, 0],
		['Z']
	], from(x, y, angle));

const petals = (x: number, y: number, count: number, length: number, width: number, start = 0): PathStep[] =>
	Array.from({ length: count }, (_, i) => leaf(x, y, start + (i * 2 * Math.PI) / count, length, width)).flat();

/** A flower with a ring of petals, a smaller ring between them and a gold middle. */
const flower = (x: number, y: number, size: number, colour: string): PathMark[] => [
	fill(tint(colour, 0.42), petals(x, y, 8, size, size * 0.3, Math.PI / 8)),
	fill(colour, petals(x, y, 8, size * 0.74, size * 0.22)),
	fill(GOLD, circle(x, y, size * 0.17))
];

/** A point on a cubic curve, and the way it's heading there. */
function along([a, b, c, d]: [Point, Point, Point, Point], t: number): { x: number; y: number; angle: number } {
	const u = 1 - t;
	const mix = (i: 0 | 1) => u ** 3 * a[i] + 3 * u * u * t * b[i] + 3 * u * t * t * c[i] + t ** 3 * d[i];
	const way = (i: 0 | 1) => 3 * u * u * (b[i] - a[i]) + 6 * u * t * (c[i] - b[i]) + 3 * t * t * (d[i] - c[i]);
	return { x: mix(0), y: mix(1), angle: Math.atan2(way(1), way(0)) };
}

/** A branch along the top edge, from the corner to the right. The one down the side mirrors it. */
function branch(length: number, turn: Turn, colour: string): PathMark[] {
	const stem: [Point, Point, Point, Point] = [[0, 0], [length * 0.3, -length * 0.1], [length * 0.62, length * 0.13], [length, 0]];
	const dark: PathStep[] = [];
	const light: PathStep[] = [];
	const count = 9;
	for (let i = 1; i <= count; i++) {
		const t = 0.1 + (i / count) * 0.84;
		const { x, y, angle } = along(stem, t);
		const size = length * (0.17 - 0.085 * t);
		(i % 2 ? dark : light).push(...leaf(x, y, angle + (i % 2 ? -0.72 : 0.72), size, size * (i % 2 ? 0.34 : -0.34)));
	}
	const end = along(stem, 1);
	const [[, sx, sy], [, ...curve]] = [['M', ...stem[0]], ['C', ...stem[1], ...stem[2], ...stem[3]]] as [['M', number, number], ['C', number, number, number, number, number, number]];
	const drawn = (mark: PathMark): PathMark => ({ ...mark, path: mapped(mark.path, turn) });
	return [
		pen(colour, 0.9, [['M', sx, sy], ['C', ...curve]]),
		fill(colour, dark),
		fill(tint(colour, 0.5), light),
		fill(GOLD, circle(end.x + 3.4, end.y, 2), circle(end.x + 8.6, end.y - 0.4, 1.3), circle(end.x + 12.6, end.y - 0.6, 0.8))
	].map(drawn);
}

/** Leaves and a flower in each corner, with a thin double frame between them. */
function leaves(w: number, h: number, colour: string): PathMark[] {
	const inset = 25;
	const reach = Math.min(w, h) * 0.2;
	const corners: [number, number, number, number][] = [[inset, inset, 1, 1], [w - inset, inset, -1, 1], [inset, h - inset, 1, -1], [w - inset, h - inset, -1, -1]];
	const out: PathMark[] = [];
	for (const [at, colourOf, width] of [[inset, colour, 1.1], [inset + 4.5, GOLD, 0.5]] as const) {
		// Clear of the dots at the end of each branch.
		const start = inset + 13 + reach + 24;
		out.push(pen(colourOf, width,
			[['M', start, at], ['L', w - start, at]], [['M', start, h - at], ['L', w - start, h - at]],
			[['M', at, start], ['L', at, h - start]], [['M', w - at, start], ['L', w - at, h - start]]
		));
	}
	for (const [x, y, sx, sy] of corners) {
		// The same branch lies along both edges of a corner.
		out.push(...branch(reach, (px, py) => [x + sx * (px + 13), y + sy * (py + 2)], colour));
		out.push(...branch(reach, (px, py) => [x + sx * (py + 2), y + sy * (px + 13)], colour));
		const inner: PathMark[] = [
			fill(tint(colour, 0.5), leaf(0, 0, Math.PI / 4 - 0.5, 34, 8), leaf(0, 0, Math.PI / 4 + 0.5, 34, -8)),
			fill(colour, leaf(0, 0, Math.PI / 4, 40, 7))
		];
		out.push(...inner.map((mark) => ({ ...mark, path: mapped(mark.path, (px, py) => [x + sx * (px + 3), y + sy * (py + 3)]) })));
		out.push(...flower(x + sx * 4, y + sy * 4, 17, colour));
	}
	return out;
}

/** Half an arch, from its foot at 0 to its point at π/2. It's round at the side and nearly straight towards the point, like those of old city gates. */
const half = (left: number, middle: number, spring: number, top: number) => (t: number): Point => [
	left + (middle - left) * (1 - Math.cos(t)),
	spring - (spring - top) * (0.6 * Math.sin(t) + 0.4 * ((2 * t) / Math.PI) ** 2.2)
];

/** The scalloped arch of a window: from the left side up to a point in the middle, and down again. */
function scallops(left: number, right: number, spring: number, top: number, lobes: number, bulge: number): PathStep[] {
	const middle = (left + right) / 2;
	const curve = half(left, middle, spring, top);
	const STEPS = 400;
	const dots = Array.from({ length: STEPS + 1 }, (_, i) => curve((i / STEPS) * (Math.PI / 2)));
	const run = [0];
	for (let i = 1; i <= STEPS; i++) run.push(run[i - 1]! + Math.hypot(dots[i]![0] - dots[i - 1]![0], dots[i]![1] - dots[i - 1]![1]));
	/** Where each lobe ends, with all of them the same length. */
	const ends = Array.from({ length: lobes + 1 }, (_, i) => dots[run.findIndex((n) => n >= (run[STEPS]! * i) / lobes - 1e-9)]!);
	const lobe: Extract<PathStep, ['C', ...number[]]>[] = [];
	for (let i = 1; i <= lobes; i++) {
		const [[x0, y0], [x1, y1]] = [ends[i - 1]!, ends[i]!];
		const [dx, dy] = [x1 - x0, y1 - y0];
		const [nx, ny] = [dy * bulge, -dx * bulge];
		// The last two meet in a point.
		if (i === lobes) lobe.push(['C', x0 + dx * 0.12 + nx * 1.2, y0 + dy * 0.12 + ny * 1.2, x1 - dx * 0.2, y1 - 2, x1, y1 - 15]);
		else lobe.push(['C', x0 + dx * 0.06 + nx, y0 + dy * 0.06 + ny, x0 + dx * 0.94 + nx, y0 + dy * 0.94 + ny, x1, y1]);
	}
	const mirror = (x: number) => 2 * middle - x;
	const back = lobe.map(([, ax, ay, bx, by], i): PathStep => ['C', mirror(bx), by, mirror(ax), ay, mirror(ends[i]![0]), ends[i]![1]]).reverse();
	return [...lobe, ...back];
}

export const ARCH = { side: 40, spring: 206, top: 64 };
/** The ledges that the arch stands on, and how far its inner line is from the outer one. */
const [LEDGE, INNER] = [11, 5];
const archPoint = (by: number) => ARCH.top + by * 1.5;

/** How far from the side of the page text can start at this height, so that it's clear of the arch. */
export function archSide(width: number, y: number): number {
	const left = ARCH.side + INNER + LEDGE;
	if (y >= ARCH.spring) return left;
	const curve = half(left, width / 2, ARCH.spring, archPoint(INNER));
	let [low, high] = [0, Math.PI / 2];
	for (let i = 0; i < 16; i++) {
		const middle = (low + high) / 2;
		if (curve(middle)[1] > y) low = middle;
		else high = middle;
	}
	return curve(high)[0] + 8;
}

/** A window with a scalloped arch on the first page, and a plain panel on the others. */
function arch(w: number, h: number, colour: string, first: boolean): PathMark[] {
	const { side, spring } = ARCH;
	const edge = 22;
	const base = h - side;
	const out: PathMark[] = [];
	const panel = (by: number): PathStep[] => {
		const [l, r, b] = [side + by, w - side - by, base - by];
		if (!first) return box(l, side + by, r - l, b - side - by);
		return [['M', l, b], ['L', l, spring], ['L', l + LEDGE, spring], ...scallops(l + LEDGE, r - LEDGE, spring, archPoint(by), 7, 0.3), ['L', r, spring], ['L', r, b], ['Z']];
	};
	// The wall around the window, which shows in the corners over the arch.
	out.push(fill(tint(colour, 0.1), box(edge, edge, w - 2 * edge, h - 2 * edge)), fill('#ffffff', panel(0)));
	out.push(pen(colour, 1.3, box(edge, edge, w - 2 * edge, h - 2 * edge)), pen(GOLD, 0.5, box(edge + 4, edge + 4, w - 2 * edge - 8, h - 2 * edge - 8)));
	out.push(pen(colour, 1.5, panel(0)), pen(GOLD, 0.6, panel(INNER)));
	const spots: Point[] = first ? [[edge + 36, edge + 36], [w - edge - 36, edge + 36]] : [];
	for (const [x, y] of spots) {
		out.push(...flower(x, y, 19, colour));
		const way = x < w / 2 ? 1 : -1;
		const sprig = (px: number, py: number): Point => [x + way * px, y + py];
		const long: PathStep[] = mapped([['M', 20, -2], ['C', 42, -11, 66, -13, 96, -9]], sprig);
		const short: PathStep[] = mapped([['M', -2, 20], ['C', -10, 36, -14, 52, -14, 70]], sprig);
		out.push(pen(colour, 0.8, long, short));
		const bits = [[34, -7.4, -0.7, 14], [47, -10.4, 0.45, 13], [60, -11.8, -0.6, 13], [74, -11.6, 0.4, 12], [92, -9.5, 0, 12], [-7.6, 33, 2.4, 12], [-11, 44, 1.25, 11], [-13, 55, 2.3, 10], [-14, 68, 1.6, 10]] as const;
		bits.forEach(([px, py, angle, size], i) => out.push(fill(i % 2 ? tint(colour, 0.5) : colour, mapped(leaf(px, py, angle, size, size * 0.32), sprig))));
	}
	const foot: Point[] = [[edge + 9, h - edge - 9], [w - edge - 9, h - edge - 9], ...(first ? [] : ([[edge + 9, edge + 9], [w - edge - 9, edge + 9]] as Point[]))];
	for (const [x, y] of foot) out.push(fill(colour, petals(x, y, 4, 8, 2.8)), fill(GOLD, circle(x, y, 1.5)));
	return out;
}

const diamond = (x: number, y: number, rx: number, ry: number) => polygon([[x - rx, y], [x, y - ry], [x + rx, y], [x, y + ry]]);

/** One band of a woven edge: diamonds in a row between two rows of steps, as on the border of a sari. */
function band(w: number, y: number, tall: number, side: number, colour: string, down: boolean): PathMark[] {
	const width = w - 2 * side;
	const count = Math.round(width / 23);
	const step = width / count;
	const middle = y + tall / 2;
	const steps: PathStep[] = [];
	const big: PathStep[] = [];
	const small: PathStep[] = [];
	const eyes: PathStep[] = [];
	for (let i = 0; i < count; i++) {
		const x = side + step * (i + 0.5);
		big.push(...diamond(x, middle, step * 0.4, tall * 0.29));
		small.push(...diamond(x, middle, step * 0.22, tall * 0.16));
		eyes.push(...diamond(x, middle, step * 0.09, tall * 0.065));
		for (const at of [x - step / 2, ...(i === count - 1 ? [x + step / 2] : [])]) {
			const half = step * 0.3;
			const [l, r] = [Math.max(side, at - half), Math.min(w - side, at + half)];
			steps.push(...polygon([[l, y + 5], [r, y + 5], [at, y + tall * 0.36]]), ...polygon([[l, y + tall - 5], [r, y + tall - 5], [at, y + tall * 0.64]]));
		}
	}
	// A fringe of small points on the side of the text.
	const fringe: PathStep[] = [];
	const edge = down ? y + tall + 3 : y - 3;
	const teeth = count * 3;
	for (let i = 0; i < teeth; i++) {
		const x = side + (width / teeth) * (i + 0.5);
		fringe.push(...polygon([[x - 2.4, edge], [x + 2.4, edge], [x, edge + (down ? 5.5 : -5.5)]]));
	}
	return [
		fill(colour, box(side, y, width, 2.2), box(side, y + tall - 2.2, width, 2.2)),
		fill(tint(colour, 0.34), steps),
		fill(colour, big),
		fill('#ffffff', small),
		fill(GOLD, eyes, fringe)
	];
}

export const WEAVE = { side: 30, edge: 28, tall: 32 };

function weave(w: number, h: number, colour: string): PathMark[] {
	const { side, edge, tall } = WEAVE;
	const top = edge + tall;
	const bottom = h - edge - tall;
	return [
		...band(w, edge, tall, side, colour, true),
		...band(w, h - edge - tall, tall, side, colour, false),
		pen(colour, 1.2, [['M', side + 0.6, top], ['L', side + 0.6, bottom]], [['M', w - side - 0.6, top], ['L', w - side - 0.6, bottom]]),
		pen(GOLD, 0.5, [['M', side + 5, top + 12], ['L', side + 5, bottom - 12]], [['M', w - side - 5, top + 12], ['L', w - side - 5, bottom - 12]])
	];
}

/** What a design draws around the text of a page. The first page can have more. */
export function borderArt(design: BiodataDesign, w: number, h: number, colour: string, first = true): PathMark[] {
	if (design === 'leaves') return leaves(w, h, colour);
	if (design === 'arch') return arch(w, h, colour, first);
	if (design === 'weave') return weave(w, h, colour);
	return [];
}

/** Two small leaves with a dot between them, to put beside or under a heading. */
export function flourish(x: number, y: number, size: number, colour: string): PathMark[] {
	return [
		fill(colour, leaf(x + size * 0.32, y, -0.18, size, size * 0.24), leaf(x - size * 0.32, y, Math.PI + 0.18, size, -size * 0.24)),
		fill(GOLD, circle(x, y, size * 0.13))
	];
}
