interface Sized {
	width: number;
	height: number;
}

/**
 * Finds the size in pixels at which a picture's file has `min` to `max` bytes, starting from one that is too small. It
 * settles just past the minimum, so the picture gets no more pixels than that takes. If there is no such size within
 * `maxPixels`, this returns the largest file below the minimum.
 */
export async function enlargeToRange<T extends { size: number }>(
	start: Sized & { file: T },
	min: number,
	max: number,
	encode: (width: number, height: number) => Promise<T>,
	maxPixels: number
): Promise<Sized & { file: T; fits: boolean }> {
	const whole = start.width * start.height;
	const aim = Math.min(min * 1.03, (min + max) / 2);
	let best = { ...start, fits: false };
	let [pixels, bytes] = [whole, start.file.size];
	let [tooFew, tooMany] = [whole, Infinity];
	/** Enlarging adds pixels, not detail, so the bytes grow more slowly. How much more slowly shows from the second try. */
	let rate = 0.8;
	/** Once a size fits, two more tries bring it closer to the minimum. */
	let left = 16;
	while (left-- > 0 && tooFew < maxPixels) {
		let next = pixels * (aim / bytes) ** (1 / rate);
		if (!(next > tooFew && next < tooMany)) next = tooMany === Infinity ? tooFew * 2 : Math.sqrt(tooFew * tooMany);
		next = Math.min(next, maxPixels);
		const scale = Math.sqrt(next / whole);
		const [width, height] = [start.width, start.height].map((side) => Math.max(1, Math.round(side * scale))) as [number, number];
		const file = await encode(width, height);
		rate = Math.min(1.2, Math.max(0.3, Math.log(file.size / bytes) / Math.log(next / pixels) || rate));
		[pixels, bytes] = [next, file.size];
		if (bytes < min) tooFew = pixels;
		else tooMany = pixels;
		const fits = bytes >= min && bytes <= max;
		if (fits && !best.fits) left = 2;
		if (fits || (bytes < min && !best.fits)) best = { file, width, height, fits };
		if (fits && bytes < min * 1.1) break;
	}
	return best;
}
