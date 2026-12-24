/** Signature extraction from a photo of paper: pure pixel operations on RGBA buffers. */

export function luminance(rgba: Uint8ClampedArray | Uint8Array, w: number, h: number): Uint8Array {
	const out = new Uint8Array(w * h);
	for (let i = 0, p = 0; i < out.length; i++, p += 4) {
		out[i] = (rgba[p]! * 77 + rgba[p + 1]! * 150 + rgba[p + 2]! * 29) >> 8;
	}
	return out;
}

/**
 * Paper brightness at every pixel: the bright end (90th percentile) of coarse blocks, which ink
 * barely affects, smoothly interpolated so shadows and uneven light are followed.
 */
export function paperLevel(lum: Uint8Array, w: number, h: number, blocks = 24): Float32Array {
	const size = Math.max(4, Math.ceil(Math.max(w, h) / blocks));
	const gx = Math.ceil(w / size);
	const gy = Math.ceil(h / size);
	const grid = new Float32Array(gx * gy);
	const hist = new Uint32Array(256);
	for (let by = 0; by < gy; by++) {
		for (let bx = 0; bx < gx; bx++) {
			hist.fill(0);
			const x0 = bx * size;
			const y0 = by * size;
			const x1 = Math.min(w, x0 + size);
			const y1 = Math.min(h, y0 + size);
			for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) hist[lum[y * w + x]!]!++;
			const n = (x1 - x0) * (y1 - y0);
			let seen = 0;
			let v = 255;
			for (; v > 0; v--) {
				seen += hist[v]!;
				if (seen >= n * 0.1) break;
			}
			grid[by * gx + bx] = Math.max(v, 1);
		}
	}
	const out = new Float32Array(w * h);
	for (let y = 0; y < h; y++) {
		const fy = Math.min(gy - 1, Math.max(0, (y + 0.5) / size - 0.5));
		const y0 = Math.floor(fy);
		const y1 = Math.min(gy - 1, y0 + 1);
		const ty = fy - y0;
		for (let x = 0; x < w; x++) {
			const fx = Math.min(gx - 1, Math.max(0, (x + 0.5) / size - 0.5));
			const x0 = Math.floor(fx);
			const x1 = Math.min(gx - 1, x0 + 1);
			const tx = fx - x0;
			const top = grid[y0 * gx + x0]! * (1 - tx) + grid[y0 * gx + x1]! * tx;
			const bottom = grid[y1 * gx + x0]! * (1 - tx) + grid[y1 * gx + x1]! * tx;
			out[y * w + x] = top * (1 - ty) + bottom * ty;
		}
	}
	return out;
}

/** Ink coverage (0–255) per pixel: how much darker it is than the paper around it. */
export function inkAlpha(lum: Uint8Array, paper: Float32Array, sensitivity: number): Uint8Array {
	const s = Math.min(100, Math.max(1, sensitivity)) / 100;
	const t0 = 0.3 - 0.25 * s;
	const span = 0.25;
	const out = new Uint8Array(lum.length);
	for (let i = 0; i < lum.length; i++) {
		const dark = 1 - lum[i]! / paper[i]!;
		const a = (dark - t0) / span;
		out[i] = a <= 0 ? 0 : a >= 1 ? 255 : Math.round(a * 255);
	}
	return out;
}

/** Remove isolated marks smaller than `minArea` pixels (dust, paper grain). Returns how many. */
export function removeSpecks(alpha: Uint8Array, w: number, h: number, minArea: number): number {
	const seen = new Uint8Array(w * h);
	const stack = new Int32Array(w * h);
	const members: number[] = [];
	let removed = 0;
	for (let start = 0; start < alpha.length; start++) {
		if (seen[start] || alpha[start]! <= 24) continue;
		let top = 0;
		stack[top++] = start;
		seen[start] = 1;
		members.length = 0;
		while (top) {
			const i = stack[--top]!;
			members.push(i);
			const x = i % w;
			const y = (i - x) / w;
			for (let dy = -1; dy <= 1; dy++) {
				const ny = y + dy;
				if (ny < 0 || ny >= h) continue;
				for (let dx = -1; dx <= 1; dx++) {
					const nx = x + dx;
					if (nx < 0 || nx >= w || (!dx && !dy)) continue;
					const j = ny * w + nx;
					if (!seen[j] && alpha[j]! > 24) {
						seen[j] = 1;
						stack[top++] = j;
					}
				}
			}
		}
		if (members.length < minArea) {
			for (const i of members) alpha[i] = 0;
			removed++;
		}
	}
	return removed;
}

export interface Box {
	x: number;
	y: number;
	w: number;
	h: number;
}

/** The smallest box around the ink inside an area, or null when there is none. */
function inkExtent(alpha: Uint8Array, w: number, area: Box): Box | null {
	let minX = Infinity;
	let minY = Infinity;
	let maxX = -1;
	let maxY = -1;
	for (let y = area.y; y < area.y + area.h; y++) {
		for (let x = area.x; x < area.x + area.w; x++) {
			if (alpha[y * w + x]! > 48) {
				if (x < minX) minX = x;
				if (x > maxX) maxX = x;
				if (y < minY) minY = y;
				if (y > maxY) maxY = y;
			}
		}
	}
	return maxX < 0 ? null : { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 };
}

/** Bounding box of the ink, padded, or null when there is none. */
export function inkBounds(alpha: Uint8Array, w: number, h: number, pad = 0.03): Box | null {
	const ink = inkExtent(alpha, w, { x: 0, y: 0, w, h });
	if (!ink) return null;
	const p = Math.max(4, Math.round((Math.max(ink.w, ink.h) - 1) * pad));
	const x = Math.max(0, ink.x - p);
	const y = Math.max(0, ink.y - p);
	return { x, y, w: Math.min(w, ink.x + ink.w + p) - x, h: Math.min(h, ink.y + ink.h + p) - y };
}

/** The pen's colour: the median of solidly inked pixels, deepened a little (photos wash ink out). */
export function inkColour(rgba: Uint8ClampedArray | Uint8Array, alpha: Uint8Array): [number, number, number] {
	const r: number[] = [];
	const g: number[] = [];
	const b: number[] = [];
	for (let i = 0; i < alpha.length; i++) {
		if (alpha[i]! < 230) continue;
		r.push(rgba[i * 4]!);
		g.push(rgba[i * 4 + 1]!);
		b.push(rgba[i * 4 + 2]!);
	}
	if (!r.length) return [17, 24, 39];
	const median = (a: number[]) => a.sort((x, y) => x - y)[a.length >> 1]!;
	const c: [number, number, number] = [median(r), median(g), median(b)];
	const lum = 0.3 * c[0] + 0.59 * c[1] + 0.11 * c[2];
	const k = lum > 70 ? 70 / lum : 1;
	return [Math.round(c[0] * k), Math.round(c[1] * k), Math.round(c[2] * k)];
}

export function hexColour(hex: string): [number, number, number] {
	const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
	const n = m ? parseInt(m[1]!, 16) : 0x111827;
	return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** RGBA pixels of the cut-out signature: one ink colour, with the coverage as alpha. */
export function compose(alpha: Uint8Array, w: number, box: Box, colour: [number, number, number]): Uint8ClampedArray<ArrayBuffer> {
	const out = new Uint8ClampedArray(box.w * box.h * 4);
	for (let y = 0; y < box.h; y++) {
		for (let x = 0; x < box.w; x++) {
			const o = (y * box.w + x) * 4;
			out[o] = colour[0];
			out[o + 1] = colour[1];
			out[o + 2] = colour[2];
			out[o + 3] = alpha[(box.y + y) * w + box.x + x]!;
		}
	}
	return out;
}

/**
 * Exactly `count` signatures written one below the other, from top to bottom, or null when the photo doesn't
 * clearly show them. Dots and underlines sit closer to their signature than the signatures do to each other.
 */
export function stackedSignatures(alpha: Uint8Array, w: number, h: number, count = 3): Box[] | null {
	type Band = Box & { inner: number };
	const bands: Band[] = [];
	let band: { y: number; left: number; right: number } | null = null;
	for (let y = 0; y <= h; y++) {
		let left = w;
		let right = -1;
		if (y < h)
			for (let x = 0; x < w; x++)
				if (alpha[y * w + x]! > 48) {
					left = Math.min(left, x);
					right = x;
				}
		if (right >= 0) {
			band ??= { y, left, right };
			band.left = Math.min(band.left, left);
			band.right = Math.max(band.right, right);
		} else if (band) {
			bands.push({ x: band.left, y: band.y, w: band.right - band.left + 1, h: y - band.y, inner: 0 });
			band = null;
		}
	}
	const gap = (i: number) => bands[i + 1]!.y - bands[i]!.y - bands[i]!.h;
	const gaps = () => bands.slice(1).map((_, i) => gap(i));
	while (bands.length > count) {
		const i = gaps().reduce((best, g, at, all) => (g < all[best]! ? at : best), 0);
		const [a, b] = [bands[i]!, bands[i + 1]!];
		const x = Math.min(a.x, b.x);
		bands.splice(i, 2, { x, y: a.y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: b.y + b.h - a.y, inner: Math.max(a.inner, b.inner, gap(i)) });
	}
	if (bands.length < count) return null;
	const least = (sizes: number[]) => Math.min(...sizes) / Math.max(...sizes);
	// A signature with a name and a date under it also makes three rows, but not of one size.
	const alike = least(bands.map((b) => b.h)) >= 0.5 && least(bands.map((b) => b.w)) >= 0.5;
	const clear = Math.min(...gaps());
	if (!alike || clear < 1.5 * Math.max(...bands.map((b) => b.inner))) return null;
	// Room for the soft edge of the strokes, without reaching into the next row.
	const pad = Math.min(4, clear >> 1);
	return bands.map((b) => {
		const x = Math.max(0, b.x - pad);
		const y = Math.max(0, b.y - pad);
		return { x, y, w: Math.min(w, b.x + b.w + pad) - x, h: Math.min(h, b.y + b.h + pad) - y };
	});
}

export interface Mark {
	/** Ink coverage of the whole photo, `w` pixels wide. */
	alpha: Uint8Array;
	w: number;
	/** The signature in it. */
	box: Box;
}

/** How closely two signatures match, −1 to 1, whatever their size: a copy comes near 1, a second signing doesn't. */
export function likeness(a: Mark, b: Mark): number {
	const columns = 48;
	const rows = 24;
	const shape = ({ alpha, w, ...mark }: Mark) => {
		const cells = new Float64Array(columns * rows);
		// Without the margin, which isn't in proportion around a small copy.
		const box = inkExtent(alpha, w, mark.box) ?? mark.box;
		for (let y = 0; y < box.h; y++) {
			const v = ((y + 0.5) * rows) / box.h - 0.5;
			for (let x = 0; x < box.w; x++) {
				const ink = alpha[(box.y + y) * w + box.x + x]!;
				if (!ink) continue;
				// Shared between the nearest cells: thin strokes in a small copy would otherwise jump from one to the next.
				const u = ((x + 0.5) * columns) / box.w - 0.5;
				for (let row = Math.max(0, Math.floor(v)); row <= Math.min(rows - 1, Math.floor(v) + 1); row++)
					for (let column = Math.max(0, Math.floor(u)); column <= Math.min(columns - 1, Math.floor(u) + 1); column++)
						cells[row * columns + column]! += ink * (1 - Math.abs(v - row)) * (1 - Math.abs(u - column));
			}
		}
		const mean = cells.reduce((n, v) => n + v, 0) / cells.length;
		const centred = cells.map((v) => v - mean);
		const size = Math.hypot(...centred) || 1;
		return centred.map((v) => v / size);
	};
	const [p, q] = [shape(a), shape(b)];
	return p.reduce((n, v, i) => n + v * q[i]!, 0);
}

/** Where each signature goes in a form image: one row each, centred, with clear space between the rows. */
export function stackLayout(sizes: { w: number; h: number }[], width: number, height: number, sameScale: boolean): Box[] {
	const margin = Math.min(width, height) * 0.05;
	const space = height * 0.07;
	const row = (height - 2 * margin - space * (sizes.length - 1)) / sizes.length;
	const fit = sizes.map(({ w, h }) => Math.min((width - 2 * margin) / w, row / h));
	return sizes.map(({ w, h }, i) => {
		const scale = sameScale ? Math.min(...fit) : fit[i]!;
		const box = { w: w * scale, h: h * scale };
		return { x: (width - box.w) / 2, y: margin + i * (row + space) + (row - box.h) / 2, ...box };
	});
}
