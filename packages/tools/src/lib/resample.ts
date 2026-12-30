function gcd(a: number, b: number): number {
	return b ? gcd(b, a % b) : a;
}

/**
 * Streaming windowed-sinc resampler for music, where linear interpolation (Resampler in merge.ts) would dull and
 * alias the top end. Positions are exact integer ratios, so chunk sizes never add up to timing drift, and each
 * distinct offset between input and output samples gets its own exact filter.
 */
export class SincResampler {
	readonly #up: number;
	readonly #down: number;
	readonly #cutoff: number;
	readonly #radius: number;
	readonly #filters: Float32Array[] = [];
	#history: Float32Array[] = [];
	#consumed = 0;
	#produced = 0;

	/** Fewer `crossings` make the filter shorter: quicker, and less sharp at the very top. */
	constructor(from: number, to: number, crossings = 16) {
		const common = gcd(from, to);
		this.#up = to / common;
		this.#down = from / common;
		// When slowing the rate down, filter out what the new rate can't hold.
		this.#cutoff = Math.min(1, to / from);
		this.#radius = Math.ceil(crossings / this.#cutoff);
	}

	#filter(phase: number): Float32Array {
		const known = this.#filters[phase];
		if (known) return known;
		const taps = new Float32Array(2 * this.#radius);
		let sum = 0;
		for (let k = 0; k < taps.length; k++) {
			const distance = k - this.#radius + 1 - phase / this.#up;
			const x = Math.PI * this.#cutoff * distance;
			const weight = (x === 0 ? 1 : Math.sin(x) / x) * (0.5 + 0.5 * Math.cos((Math.PI * distance) / this.#radius));
			taps[k] = weight;
			sum += weight;
		}
		for (let k = 0; k < taps.length; k++) taps[k] = taps[k]! / sum;
		return (this.#filters[phase] = taps);
	}

	/** Resampled planes for the next chunk of input, one filter length behind it. */
	push(planes: Float32Array[]): Float32Array[] {
		if (this.#up === this.#down) return planes;
		const radius = this.#radius;
		const count = planes[0]?.length ?? 0;
		const joined = planes.map((plane, c) => {
			const history = this.#history[c] ?? new Float32Array(radius);
			const all = new Float32Array(history.length + count);
			all.set(history);
			all.set(plane, history.length);
			return all;
		});
		const length = joined[0]?.length ?? 0;
		// Source position of joined[0]; the stream starts after `radius` samples of silence.
		const origin = this.#consumed + count - length;
		this.#consumed += count;
		const end = Math.max(this.#produced, Math.ceil(((this.#consumed - radius) * this.#up) / this.#down));
		const out = joined.map((plane) => {
			const result = new Float32Array(end - this.#produced);
			for (let i = 0; i < result.length; i++) {
				const position = (this.#produced + i) * this.#down;
				const base = Math.floor(position / this.#up);
				const taps = this.#filter(position - base * this.#up);
				const first = base - radius + 1 - origin;
				let value = 0;
				for (let k = 0; k < taps.length; k++) value += taps[k]! * plane[first + k]!;
				result[i] = value;
			}
			return result;
		});
		this.#produced = end;
		const keep = Math.floor((end * this.#down) / this.#up) - radius + 1;
		this.#history = joined.map((plane) => plane.slice(Math.max(0, keep - origin)));
		return out;
	}

	/** The samples still inside the filter, once the input has ended. */
	flush(): Float32Array[] {
		if (this.#up === this.#down || !this.#history.length) return [];
		const total = Math.floor((this.#consumed * this.#up) / this.#down);
		const left = total - this.#produced;
		return this.push(this.#history.map(() => new Float32Array(this.#radius))).map((plane) => plane.subarray(0, left));
	}
}
