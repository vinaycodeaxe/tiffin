/**
 * Pixels made ready for VTracer (image/to-svg.run.ts), and its SVG made ready to use. VTracer groups
 * neighbouring pixels by colour, so the blended pixels along every edge become slivers of their own. For
 * artwork, this works out which two flat colours each of those pixels mixes, then draws the boundary where the
 * mixture is even: exact colours, no halos, and small pictures enlarge along their real edges.
 */
import type { DeviceInfo } from '@tiffin/core';
import { extractPalette } from './palette';
import { luminance, paperLevel } from './signature';

export type TraceStyle = 'logo' | 'lines' | 'photo';

export interface Pixels {
	/** RGBA. */
	data: Uint8ClampedArray;
	width: number;
	height: number;
}

type Rgb = [number, number, number];

/** Most colours an automatic palette keeps. */
export const AUTO_COLOURS = 12;

const DESKTOP: Record<TraceStyle, number> = { logo: 4_000_000, lines: 6_000_000, photo: 1_000_000 };

/** Pixels to trace at most. Photos take many times longer than flat artwork, and gain nothing from more. */
export const tracePixels = (style: TraceStyle, device: DeviceInfo) =>
	device.platform === 'desktop' ? DESKTOP[style] : DESKTOP[style] / 2;

/** Whole-number enlargement for small artwork, so its curves have enough steps to follow. */
export function enlargement(width: number, height: number, limit: number): number {
	const size = width * height;
	return Math.max(1, Math.min(6, Math.round(Math.sqrt(1_600_000 / size)), Math.floor(Math.sqrt(limit / size))));
}

const near = (d: Uint8ClampedArray, i: number, j: number, by: number) =>
	Math.abs(d[i]! - d[j]!) <= by &&
	Math.abs(d[i + 1]! - d[j + 1]!) <= by &&
	Math.abs(d[i + 2]! - d[j + 2]!) <= by &&
	Math.abs(d[i + 3]! - d[j + 3]!) <= by;

/**
 * Photos have shading and texture nearly everywhere, flat artwork almost nowhere. Takes a grid of the picture's
 * own pixels (samplePixels in image.ts, 160 on the longest side): there, artwork needs at most about 16 colours
 * to cover most of it, gradients included, and photos start above 20.
 */
export function looksLikePhoto({ data, width, height }: Pixels): boolean {
	let pairs = 0;
	let flat = 0;
	let opaque = 0;
	const bins = new Map<number, number>();
	for (let y = 0; y < height; y++) {
		for (let x = 0; x < width; x++) {
			const i = (y * width + x) * 4;
			if (data[i + 3]! < 128) continue;
			opaque++;
			const bin = ((data[i]! >> 4) << 8) | ((data[i + 1]! >> 4) << 4) | (data[i + 2]! >> 4);
			bins.set(bin, (bins.get(bin) ?? 0) + 1);
			if (x + 1 < width && data[i + 7]! >= 128) {
				pairs++;
				if (near(data, i, i + 4, 3)) flat++;
			}
		}
	}
	if (!pairs) return false;
	// How many colours it takes to cover most of the picture.
	let covered = 0;
	let colours = 0;
	for (const n of [...bins.values()].sort((a, b) => b - a)) {
		if (covered >= opaque * 0.9) break;
		covered += n;
		colours++;
	}
	return colours >= 40 || (colours >= 20 && flat / pairs < 0.6);
}

/** The artwork's flat colours, most common first. Blended edge pixels don't count: they aren't colours of it. */
export function flatPalette({ data, width, height }: Pixels, count: number): Rgb[] {
	const flat = new Uint8ClampedArray(data.length);
	let n = 0;
	let opaque = 0;
	for (let y = 0; y < height; y++) {
		for (let x = 0; x < width; x++) {
			const i = (y * width + x) * 4;
			if (data[i + 3]! < 128) continue;
			opaque++;
			const right = x + 1 < width ? i + 4 : i - 4;
			const below = y + 1 < height ? i + width * 4 : i - width * 4;
			if ((width > 1 && !near(data, i, right, 10)) || (height > 1 && !near(data, i, below, 10))) continue;
			flat.set(data.subarray(i, i + 4), n);
			n += 4;
		}
	}
	// Tiny or noisy pictures may have no flat areas to learn from.
	const source = n / 4 >= opaque * 0.05 ? flat.subarray(0, n) : data;
	const kept: Rgb[] = [];
	for (const { rgb } of extractPalette(source, count, 0.0004)) if (kept.every((q) => gap(q, rgb) > 22)) kept.push(rgb);
	return kept;
}

/**
 * What each pixel is made of. Labels count from 1 in palette order. A pixel is `b` by the share `t` and `a` by
 * the rest, and covers `alpha` of its square (all in 0–255).
 */
export interface Mixture {
	width: number;
	height: number;
	a: Uint8Array;
	b: Uint8Array;
	t: Uint8Array;
	alpha: Uint8Array;
}

/** Distance (RGB) within which a pixel simply is a palette colour, JPEG noise included. */
const SAME = 26;
/** Squared distances: the cost of using a colour that no flat area nearby has, and of using two colours. */
const FAR = 3000;
const PAIR = 16;
/** A pixel further than this from every mixture is made of a colour the palette lacks. */
const UNEXPLAINED = 56;

/**
 * Explain a picture as flat colours and mixtures of them. Strokes thinner than two pixels have no flat area to
 * show their colour, so it's learnt from the pixels nothing else explains, up to `count` colours in all.
 */
export function flatten(image: Pixels, count: number): { palette: Rgb[]; mixture: Mixture } {
	const palette = flatPalette(image, count);
	for (;;) {
		const { mixture, unexplained } = unmix(image, palette);
		if (palette.length >= count || unexplained.length < Math.max(12, image.width * image.height * 0.0002)) return { palette, mixture };
		const colour = strokeColour(image.data, unexplained, palette);
		if (!colour) return { palette, mixture };
		palette.push(colour);
	}
}

/** Blending only ever moves a stroke's colour towards its surroundings, so its strongest pixels come closest. */
function strokeColour(data: Uint8ClampedArray, pixels: number[], palette: Rgb[]): Rgb | null {
	const sample = new Uint8ClampedArray(pixels.length * 4);
	pixels.forEach((p, n) => sample.set(data.subarray(p * 4, p * 4 + 4), n * 4));
	const at = (p: number): Rgb => [data[p * 4]!, data[p * 4 + 1]!, data[p * 4 + 2]!];
	for (const { rgb } of extractPalette(sample, 6)) {
		const strongest = pixels
			.map(at)
			.filter((c) => gap(c, rgb) < 90)
			.map((c) => ({ c, far: Math.min(...palette.map((q) => gap(c, q))) }))
			.sort((x, y) => y.far - x.far)
			.slice(0, Math.max(1, Math.ceil(pixels.length * 0.1)));
		if (!strongest.length) continue;
		const colour = [0, 1, 2].map((i) => Math.round(strongest.reduce((n, { c }) => n + c[i]!, 0) / strongest.length)) as Rgb;
		// JPEG smears two or three colours together at an edge. Those smears are no colour of their own.
		if (fromMixtures(colour, palette) > 40) return colour;
	}
	return null;
}

const gap = (a: Rgb, b: Rgb) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/** How far a colour is from anything that mixing up to three palette colours gives. */
function fromMixtures(p: Rgb, palette: Rgb[]): number {
	const minus = (a: Rgb, b: Rgb): Rgb => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
	const dot = (a: Rgb, b: Rgb) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
	const mix = (a: Rgb, u: Rgb, s: number, v: Rgb = u, t = 0): Rgb => [a[0] + u[0] * s + v[0] * t, a[1] + u[1] * s + v[1] * t, a[2] + u[2] * s + v[2] * t];
	let best = Math.min(...palette.map((q) => gap(p, q)));
	palette.forEach((a, i) => {
		const w = minus(p, a);
		palette.slice(i + 1).forEach((b, j) => {
			const u = minus(b, a);
			const uu = dot(u, u);
			if (!uu) return;
			best = Math.min(best, gap(p, mix(a, u, Math.min(1, Math.max(0, dot(w, u) / uu)))));
			for (const c of palette.slice(i + j + 2)) {
				const v = minus(c, a);
				const uv = dot(u, v);
				const vv = dot(v, v);
				const area = uu * vv - uv * uv;
				if (area < 1) continue;
				const s = (dot(w, u) * vv - dot(w, v) * uv) / area;
				const t = (dot(w, v) * uu - dot(w, u) * uv) / area;
				if (s >= 0 && t >= 0 && s + t <= 1) best = Math.min(best, gap(p, mix(a, u, s, v, t)));
			}
		});
	});
	return best;
}

function unmix({ data, width, height }: Pixels, palette: Rgb[]): { mixture: Mixture; unexplained: number[] } {
	const size = width * height;
	const unexplained: number[] = [];
	const a = new Uint8Array(size);
	const b = new Uint8Array(size);
	const t = new Uint8Array(size);
	const alpha = new Uint8Array(size);
	const core = new Uint8Array(size);
	const count = palette.length;
	let mixed = 0;
	for (let y = 0; y < height; y++) {
		for (let x = 0; x < width; x++) {
			const p = y * width + x;
			const i = p * 4;
			alpha[p] = data[i + 3]!;
			if (!alpha[p]) continue;
			let best = 0;
			let distance = Infinity;
			for (let c = 0; c < count; c++) {
				const q = palette[c]!;
				const d = (data[i]! - q[0]) ** 2 + (data[i + 1]! - q[1]) ** 2 + (data[i + 2]! - q[2]) ** 2;
				if (d < distance) {
					distance = d;
					best = c + 1;
				}
			}
			a[p] = b[p] = best;
			// An edge pixel can happen to match a third colour, but differs from both sides of the edge.
			const across = (x > 0 && near(data, i, i - 4, 24)) || (x + 1 < width && near(data, i, i + 4, 24));
			const down = (y > 0 && near(data, i, i - width * 4, 24)) || (y + 1 < height && near(data, i, i + width * 4, 24));
			if (distance <= SAME * SAME && across && down) core[p] = best;
			else mixed++;
		}
	}
	const mixture: Mixture = { width, height, a, b, t, alpha };
	// A photo has no flat colours for its pixels to be mixtures of.
	if (!mixed || mixed > size * 0.4) return { mixture, unexplained };
	for (let y = 0; y < height; y++) {
		for (let x = 0; x < width; x++) {
			const p = y * width + x;
			if (core[p] || !alpha[p]) continue;
			let around = 0;
			for (let v = Math.max(0, y - 2); v <= Math.min(height - 1, y + 2); v++)
				for (let u = Math.max(0, x - 2); u <= Math.min(width - 1, x + 2); u++) {
					const label = core[v * width + u]!;
					if (label) around |= 1 << (label - 1);
				}
			if (!around) continue;
			const i = p * 4;
			const r = data[i]!;
			const g = data[i + 1]!;
			const l = data[i + 2]!;
			let cost = Infinity;
			for (let c = 0; c < count; c++) {
				const q = palette[c]!;
				const d = (r - q[0]) ** 2 + (g - q[1]) ** 2 + (l - q[2]) ** 2 + (around & (1 << c) ? 0 : FAR);
				if (d < cost) {
					cost = d;
					a[p] = b[p] = c + 1;
				}
			}
			for (let s = 0; s < count; s++) {
				if (!(around & (1 << s))) continue;
				const from = palette[s]!;
				for (let c = 0; c < count; c++) {
					if (c === s) continue;
					const to = palette[c]!;
					const dr = to[0] - from[0];
					const dg = to[1] - from[1];
					const db = to[2] - from[2];
					const k = ((r - from[0]) * dr + (g - from[1]) * dg + (l - from[2]) * db) / (dr * dr + dg * dg + db * db);
					if (!(k > 0 && k < 1)) continue;
					const d =
						(r - from[0] - k * dr) ** 2 + (g - from[1] - k * dg) ** 2 + (l - from[2] - k * db) ** 2 +
						PAIR + (around & (1 << c) ? 0 : FAR);
					if (d < cost) {
						cost = d;
						a[p] = s + 1;
						b[p] = c + 1;
						t[p] = Math.round(k * 255);
					}
				}
			}
			if (a[p] === b[p]) t[p] = 0;
			if (cost > UNEXPLAINED ** 2 && alpha[p]! > 200) unexplained.push(p);
		}
	}
	return { mixture, unexplained };
}

interface Taps {
	from: number;
	/** Smooth (cubic B-spline) and sharp (Catmull–Rom) weights of four neighbouring pixels. */
	smooth: number[];
	sharp: number[];
}

/** Weights for each of the `k` positions inside a pixel. */
function weights(k: number): Taps[] {
	return Array.from({ length: k }, (_, phase) => {
		const at = (phase + 0.5) / k - 0.5;
		const from = Math.floor(at);
		const f = at - from;
		return {
			from: from - 1,
			smooth: [(1 - f) ** 3 / 6, (3 * f ** 3 - 6 * f * f + 4) / 6, (-3 * f ** 3 + 3 * f * f + 3 * f + 1) / 6, f ** 3 / 6],
			sharp: [(-f + 2 * f * f - f ** 3) / 2, (2 - 5 * f * f + 3 * f ** 3) / 2, (f + 4 * f * f - 3 * f ** 3) / 2, (-f * f + f ** 3) / 2]
		};
	});
}

/**
 * One label per pixel (0 = nothing there) at `k` times the size, by what each is mostly made of. The smooth
 * weights give even curves but wear away hairlines, which the sharp ones still see clearly.
 */
export function labelMap(m: Mixture, k: number): Uint8Array {
	const { width, height, a, b, t, alpha } = m;
	const W = width * k;
	const out = new Uint8Array(W * height * k);
	const single = (p: number) => (alpha[p]! < 128 ? 0 : t[p]! < 128 ? a[p]! : b[p]!);
	if (k === 1) {
		for (let p = 0; p < out.length; p++) out[p] = single(p);
		return out;
	}
	// Only pixels near a boundary need more than their own label.
	const edge = new Uint8Array(width * height);
	const mark = (x: number, y: number) => {
		for (let v = Math.max(0, y - 2); v <= Math.min(height - 1, y + 2); v++)
			edge.fill(1, v * width + Math.max(0, x - 2), v * width + Math.min(width - 1, x + 2) + 1);
	};
	for (let y = 0; y < height; y++)
		for (let x = 0; x < width; x++) {
			const p = y * width + x;
			const own = single(p);
			if (
				a[p] !== b[p] ||
				(alpha[p]! > 0 && alpha[p]! < 255) ||
				(x + 1 < width && single(p + 1) !== own) ||
				(y + 1 < height && single(p + width) !== own)
			)
				mark(x, y);
		}
	const taps = weights(k);
	const smooth = new Float64Array(256);
	const sharp = new Float64Array(256);
	for (let y = 0; y < height; y++)
		for (let x = 0; x < width; x++) {
			const p = y * width + x;
			if (!edge[p]) {
				const label = single(p);
				if (label) for (let v = 0; v < k; v++) out.fill(label, (y * k + v) * W + x * k, (y * k + v) * W + (x + 1) * k);
				continue;
			}
			for (let v = 0; v < k; v++)
				for (let u = 0; u < k; u++) {
					const row = taps[v]!;
					const col = taps[u]!;
					const seen = [0];
					for (let j = 0; j < 4; j++) {
						const sy = Math.min(height - 1, Math.max(0, y + row.from + j));
						for (let i = 0; i < 4; i++) {
							const q = sy * width + Math.min(width - 1, Math.max(0, x + col.from + i));
							const even = row.smooth[j]! * col.smooth[i]!;
							const crisp = row.sharp[j]! * col.sharp[i]!;
							const cover = alpha[q]! / 255;
							const part = (cover * t[q]!) / 255;
							const one = a[q]!;
							const two = b[q]!;
							if (!seen.includes(one)) seen.push(one);
							if (!seen.includes(two)) seen.push(two);
							smooth[0]! += even * (1 - cover);
							sharp[0]! += crisp * (1 - cover);
							smooth[one]! += even * (cover - part);
							sharp[one]! += crisp * (cover - part);
							smooth[two]! += even * part;
							sharp[two]! += crisp * part;
						}
					}
					let label = 0;
					// Being there at all comes first: two colours can share what is there.
					if (sharp[0]! < 0.38 || smooth[0]! <= 0.5) {
						let most = 0;
						for (const s of seen) if (s && smooth[s]! > most) most = smooth[(label = s)]!;
						for (const s of seen) if (s && sharp[s]! > 0.62) label = s;
					}
					for (const s of seen) smooth[s] = sharp[s] = 0;
					out[(y * k + v) * W + x * k + u] = label;
				}
		}
	return out;
}

/**
 * How much of each pixel is ink, judged against the paper around it so shadows and yellowed scans drop out.
 * Light lines on a dark ground count too. `sensitivity` (0–100) picks up fainter lines as it rises.
 */
export function inkMixture({ data, width, height }: Pixels, sensitivity: number): Mixture & { inverted: boolean } {
	const size = width * height;
	// See-through areas are paper, behind whichever of black and white shows the lines.
	let light = 0;
	let opaque = 0;
	for (let i = 0; i < data.length; i += 4) {
		const w = data[i + 3]!;
		light += ((data[i]! * 77 + data[i + 1]! * 150 + data[i + 2]! * 29) >> 8) * w;
		opaque += w;
	}
	const backing = opaque < size * 250 && light / Math.max(1, opaque) > 170 ? 0 : 255;
	const solid = new Uint8ClampedArray(data.length);
	for (let i = 0; i < data.length; i += 4) {
		const w = data[i + 3]! / 255;
		for (let c = 0; c < 3; c++) solid[i + c] = data[i + c]! * w + backing * (1 - w);
		solid[i + 3] = 255;
	}
	const lum = luminance(solid, width, height);
	const hist = new Uint32Array(256);
	for (const v of lum) hist[v]!++;
	const percentile = (share: number) => {
		let seen = 0;
		for (let v = 0; v < 256; v++) if ((seen += hist[v]!) >= size * share) return v;
		return 255;
	};
	const inverted = percentile(0.5) < 110;
	if (inverted) for (let p = 0; p < size; p++) lum[p] = 255 - lum[p]!;
	const white = inverted ? 255 - percentile(0.05) : percentile(0.95);
	const paper = paperLevel(lum, width, height);
	const dark = new Uint8Array(size);
	const darkness = new Uint32Array(256);
	for (let p = 0; p < size; p++) {
		// A solid black area is ink even where it fills a whole neighbourhood.
		const level = Math.max(paper[p]!, white * 0.6);
		dark[p] = Math.round(255 * Math.max(0, 1 - lum[p]! / level));
		darkness[dark[p]!]!++;
	}
	const cut = Math.min(170, Math.max(18, otsu(darkness) * (1.6 - (1.2 * sensitivity) / 100)));
	// Even coverage falls on the cut, so the boundary keeps its position between two pixels.
	const alpha = new Uint8Array(size);
	const span = Math.max(24, Math.min(cut, 255 - cut));
	for (let p = 0; p < size; p++) alpha[p] = Math.max(0, Math.min(255, Math.round(127.5 + ((dark[p]! - cut) / span) * 127.5)));
	const ones = new Uint8Array(size).fill(1);
	return { width, height, a: ones, b: ones, t: new Uint8Array(size), alpha, inverted };
}

/** The level that best splits a histogram in two (Otsu). */
function otsu(hist: Uint32Array): number {
	let total = 0;
	let sum = 0;
	hist.forEach((n, v) => {
		total += n;
		sum += n * v;
	});
	let below = 0;
	let belowSum = 0;
	let best = 0;
	let cut = 127;
	for (let v = 0; v < 255; v++) {
		below += hist[v]!;
		belowSum += hist[v]! * v;
		const above = total - below;
		if (!below || !above) continue;
		const gap = belowSum / below - (sum - belowSum) / above;
		const spread = below * above * gap * gap;
		if (spread > best) {
			best = spread;
			cut = v + 0.5;
		}
	}
	return cut;
}

/** The label under most of the picture's outline, or 0 when no colour surrounds it. */
export function backgroundLabel(labels: Uint8Array, width: number, height: number): number {
	const seen = new Map<number, number>();
	let n = 0;
	const count = (p: number) => {
		seen.set(labels[p]!, (seen.get(labels[p]!) ?? 0) + 1);
		n++;
	};
	for (let x = 0; x < width; x++) {
		count(x);
		count((height - 1) * width + x);
	}
	for (let y = 1; y < height - 1; y++) {
		count(y * width);
		count(y * width + width - 1);
	}
	for (const [label, share] of seen) if (label && share >= n * 0.6) return label;
	return 0;
}

/** Clear the background as far as it reaches in from the outline: the same colour inside the artwork stays. */
export function clearBackground(labels: Uint8Array, width: number, height: number): boolean {
	const label = backgroundLabel(labels, width, height);
	if (!label) return false;
	const stack = new Int32Array(labels.length);
	let top = 0;
	const visit = (p: number) => {
		if (labels[p] !== label) return;
		labels[p] = 0;
		stack[top++] = p;
	};
	for (let x = 0; x < width; x++) {
		visit(x);
		visit((height - 1) * width + x);
	}
	for (let y = 0; y < height; y++) {
		visit(y * width);
		visit(y * width + width - 1);
	}
	while (top) {
		const p = stack[--top]!;
		const x = p % width;
		if (x) visit(p - 1);
		if (x + 1 < width) visit(p + 1);
		if (p >= width) visit(p - width);
		if (p + width < labels.length) visit(p + width);
	}
	return true;
}

/**
 * Labels as pixels, between two empty rows. VTracer only leaves transparent pixels out when enough of the rows it
 * samples are transparent, and paints them black otherwise: these rows settle it. Tracing in black and white has no
 * transparency at all, so there a `ground` colour fills whatever is empty.
 */
export function paintLabels(labels: Uint8Array, width: number, height: number, palette: Rgb[], ground?: Rgb): Pixels {
	const data = new Uint8ClampedArray(width * (height + 2) * 4);
	// A pixel at a time: red is the lowest byte on every device browsers run on.
	const pixels = new Uint32Array(data.buffer);
	const [empty, ...paints] = [ground, ...palette].map((c) => (c ? ((255 << 24) | (c[2] << 16) | (c[1] << 8) | c[0]) >>> 0 : 0));
	pixels.fill(empty!);
	for (let p = 0; p < labels.length; p++) if (labels[p]) pixels[p + width] = paints[labels[p]! - 1]!;
	return { data, width, height: height + 2 };
}

/** Nothing but see-through pixels, which VTracer can't start on. */
export function isEmpty({ data }: Pixels): boolean {
	for (let i = 3; i < data.length; i += 4) if (data[i]) return false;
	return true;
}

// ── Jobs ──────────────────────────────────────────────────────────

/** What this tool uses of VTracer's options (@visioncortex/vtracer). Lengths are in traced pixels. */
export interface TracerOptions {
	clustering?: 'color-cluster' | 'bw';
	filterSpeckle: number;
	simplify: number;
	colorPrecision?: number;
	layerDifference?: number;
	binaryThreshold?: number;
	palette?: string[];
}

export interface TraceSettings {
	style: TraceStyle;
	/** Most colours to use, 0 for as many as the picture needs. */
	colours: number;
	/** 1–100. */
	detail: number;
	/** Leave out the background around a logo. */
	clear: boolean;
	/** Colour of traced lines, #rrggbb. */
	ink: string;
}

export interface TraceJob {
	pixels: Pixels;
	options: TracerOptions;
	/** The traced area inside `pixels`, for the SVG's viewBox. */
	view: [x: number, y: number, width: number, height: number];
	/** One colour for every shape, instead of the engine's black. */
	ink?: string;
	/** Light lines on a dark ground were turned round. */
	inverted?: boolean;
	/** A background was asked to be left out and there was one. */
	cleared?: boolean;
}

const hex = (c: Rgb) => `#${c.map((v) => v.toString(16).padStart(2, '0')).join('')}`;

export function prepareTrace(image: Pixels, settings: TraceSettings, limit: number): TraceJob {
	const { style, detail } = settings;
	const { width, height } = image;
	const between = (low: number, high: number) => low + ((high - low) * detail) / 100;
	if (style === 'photo') {
		// See-through parts of a photo stay out too, between rows that make sure of it (see paintLabels).
		const data = new Uint8ClampedArray(width * (height + 2) * 4);
		data.set(image.data, width * 4);
		for (let i = 3; i < data.length; i += 4) data[i] = data[i]! < 128 ? 0 : 255;
		return {
			pixels: { data, width, height: height + 2 },
			view: [0, 1, width, height],
			options: {
				colorPrecision: 8,
				layerDifference: Math.round(between(56, 12)),
				filterSpeckle: Math.round(between(14, 3)),
				simplify: between(2, 0.6),
				...(settings.colours ? { palette: extractPalette(image.data, settings.colours).map((c) => c.hex) } : {})
			}
		};
	}
	const k = enlargement(width, height, limit);
	const [W, H] = [width * k, height * k];
	const shape = { filterSpeckle: Math.max(1, Math.round(between(4, 0.6) * k)), simplify: between(0.5, 0.15) * k };
	const view: TraceJob['view'] = [0, 1, W, H];
	if (style === 'lines') {
		const ink = inkMixture(image, detail);
		return {
			pixels: paintLabels(labelMap(ink, k), W, H, [[0, 0, 0]], [255, 255, 255]),
			view,
			options: { clustering: 'bw', binaryThreshold: 128, ...shape },
			ink: settings.ink,
			inverted: ink.inverted
		};
	}
	const { palette, mixture } = flatten(image, settings.colours || AUTO_COLOURS);
	const labels = labelMap(mixture, k);
	const cleared = settings.clear && clearBackground(labels, W, H);
	return {
		pixels: paintLabels(labels, W, H, palette),
		view,
		options: { colorPrecision: 8, layerDifference: 1, palette: palette.map(hex), ...shape },
		cleared
	};
}

/** VTracer's SVG at the picture's own size, able to scale, with line art's colour in one place. */
export function finishSvg(svg: string, job: TraceJob, width: number, height: number): string {
	const root = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="${job.view.join(' ')}">`;
	const body = svg.slice(svg.indexOf('>', svg.indexOf('<svg')) + 1);
	if (!job.ink) return root + body;
	return `${root}\n<g fill="${job.ink}">${body.replace(/ fill="#000000"/g, '').replace('</svg>', '</g>\n</svg>')}`;
}

/** Counts for the summary: how many shapes an SVG has, in how many colours. */
export function svgShapes(svg: string): { shapes: number; colours: number } {
	return {
		shapes: svg.match(/<path\b/g)?.length ?? 0,
		colours: new Set(svg.match(/fill="#[0-9a-f]{6}"/gi)?.map((f) => f.toLowerCase())).size
	};
}
