/** Joining clips end to end: output frame size and a drift-free resampler for their audio. */

/** Even output size: the first video's (or its short side scaled to `short`), never upscaled. */
export function mergeSize(first: { width: number; height: number }, short?: number): { width: number; height: number } {
	const k = short ? Math.min(1, short / Math.min(first.width, first.height)) : 1;
	const even = (v: number) => Math.max(2, Math.round((v * k) / 2) * 2);
	return { width: even(first.width), height: even(first.height) };
}

/** Pick `channels` planes from the input: mono is duplicated, extra channels are dropped. */
export function toChannels(planes: Float32Array[], channels: number): Float32Array[] {
	return Array.from({ length: channels }, (_, c) => planes[Math.min(c, planes.length - 1)] ?? new Float32Array(0));
}

/**
 * Resample one input stream chunk by chunk with linear interpolation. Positions are counted from the start of
 * the stream in exact integer ratios, so chunk sizes never add up to timing drift; each chunk's last sample is
 * held back until the next arrives, so interpolation across chunk boundaries uses real neighbours.
 */
export class Resampler {
	private consumed = 0;
	private produced = 0;
	private last: number[] = [];

	constructor(
		private from: number,
		private to: number
	) {}

	/** Resampled planes for the next chunk of input. */
	push(planes: Float32Array[]): Float32Array[] {
		const n = planes[0]?.length ?? 0;
		if (this.from === this.to) {
			this.consumed += n;
			this.produced += n;
			return planes;
		}
		// Every output sample whose neighbours on both sides have arrived.
		const end = Math.ceil(((this.consumed + n - 1) * this.to) / this.from);
		const count = Math.max(0, end - this.produced);
		const out = planes.map((p, c) => {
			const o = new Float32Array(count);
			const prev = this.last[c] ?? p[0] ?? 0;
			for (let j = 0; j < count; j++) {
				// Position in this chunk; -1 is the previous chunk's last sample.
				const x = ((this.produced + j) * this.from) / this.to - this.consumed;
				const i = Math.floor(x);
				const a = i < 0 ? prev : p[i]!;
				const b = p[i + 1] ?? a;
				o[j] = a + (b - a) * (x - i);
			}
			return o;
		});
		this.last = planes.map((p, c) => p[n - 1] ?? this.last[c] ?? 0);
		this.consumed += n;
		this.produced += count;
		return out;
	}

	/** The last few output samples, once the input has ended. */
	flush(): Float32Array[] {
		if (this.from === this.to) return [];
		const count = Math.max(0, Math.floor((this.consumed * this.to) / this.from) - this.produced);
		this.produced += count;
		return this.last.map((v) => new Float32Array(count).fill(v));
	}
}
