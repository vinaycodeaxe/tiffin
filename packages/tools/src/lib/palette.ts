/** Dominant colours from pixels (weighted k-means++ in OKLab) and palette file formats. */
import { rgbToHsl, rgbToOklab, rgbToOklch, toHex, type Rgba } from './color';

export interface Swatch {
	hex: string;
	rgb: [number, number, number];
	/** Share of the (opaque) pixels closest to this colour, 0–1. */
	share: number;
}

type Lab = [number, number, number];

/**
 * Colours closer than this (OKLab distance) are one colour: noise and edge artefacts sit about 0.01–0.03
 * from the colour they came from, while distinct shades of a design palette are 0.05 or more apart.
 */
const SAME = 0.04;
/** Groups with a smaller share of the pixels are edges and specks (blends, ringing), not dominant colours. */
const MIN_SHARE = 0.01;

const lab = (r: number, g: number, b: number): Lab => {
	const o = rgbToOklab({ r: r / 255, g: g / 255, b: b / 255, alpha: 1 });
	return [o.l, o.a, o.b];
};
const d2 = (a: Lab, b: Lab) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;

/**
 * Extract up to `count` dominant colours. `data` is RGBA (canvas ImageData); transparent pixels
 * (alpha < 128) are ignored. Colours are grouped in the perceptual OKLab space: the most common
 * colour seeds the first group, then the most distinct well-represented colours seed the rest
 * (a deterministic k-means++), refined with k-means. Same pixels, same palette. Colours covering less than
 * `minShare` are dropped as edges and specks; lower it when the pixels given exclude those already.
 */
export function extractPalette(data: Uint8ClampedArray | Uint8Array, count: number, minShare = MIN_SHARE): Swatch[] {
	const k = Math.max(1, Math.min(32, Math.round(count)));
	// 1) Histogram at 5 bits per channel, keeping exact RGB sums per bin.
	const bins = new Map<number, { n: number; r: number; g: number; b: number }>();
	let total = 0;
	for (let i = 0; i < data.length; i += 4) {
		if (data[i + 3]! < 128) continue;
		const r = data[i]!;
		const g = data[i + 1]!;
		const b = data[i + 2]!;
		const key = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
		const bin = bins.get(key);
		if (bin) {
			bin.n++;
			bin.r += r;
			bin.g += g;
			bin.b += b;
		} else bins.set(key, { n: 1, r, g, b });
		total++;
	}
	if (!total) return [];
	const list = [...bins.entries()]
		.sort((a, b) => a[0] - b[0])
		.map(([, v]) => ({ ...v, lab: lab(v.r / v.n, v.g / v.n, v.b / v.n) }));

	// 2) Seeds: the most common colour, then the largest count × distance² to the nearest seed.
	let first = 0;
	list.forEach((b, i) => {
		if (b.n > list[first]!.n) first = i;
	});
	const seeds = [first];
	const nearest = new Float64Array(list.length).fill(Infinity);
	while (seeds.length < k) {
		const s = list[seeds[seeds.length - 1]!]!.lab;
		let pick = -1;
		let score = 1e-6;
		list.forEach((b, i) => {
			nearest[i] = Math.min(nearest[i]!, d2(b.lab, s));
			const v = nearest[i]! * b.n;
			if (v > score) {
				score = v;
				pick = i;
			}
		});
		if (pick < 0) break;
		seeds.push(pick);
	}

	// 3) Weighted k-means on the bins.
	let centers: Lab[] = seeds.map((i) => [...list[i]!.lab] as Lab);
	const assign = new Int32Array(list.length);
	for (let pass = 0; pass < 12; pass++) {
		const sums = centers.map(() => [0, 0, 0, 0]);
		list.forEach((b, i) => {
			let best = 0;
			let bestD = Infinity;
			centers.forEach((c, j) => {
				const d = d2(b.lab, c);
				if (d < bestD) {
					bestD = d;
					best = j;
				}
			});
			assign[i] = best;
			const s = sums[best]!;
			s[0]! += b.lab[0] * b.n;
			s[1]! += b.lab[1] * b.n;
			s[2]! += b.lab[2] * b.n;
			s[3]! += b.n;
		});
		const next = centers.map((c, j) => {
			const s = sums[j]!;
			return s[3] ? ([s[0]! / s[3]!, s[1]! / s[3]!, s[2]! / s[3]!] as Lab) : c;
		});
		const moved = next.some((c, j) => d2(c, centers[j]!) > 1e-10);
		centers = next;
		if (!moved) break;
	}

	// 4) Each colour is the exact average of its pixels (not an OKLab round-trip).
	const groups = centers.map(() => ({ n: 0, r: 0, g: 0, b: 0 }));
	list.forEach((b, i) => {
		const gr = groups[assign[i]!]!;
		gr.n += b.n;
		gr.r += b.r;
		gr.g += b.g;
		gr.b += b.b;
	});
	const found = groups
		.filter((g) => g.n)
		.map((g) => ({ rgb: [g.r / g.n, g.g / g.n, g.b / g.n] as [number, number, number], share: g.n / total }))
		.sort((a, b) => b.share - a.share);
	// 5) Near-identical colours are one (a flat logo asked for 8 colours, noise, JPEG artefacts): their
	// average, weighted by their pixels.
	const merged: typeof found = [];
	for (const c of found) {
		const twin = merged.find((m) => distance(m.rgb, c.rgb) < SAME);
		if (!twin) {
			merged.push({ rgb: [...c.rgb], share: c.share });
			continue;
		}
		const n = twin.share + c.share;
		twin.rgb = twin.rgb.map((v, i) => (v * twin.share + c.rgb[i]! * c.share) / n) as [number, number, number];
		twin.share = n;
	}
	// 6) Specks and edges aren't dominant colours: their pixels count towards the nearest colour that is.
	const kept = merged.filter((c) => c.share >= minShare);
	for (const c of merged) {
		if (c.share >= minShare) continue;
		let best = kept[0]!;
		for (const k of kept) if (distance(k.rgb, c.rgb) < distance(best.rgb, c.rgb)) best = k;
		best.share += c.share;
	}
	return kept
		.map((c): Swatch => {
			const rgb = c.rgb.map(Math.round) as [number, number, number];
			return { hex: toHex(toRgba(rgb), false), rgb, share: c.share };
		})
		.sort((a, b) => b.share - a.share || a.hex.localeCompare(b.hex));
}

function distance(a: [number, number, number], b: [number, number, number]): number {
	const x = rgbToOklab(toRgba(a));
	const y = rgbToOklab(toRgba(b));
	return Math.hypot(x.l - y.l, x.a - y.a, x.b - y.b);
}

export const toRgba = (rgb: [number, number, number]): Rgba => ({ r: rgb[0] / 255, g: rgb[1] / 255, b: rgb[2] / 255, alpha: 1 });

// ── Formats ───────────────────────────────────────────────────────

const pct = (n: number) => `${Math.round(n * 100)}%`;

export function paletteCss(swatches: Swatch[], prefix = 'palette'): string {
	const lines = swatches.map((s, i) => `\t--${prefix}-${i + 1}: ${s.hex}; /* rgb(${s.rgb.join(' ')}) · ${pct(s.share)} */`);
	return `:root {\n${lines.join('\n')}\n}\n`;
}

export function paletteJson(swatches: Swatch[], source: string): string {
	const colors = swatches.map((s) => {
		const c = toRgba(s.rgb);
		const hsl = rgbToHsl(c);
		const ok = rgbToOklch(c);
		return {
			hex: s.hex,
			rgb: s.rgb,
			hsl: [Math.round(hsl.h), Math.round(hsl.s * 100), Math.round(hsl.l * 100)],
			oklch: [Number(ok.l.toFixed(4)), Number(ok.c.toFixed(4)), Number(ok.h.toFixed(2))],
			share: Number(s.share.toFixed(4))
		};
	});
	return JSON.stringify({ source, colors }, null, 2) + '\n';
}

/** GIMP/Inkscape/Krita palette (.gpl). */
export function paletteGpl(swatches: Pick<Swatch, 'rgb' | 'hex'>[], name: string): string {
	const pad = (n: number) => String(n).padStart(3, ' ');
	const rows = swatches.map((s) => `${pad(s.rgb[0])} ${pad(s.rgb[1])} ${pad(s.rgb[2])}\t${s.hex}`);
	return ['GIMP Palette', `Name: ${name.replace(/[\r\n]+/g, ' ')}`, `Columns: ${Math.min(8, swatches.length)}`, '#', ...rows, ''].join('\n');
}

/** Adobe Swatch Exchange (.ase) — opens in Photoshop, Illustrator, InDesign and Affinity. */
export function paletteAse(swatches: Pick<Swatch, 'rgb' | 'hex'>[]): Uint8Array {
	const blocks = swatches.map((s) => {
		const name = `${s.hex}\0`;
		// name length (u16) + UTF-16BE name + model (4) + 3 × f32 + type (u16)
		const len = 2 + name.length * 2 + 4 + 12 + 2;
		const buf = new DataView(new ArrayBuffer(6 + len));
		let o = 0;
		buf.setUint16(o, 0x0001);
		o += 2;
		buf.setUint32(o, len);
		o += 4;
		buf.setUint16(o, name.length);
		o += 2;
		for (let i = 0; i < name.length; i++, o += 2) buf.setUint16(o, name.charCodeAt(i));
		for (const ch of 'RGB ') buf.setUint8(o++, ch.charCodeAt(0));
		for (const v of s.rgb) {
			buf.setFloat32(o, v / 255);
			o += 4;
		}
		buf.setUint16(o, 2); // "normal" (process) colour
		return new Uint8Array(buf.buffer);
	});
	const head = new DataView(new ArrayBuffer(12));
	for (let i = 0; i < 4; i++) head.setUint8(i, 'ASEF'.charCodeAt(i));
	head.setUint16(4, 1);
	head.setUint16(6, 0);
	head.setUint32(8, blocks.length);
	const total = 12 + blocks.reduce((n, b) => n + b.length, 0);
	const out = new Uint8Array(total);
	out.set(new Uint8Array(head.buffer), 0);
	let at = 12;
	for (const b of blocks) {
		out.set(b, at);
		at += b.length;
	}
	return out;
}

/** Read the colours back out of an .ase file (used by tests and to round-trip imports). */
export function readAse(bytes: Uint8Array): string[] {
	const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	if (String.fromCharCode(...bytes.subarray(0, 4)) !== 'ASEF') throw new Error('Not an ASE file');
	const count = v.getUint32(8);
	const out: string[] = [];
	let o = 12;
	for (let i = 0; i < count; i++) {
		const type = v.getUint16(o);
		const len = v.getUint32(o + 2);
		if (type === 0x0001) {
			const nameLen = v.getUint16(o + 6);
			const model = String.fromCharCode(...bytes.subarray(o + 8 + nameLen * 2, o + 12 + nameLen * 2));
			if (model === 'RGB ') {
				const p = o + 12 + nameLen * 2;
				const c = [v.getFloat32(p), v.getFloat32(p + 4), v.getFloat32(p + 8)] as [number, number, number];
				out.push(toHex({ r: c[0], g: c[1], b: c[2], alpha: 1 }, false));
			}
		}
		o += 6 + len;
	}
	return out;
}
