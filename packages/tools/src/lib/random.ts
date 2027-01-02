/** Unbiased random integer in [0, max) from the OS CSPRNG (rejection sampling). */
export function randomInt(max: number): number {
	if (max <= 0 || max > 2 ** 32) throw new RangeError('max out of range');
	const limit = Math.floor(2 ** 32 / max) * max;
	const buf = new Uint32Array(1);
	for (;;) {
		crypto.getRandomValues(buf);
		if (buf[0]! < limit) return buf[0]! % max;
	}
}
