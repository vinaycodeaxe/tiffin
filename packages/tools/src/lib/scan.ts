/**
 * Document scanning: find the page in a photo, flatten its perspective and clean it up.
 * Pure functions on RGBA/gray arrays (unit-tested); the tool and its assist supply the pixels.
 */

export type Point = [number, number];
/** Corners in order: top-left, top-right, bottom-right, bottom-left. */
export type Quad = [Point, Point, Point, Point];

/** The whole image, in normalised coordinates. */
export const FULL: Quad = [
	[0, 0],
	[1, 0],
	[1, 1],
	[0, 1]
];

export function toGray(rgba: ArrayLike<number>, w: number, h: number): Uint8Array {
	const g = new Uint8Array(w * h);
	for (let i = 0; i < w * h; i++) g[i] = ((rgba[i * 4] ?? 0) * 77 + (rgba[i * 4 + 1] ?? 0) * 150 + (rgba[i * 4 + 2] ?? 0) * 29) >> 8;
	return g;
}

/** Separable box blur with radius r. */
export function boxBlur(src: Uint8Array, w: number, h: number, r: number): Uint8Array {
	const tmp = new Uint8Array(w * h);
	const out = new Uint8Array(w * h);
	const n = r * 2 + 1;
	for (let y = 0; y < h; y++) {
		let sum = 0;
		for (let x = -r; x <= r; x++) sum += src[y * w + Math.min(w - 1, Math.max(0, x))]!;
		for (let x = 0; x < w; x++) {
			tmp[y * w + x] = Math.round(sum / n);
			sum += src[y * w + Math.min(w - 1, x + r + 1)]! - src[y * w + Math.max(0, x - r)]!;
		}
	}
	for (let x = 0; x < w; x++) {
		let sum = 0;
		for (let y = -r; y <= r; y++) sum += tmp[Math.min(h - 1, Math.max(0, y)) * w + x]!;
		for (let y = 0; y < h; y++) {
			out[y * w + x] = Math.round(sum / n);
			sum += tmp[Math.min(h - 1, y + r + 1) * w + x]! - tmp[Math.max(0, y - r) * w + x]!;
		}
	}
	return out;
}

/** Otsu's threshold: best split of a gray histogram into dark and bright. */
export function otsu(gray: Uint8Array): number {
	const hist = new Float64Array(256);
	for (const v of gray) hist[v]!++;
	let sum = 0;
	for (let i = 0; i < 256; i++) sum += i * hist[i]!;
	let sumB = 0;
	let wB = 0;
	let best = -1;
	let threshold = 127;
	for (let t = 0; t < 256; t++) {
		wB += hist[t]!;
		if (!wB) continue;
		const wF = gray.length - wB;
		if (!wF) break;
		sumB += t * hist[t]!;
		const between = wB * wF * (sumB / wB - (sum - sumB) / wF) ** 2;
		if (between > best) {
			best = between;
			threshold = t;
		}
	}
	return threshold;
}

const cross = (o: Point, a: Point, b: Point) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);

/** Shoelace area of a polygon. */
export function area(pts: Point[]): number {
	let s = 0;
	for (let i = 0; i < pts.length; i++) {
		const a = pts[i]!;
		const b = pts[(i + 1) % pts.length]!;
		s += a[0] * b[1] - b[0] * a[1];
	}
	return Math.abs(s) / 2;
}

export function isConvex(q: Quad): boolean {
	const signs = q.map((p, i) => Math.sign(cross(p, q[(i + 1) % 4]!, q[(i + 2) % 4]!)));
	return signs.every((s) => s !== 0 && s === signs[0]);
}

/** Corners sorted clockwise from the top-left (y grows downwards). */
export function orderQuad(pts: Point[]): Quad {
	const cx = pts.reduce((s, p) => s + p[0], 0) / pts.length;
	const cy = pts.reduce((s, p) => s + p[1], 0) / pts.length;
	const sorted = [...pts].sort((a, b) => Math.atan2(a[1] - cy, a[0] - cx) - Math.atan2(b[1] - cy, b[0] - cx));
	let start = 0;
	sorted.forEach((p, i) => {
		if (p[0] + p[1] < sorted[start]![0] + sorted[start]![1]) start = i;
	});
	return [0, 1, 2, 3].map((k) => sorted[(start + k) % 4]!) as Quad;
}

function hull(points: Point[]): Point[] {
	const pts = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
	if (pts.length < 3) return pts;
	const lower: Point[] = [];
	for (const p of pts) {
		while (lower.length >= 2 && cross(lower[lower.length - 2]!, lower[lower.length - 1]!, p) <= 0) lower.pop();
		lower.push(p);
	}
	const upper: Point[] = [];
	for (let i = pts.length - 1; i >= 0; i--) {
		const p = pts[i]!;
		while (upper.length >= 2 && cross(upper[upper.length - 2]!, upper[upper.length - 1]!, p) <= 0) upper.pop();
		upper.push(p);
	}
	return [...lower.slice(0, -1), ...upper.slice(0, -1)];
}

/** The four hull points enclosing the most area (diagonal extremes, then refined corner by corner). */
function bestQuad(h: Point[]): Point[] {
	const pick = (f: (p: Point) => number) => h.reduce((best, p) => (f(p) > f(best) ? p : best), h[0]!);
	const q: Point[] = [pick((p) => -(p[0] + p[1])), pick((p) => p[0] - p[1]), pick((p) => p[0] + p[1]), pick((p) => p[1] - p[0])];
	for (let round = 0; round < 3; round++) {
		for (let k = 0; k < 4; k++) {
			let best = q[k]!;
			let bestArea = area(q);
			for (const p of h) {
				const trial = [...q];
				trial[k] = p;
				const a = area(trial);
				if (a > bestArea) {
					bestArea = a;
					best = p;
				}
			}
			q[k] = best;
		}
	}
	return q;
}

/**
 * Find the document — the largest bright region that isn't the background — and return its
 * corners (normalised 0–1), or null when unsure (then the whole photo is used).
 */
export function findQuad(rgba: ArrayLike<number>, w: number, h: number): Quad | null {
	const gray = boxBlur(toGray(rgba, w, h), w, h, 2);
	const t = otsu(gray);
	const label = new Int32Array(w * h).fill(-1);
	const stack = new Int32Array(w * h);
	let bestId = -1;
	let bestCount = 0;
	let id = 0;
	for (let start = 0; start < w * h; start++) {
		if (gray[start]! <= t || label[start] !== -1) continue;
		let top = 0;
		let count = 0;
		stack[top++] = start;
		label[start] = id;
		while (top) {
			const p = stack[--top]!;
			count++;
			const x = p % w;
			const neighbours = [x > 0 ? p - 1 : -1, x < w - 1 ? p + 1 : -1, p - w, p + w];
			for (const n of neighbours) {
				if (n < 0 || n >= w * h || label[n] !== -1 || gray[n]! <= t) continue;
				label[n] = id;
				stack[top++] = n;
			}
		}
		if (count > bestCount) {
			bestCount = count;
			bestId = id;
		}
		id++;
	}
	if (bestId < 0 || bestCount < w * h * 0.12) return null;
	// A region that covers most of the border is the background, not a sheet of paper.
	let border = 0;
	let onBorder = 0;
	for (let x = 0; x < w; x++)
		for (const y of [0, h - 1]) {
			border++;
			if (label[y * w + x] === bestId) onBorder++;
		}
	for (let y = 1; y < h - 1; y++)
		for (const x of [0, w - 1]) {
			border++;
			if (label[y * w + x] === bestId) onBorder++;
		}
	if (onBorder > border * 0.5) return null;
	const edge: Point[] = [];
	for (let y = 0; y < h; y++) {
		let first = -1;
		let last = -1;
		for (let x = 0; x < w; x++) {
			if (label[y * w + x] !== bestId) continue;
			if (first < 0) first = x;
			last = x;
		}
		if (first >= 0) edge.push([first, y], [last, y]);
	}
	const quad = orderQuad(bestQuad(hull(edge)).map(([x, y]) => [x / Math.max(1, w - 1), y / Math.max(1, h - 1)] as Point));
	if (area(quad) < 0.12 || !isConvex(quad)) return null;
	return quad;
}

/** Solve A·x = b (Gaussian elimination with partial pivoting). */
function solve(A: number[][], b: number[]): number[] {
	const n = b.length;
	const m = A.map((row, i) => [...row, b[i]!]);
	for (let c = 0; c < n; c++) {
		let pivot = c;
		for (let r = c + 1; r < n; r++) if (Math.abs(m[r]![c]!) > Math.abs(m[pivot]![c]!)) pivot = r;
		[m[c], m[pivot]] = [m[pivot]!, m[c]!];
		const p = m[c]![c]!;
		if (Math.abs(p) < 1e-12) throw new Error('These corners don’t form a usable page.');
		for (let r = 0; r < n; r++) {
			if (r === c) continue;
			const f = m[r]![c]! / p;
			for (let k = c; k <= n; k++) m[r]![k]! -= f * m[c]![k]!;
		}
	}
	return m.map((row, i) => row[n]! / row[i]!);
}

/** 3×3 homography (row-major, h[8] = 1) mapping each `from` point onto the matching `to` point. */
export function homography(from: Point[], to: Point[]): number[] {
	const A: number[][] = [];
	const b: number[] = [];
	for (let i = 0; i < 4; i++) {
		const [u, v] = from[i]!;
		const [x, y] = to[i]!;
		A.push([u, v, 1, 0, 0, 0, -u * x, -v * x]);
		b.push(x);
		A.push([0, 0, 0, u, v, 1, -u * y, -v * y]);
		b.push(y);
	}
	return [...solve(A, b), 1];
}

export function project(H: number[], u: number, v: number): Point {
	const d = H[6]! * u + H[7]! * v + H[8]!;
	return [(H[0]! * u + H[1]! * v + H[2]!) / d, (H[3]! * u + H[4]! * v + H[5]!) / d];
}

const dist = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1]);

/** Output size of a flattened page: the longer of each pair of opposite edges. */
export function quadSize(q: Quad): { width: number; height: number } {
	return {
		width: Math.max(1, Math.round(Math.max(dist(q[0], q[1]), dist(q[3], q[2])))),
		height: Math.max(1, Math.round(Math.max(dist(q[0], q[3]), dist(q[1], q[2]))))
	};
}

/** Flatten the quadrilateral (source pixels) into an outW×outH image with bilinear sampling. */
export function warp(src: { data: ArrayLike<number>; width: number; height: number }, quad: Quad, outW: number, outH: number): Uint8ClampedArray<ArrayBuffer> {
	const H = homography(
		[
			[0, 0],
			[outW, 0],
			[outW, outH],
			[0, outH]
		],
		quad
	);
	const out = new Uint8ClampedArray(outW * outH * 4);
	const { data, width: sw, height: sh } = src;
	for (let y = 0; y < outH; y++) {
		for (let x = 0; x < outW; x++) {
			const [fx, fy] = project(H, x + 0.5, y + 0.5);
			const px = Math.min(sw - 1, Math.max(0, fx - 0.5));
			const py = Math.min(sh - 1, Math.max(0, fy - 0.5));
			const x0 = Math.floor(px);
			const y0 = Math.floor(py);
			const x1 = Math.min(sw - 1, x0 + 1);
			const y1 = Math.min(sh - 1, y0 + 1);
			const ax = px - x0;
			const ay = py - y0;
			const o = (y * outW + x) * 4;
			for (let c = 0; c < 3; c++) {
				const top = (data[(y0 * sw + x0) * 4 + c] ?? 0) * (1 - ax) + (data[(y0 * sw + x1) * 4 + c] ?? 0) * ax;
				const bottom = (data[(y1 * sw + x0) * 4 + c] ?? 0) * (1 - ax) + (data[(y1 * sw + x1) * 4 + c] ?? 0) * ax;
				out[o + c] = top * (1 - ay) + bottom * ay;
			}
			out[o + 3] = 255;
		}
	}
	return out;
}

export type Enhance = 'color' | 'gray' | 'bw' | 'none';

function percentile(hist: Float64Array, total: number, p: number): number {
	let seen = 0;
	for (let i = 0; i < 256; i++) {
		seen += hist[i]!;
		if (seen >= total * p) return i;
	}
	return 255;
}

/** Make paper white and ink dark: colour or grey, or crisp black & white (adaptive threshold). */
export function enhance(data: Uint8ClampedArray, w: number, h: number, mode: Enhance): void {
	if (mode === 'none') return;
	const n = w * h;
	const lum = (i: number) => (data[i * 4]! * 77 + data[i * 4 + 1]! * 150 + data[i * 4 + 2]! * 29) >> 8;
	if (mode === 'bw') {
		const gray = new Uint8Array(n);
		for (let i = 0; i < n; i++) gray[i] = lum(i);
		const integral = new Uint32Array((w + 1) * (h + 1));
		for (let y = 0; y < h; y++) {
			let row = 0;
			for (let x = 0; x < w; x++) {
				row += gray[y * w + x]!;
				integral[(y + 1) * (w + 1) + x + 1] = integral[y * (w + 1) + x + 1]! + row;
			}
		}
		const r = Math.max(8, Math.round(Math.max(w, h) / 32));
		for (let y = 0; y < h; y++) {
			const y0 = Math.max(0, y - r);
			const y1 = Math.min(h, y + r + 1);
			for (let x = 0; x < w; x++) {
				const x0 = Math.max(0, x - r);
				const x1 = Math.min(w, x + r + 1);
				const sum = integral[y1 * (w + 1) + x1]! - integral[y0 * (w + 1) + x1]! - integral[y1 * (w + 1) + x0]! + integral[y0 * (w + 1) + x0]!;
				const mean = sum / ((x1 - x0) * (y1 - y0));
				const v = gray[y * w + x]! < mean * 0.85 ? 0 : 255;
				data[(y * w + x) * 4] = v;
				data[(y * w + x) * 4 + 1] = v;
				data[(y * w + x) * 4 + 2] = v;
			}
		}
		return;
	}
	// Paper colour = bright end of each channel; ink = dark end of luminance.
	const hist = [new Float64Array(256), new Float64Array(256), new Float64Array(256)];
	const lhist = new Float64Array(256);
	const step = Math.max(1, Math.floor(n / 200_000));
	let samples = 0;
	for (let i = 0; i < n; i += step) {
		for (let c = 0; c < 3; c++) hist[c]![data[i * 4 + c]!]!++;
		lhist[lum(i)]!++;
		samples++;
	}
	const white = hist.map((hc) => Math.max(64, percentile(hc, samples, 0.9)));
	const black = Math.min(160, percentile(lhist, samples, 0.02) * 0.9);
	const map = (v: number, paper: number) => {
		const normal = Math.min(255, (v * 255) / paper);
		return Math.max(0, Math.min(255, ((normal - black) * 255) / (255 - black)));
	};
	for (let i = 0; i < n; i++) {
		const o = i * 4;
		if (mode === 'gray') {
			const v = map(lum(i), (white[0]! * 77 + white[1]! * 150 + white[2]! * 29) >> 8);
			data[o] = v;
			data[o + 1] = v;
			data[o + 2] = v;
		} else {
			for (let c = 0; c < 3; c++) data[o + c] = map(data[o + c]!, white[c]!);
		}
	}
}

/** Saved corner positions per photo (see cornerKey). */
export function parseCorners(json: string): Record<string, Quad> {
	try {
		const raw = JSON.parse(json || '{}') as Record<string, unknown>;
		const out: Record<string, Quad> = {};
		for (const [k, v] of Object.entries(raw)) {
			if (Array.isArray(v) && v.length === 4 && v.every((p) => Array.isArray(p) && p.length === 2 && p.every((n) => typeof n === 'number' && n >= -0.01 && n <= 1.01))) out[k] = v as Quad;
		}
		return out;
	} catch {
		return {};
	}
}

/** Short hash of a photo's name and size, so saved settings never contain file names. */
export function cornerKey(f: { name: string; blob: Blob }): string {
	let h = 0x811c9dc5;
	for (const ch of `${f.name}:${f.blob.size}`) {
		h ^= ch.codePointAt(0)!;
		h = Math.imul(h, 0x01000193) >>> 0;
	}
	return h.toString(36);
}
