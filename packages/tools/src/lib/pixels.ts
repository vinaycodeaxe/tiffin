/** Picture work on plain RGBA pixels, without a canvas: no size limits, no colour management, the same everywhere. */
export interface Rgba {
	data: Uint8ClampedArray | Uint8Array;
	width: number;
	height: number;
}

/** Scales a picture down by averaging all the pixels each new one covers. */
export function shrink({ data, width, height }: Rgba, w: number, h: number): { data: Uint8ClampedArray<ArrayBuffer>; width: number; height: number } {
	const out = new Uint8ClampedArray(w * h * 4);
	const [sx, sy] = [width / w, height / h];
	/** For each new row or column: the old ones it covers, and how much of the first and last. */
	const spans = (count: number, step: number, size: number) =>
		Array.from({ length: count }, (_, i) => {
			const [from, to] = [i * step, Math.min(size, (i + 1) * step)];
			const first = Math.min(size - 1, Math.floor(from));
			const last = Math.min(size - 1, Math.max(first, Math.ceil(to) - 1));
			return { first, last, head: first === last ? to - from : first + 1 - from, tail: first === last ? 0 : to - last };
		});
	const columns = spans(w, sx, width);
	const row = new Float64Array(w * 4);
	spans(h, sy, height).forEach(({ first, last, head, tail }, y) => {
		row.fill(0);
		for (let v = first; v <= last; v++) {
			const weight = v === first ? head : v === last ? tail : 1;
			if (weight <= 0) continue;
			for (let x = 0; x < w; x++) {
				const c = columns[x]!;
				let [r, g, b, a] = [0, 0, 0, 0];
				for (let u = c.first, i = (v * width + c.first) * 4; u <= c.last; u++, i += 4) {
					const part = u === c.first ? c.head : u === c.last ? c.tail : 1;
					// Weighted by opacity, so the colour behind transparent pixels doesn't bleed in.
					const alpha = data[i + 3]! * part;
					r += data[i]! * alpha;
					g += data[i + 1]! * alpha;
					b += data[i + 2]! * alpha;
					a += alpha;
				}
				const o = x * 4;
				row[o]! += r * weight;
				row[o + 1]! += g * weight;
				row[o + 2]! += b * weight;
				row[o + 3]! += a * weight;
			}
		}
		for (let x = 0; x < w; x++) {
			const o = x * 4;
			const a = row[o + 3]!;
			const at = (y * w + x) * 4;
			if (!a) continue;
			for (let c = 0; c < 3; c++) out[at + c] = row[o + c]! / a;
			out[at + 3] = a / (sx * sy);
		}
	});
	return { data: out, width: w, height: h };
}

export function isOpaque({ data }: Rgba): boolean {
	for (let i = 3; i < data.length; i += 4) if (data[i] !== 255) return false;
	return true;
}

/** Many colours, hardly any repeated: a photo, rather than a drawing or a picture of a screen. */
export function isPhoto({ data, width, height }: Rgba): boolean {
	const count = width * height;
	const step = Math.max(1, Math.floor(count / 20_000));
	const seen = new Set<number>();
	let samples = 0;
	for (let i = 0; i < count; i += step, samples++) seen.add((data[i * 4]! << 16) | (data[i * 4 + 1]! << 8) | data[i * 4 + 2]!);
	return seen.size > samples * 0.3;
}
