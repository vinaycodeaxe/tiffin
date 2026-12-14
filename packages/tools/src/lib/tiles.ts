/** Tiled super-resolution helpers: bounded memory for any image size, seamless stitching. */

export interface Tile {
	/** The tile's own area (tiles cover the image exactly once). */
	x: number;
	y: number;
	w: number;
	h: number;
	/** The area fed to the model: the tile plus up to `pad` pixels of context on each side. */
	px: number;
	py: number;
	pw: number;
	ph: number;
}

export function planTiles(width: number, height: number, size: number, pad: number): Tile[] {
	if (width < 1 || height < 1 || size < 1 || pad < 0) throw new RangeError('Invalid tile plan.');
	const tiles: Tile[] = [];
	for (let y = 0; y < height; y += size) {
		for (let x = 0; x < width; x += size) {
			const w = Math.min(size, width - x);
			const h = Math.min(size, height - y);
			const px = Math.max(0, x - pad);
			const py = Math.max(0, y - pad);
			tiles.push({ x, y, w, h, px, py, pw: Math.min(width, x + w + pad) - px, ph: Math.min(height, y + h + pad) - py });
		}
	}
	return tiles;
}

/** Planar RGB floats in 0–1 for a region of an RGBA image (the model's NCHW input). */
export function planarRegion(rgba: Uint8ClampedArray, width: number, x: number, y: number, w: number, h: number): Float32Array {
	const plane = w * h;
	const out = new Float32Array(plane * 3);
	for (let r = 0; r < h; r++) {
		let s = ((y + r) * width + x) * 4;
		const d = r * w;
		for (let c = 0; c < w; c++, s += 4) {
			out[d + c] = rgba[s]! / 255;
			out[plane + d + c] = rgba[s + 1]! / 255;
			out[2 * plane + d + c] = rgba[s + 2]! / 255;
		}
	}
	return out;
}

/**
 * Copy a tile's own area from the model output (planar RGB, `factor`× the padded input) into the RGBA result
 * at `scale`× (scale must divide factor; smaller scales average blocks, like Real-ESRGAN's --outscale).
 */
export function writeTile(out: Uint8ClampedArray, outWidth: number, data: Float32Array, tile: Tile, factor: number, scale: number): void {
	if (factor % scale) throw new RangeError('scale must divide the model factor');
	const step = factor / scale;
	const area = step * step;
	const mw = tile.pw * factor;
	const plane = mw * tile.ph * factor;
	const ox = (tile.x - tile.px) * factor;
	const oy = (tile.y - tile.py) * factor;
	const ow = tile.w * scale;
	const oh = tile.h * scale;
	for (let r = 0; r < oh; r++) {
		let o = ((tile.y * scale + r) * outWidth + tile.x * scale) * 4;
		for (let c = 0; c < ow; c++, o += 4) {
			for (let k = 0; k < 3; k++) {
				let sum = 0;
				for (let dy = 0; dy < step; dy++) {
					const row = k * plane + (oy + r * step + dy) * mw + ox + c * step;
					for (let dx = 0; dx < step; dx++) sum += data[row + dx]!;
				}
				out[o + k] = (sum / area) * 255; // Uint8ClampedArray rounds and clamps
			}
			out[o + 3] = 255;
		}
	}
}

/**
 * Give fully transparent pixels the colour of the nearest visible pixel in their row (or, for rows with none,
 * the nearest row that has one), so the model doesn't smear a fill colour into halos around cut-outs.
 * Alpha is untouched. Linear time.
 */
export function bleedTransparent(rgba: Uint8ClampedArray, width: number, height: number, threshold = 8): void {
	const copy = (d: number, s: number) => {
		rgba[d] = rgba[s]!;
		rgba[d + 1] = rgba[s + 1]!;
		rgba[d + 2] = rgba[s + 2]!;
	};
	const nearest = (i: number, prev: number, next: number) =>
		prev < 0 ? next : next < 0 ? prev : i - prev <= next - i ? prev : next;
	const next = new Int32Array(Math.max(width, height));
	const rowHas = new Uint8Array(height);
	for (let y = 0; y < height; y++) {
		const row = y * width;
		let nv = -1;
		for (let x = width - 1; x >= 0; x--) {
			if (rgba[(row + x) * 4 + 3]! > threshold) nv = x;
			next[x] = nv;
		}
		if (nv < 0) continue;
		rowHas[y] = 1;
		let last = -1;
		for (let x = 0; x < width; x++) {
			if (rgba[(row + x) * 4 + 3]! > threshold) last = x;
			else copy((row + x) * 4, (row + nearest(x, last, next[x]!)) * 4);
		}
	}
	let nr = -1;
	for (let y = height - 1; y >= 0; y--) {
		if (rowHas[y]) nr = y;
		next[y] = nr;
	}
	if (nr < 0) return; // completely transparent image
	let lastRow = -1;
	for (let y = 0; y < height; y++) {
		if (rowHas[y]) {
			lastRow = y;
			continue;
		}
		const src = nearest(y, lastRow, next[y]!);
		for (let x = 0; x < width; x++) copy((y * width + x) * 4, (src * width + x) * 4);
	}
}
