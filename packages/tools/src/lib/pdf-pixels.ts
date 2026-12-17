/** Undo PNG row predictors (Predictor >= 10) for 8-bit samples. */
export function unpredict(data: Uint8Array, width: number, colors: number): Uint8Array {
	const bpp = colors;
	const stride = width * colors;
	const rows = Math.floor(data.length / (stride + 1));
	const out = new Uint8Array(rows * stride);
	for (let y = 0; y < rows; y++) {
		const type = data[y * (stride + 1)]!;
		const src = y * (stride + 1) + 1;
		const dst = y * stride;
		for (let x = 0; x < stride; x++) {
			const raw = data[src + x]!;
			const left = x >= bpp ? out[dst + x - bpp]! : 0;
			const up = y > 0 ? out[dst - stride + x]! : 0;
			const upLeft = y > 0 && x >= bpp ? out[dst - stride + x - bpp]! : 0;
			let v: number;
			switch (type) {
				case 1:
					v = raw + left;
					break;
				case 2:
					v = raw + up;
					break;
				case 3:
					v = raw + ((left + up) >> 1);
					break;
				case 4: {
					const p = left + up - upLeft;
					const pa = Math.abs(p - left);
					const pb = Math.abs(p - up);
					const pc = Math.abs(p - upLeft);
					v = raw + (pa <= pb && pa <= pc ? left : pb <= pc ? up : upLeft);
					break;
				}
				default:
					v = raw;
			}
			out[dst + x] = v & 0xff;
		}
	}
	return out;
}
