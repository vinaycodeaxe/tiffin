/** Music under (or instead of) a video's own sound: stereo track reader, loop, fades and limiter. */
import { ToolError } from '@tiffin/core';
import type { InputAudioTrack } from 'mediabunny';
import { envelope, planarSample, samplePlanes, type Mediabunny } from './media';
import { audibleMusic, type MusicSettings } from './music-settings';
import { SincResampler } from './resample';
import { throwIfAborted } from './util';

/** Any channel layout as stereo, keeping the dialogue in a surround track's centre channel. */
export function stereo(planes: Float32Array[]): [Float32Array, Float32Array] {
	const count = planes.length;
	const left = planes[0]!;
	const right = planes[1] ?? left;
	if (count <= 2) return [left, right];
	const pairs = count === 4 ? 2 : count >= 6 ? 4 : 3;
	const centre = count === 4 ? undefined : planes[2];
	return [left, right].map((side, c) => {
		const out = side.slice();
		const add = (plane: Float32Array) => {
			for (let i = 0; i < out.length; i++) out[i] = out[i]! + Math.SQRT1_2 * plane[i]!;
		};
		if (centre) add(centre);
		for (let i = pairs + c; i < count; i += 2) add(planes[i]!);
		return out;
	}) as [Float32Array, Float32Array];
}

const none = () => [new Float32Array(0), new Float32Array(0)];

/** One track as a continuous stereo stream at `rate`, starting `start` seconds in. Gaps become silence. */
export class SoundReader {
	readonly #chunks: AsyncGenerator<Float32Array[]>;
	#held: Float32Array[] = none();
	#done = false;

	constructor(M: Mediabunny, track: InputAudioTrack, start: number, rate: number, signal: AbortSignal) {
		this.#chunks = this.#decode(M, track, start, rate, signal);
	}

	async *#decode(M: Mediabunny, track: InputAudioTrack, start: number, rate: number, signal: AbortSignal) {
		let resampler: SincResampler | undefined;
		let source = 0;
		let next = 0;
		for await (const sample of new M.AudioSampleSink(track).samples(start)) {
			try {
				throwIfAborted(signal);
				if (!resampler) {
					source = sample.sampleRate;
					resampler = new SincResampler(source, rate);
				} else if (sample.sampleRate !== source) throw new ToolError('The sound changes sample rate partway through.', 'Convert it to WAV first, then try again.');
				// Containers round timestamps to the millisecond: only a longer step is a real gap or overlap.
				const first = Math.round((sample.timestamp - start) * source);
				const slack = next ? source * 0.003 : 0;
				while (first - next > slack) {
					const count = Math.min(first - next, source);
					yield resampler.push([new Float32Array(count), new Float32Array(count)]);
					next += count;
				}
				const skip = next - first > slack ? next - first : 0;
				if (skip >= sample.numberOfFrames) continue;
				const planes = stereo(samplePlanes(sample)).map((p) => p.subarray(skip));
				next += planes[0]!.length;
				yield resampler.push(planes);
			} finally {
				sample.close();
			}
		}
		if (resampler) yield resampler.flush();
	}

	/** The next `frames` frames. Shorter only when the track has ended. */
	async read(frames: number): Promise<Float32Array[]> {
		const parts = [this.#held];
		let count = this.#held[0]!.length;
		while (count < frames && !this.#done) {
			const { value, done } = await this.#chunks.next();
			if (done) this.#done = true;
			else if (value[0]?.length) {
				parts.push(value);
				count += value[0].length;
			}
		}
		const out = [0, 1].map((c) => {
			const all = new Float32Array(count);
			let at = 0;
			for (const part of parts) {
				all.set(part[c]!, at);
				at += part[c]!.length;
			}
			return all;
		});
		this.#held = out.map((plane) => plane.subarray(frames));
		return out.map((plane) => plane.subarray(0, frames));
	}

	async close(): Promise<void> {
		await this.#chunks.return(undefined);
	}
}

/** Seconds of fade on each side of the point where a loop starts again, to hide the click. */
const SEAM = 0.005;

/** Keeps peaks under the ceiling by turning loud moments down just before they arrive. Quieter sound is untouched. */
export class Limiter {
	readonly #block: number;
	readonly #release: number;
	#waiting: Float32Array[] | null = null;
	#need = 1;
	#gain = 1;

	constructor(
		rate: number,
		private readonly ceiling = 0.97
	) {
		this.#block = Math.round(rate / 200);
		this.#release = 1 / 40;
	}

	#emit(next: number): Float32Array[] {
		const planes = this.#waiting!;
		const from = this.#gain;
		const to = Math.min(this.#need, next, from + this.#release);
		this.#gain = to;
		if (from === 1 && to === 1) return planes;
		const count = planes[0]!.length;
		return planes.map((plane) => plane.map((v, i) => v * (from + ((to - from) * (i + 1)) / count)));
	}

	#push(planes: Float32Array[]): Float32Array[] | null {
		let peak = 0;
		for (const plane of planes) for (const v of plane) peak = Math.max(peak, Math.abs(v));
		const need = peak > this.ceiling ? this.ceiling / peak : 1;
		// The first block has nothing before it to fade from.
		if (!this.#waiting) this.#gain = need;
		const out = this.#waiting && this.#emit(need);
		this.#waiting = planes;
		this.#need = need;
		return out;
	}

	/** Delays by one 5 ms block. `planes` can be any length; the blocks restart with each call. */
	*push(planes: Float32Array[]): Generator<Float32Array[]> {
		for (let at = 0; at < planes[0]!.length; at += this.#block) {
			const out = this.#push(planes.map((p) => p.slice(at, at + this.#block)));
			if (out) yield out;
		}
	}

	*flush(): Generator<Float32Array[]> {
		if (this.#waiting) yield this.#emit(1);
		this.#waiting = null;
	}
}

export interface MixSource {
	track: InputAudioTrack;
	/** Where the file's timeline starts, and how long the track plays from there. */
	start: number;
	seconds: number;
}

/**
 * The new soundtrack in blocks of up to half a second: exactly `duration` seconds of stereo at `rate`,
 * padded with silence where nothing plays.
 */
export async function* soundtrack(
	M: Mediabunny,
	o: { original?: MixSource | null; music: MixSource; settings: MusicSettings; duration: number; rate: number; signal: AbortSignal }
): AsyncGenerator<Float32Array[]> {
	const { music, settings: s, duration, rate, signal } = o;
	const total = Math.round(duration * rate);
	const enters = Math.round(s.at * rate);
	const length = audibleMusic(s, duration, music.seconds);
	const leaves = enters + Math.round(length * rate);
	const own = s.mode === 'mix' && o.original ? new SoundReader(M, o.original.track, o.original.start, rate, signal) : null;
	const open = () => new SoundReader(M, music.track, music.start + s.from, rate, signal);
	let song: SoundReader | null = null;
	let played = 0;
	let laps = 0;
	const limiter = new Limiter(rate);

	const lap = Math.round((music.seconds - s.from) * rate);

	/** Adds music to `out` from `offset` on, starting the track again as often as it takes. */
	async function addMusic(out: Float32Array[], offset: number, count: number, position: number) {
		for (let done = 0; done < count;) {
			song ??= open();
			const planes = await song.read(Math.min(count - done, lap - played));
			const got = planes[0]!.length;
			for (let i = 0; i < got; i++) {
				let gain = envelope((position + done + i) / rate, length, s.fadeIn, s.fadeOut, s.music / 100);
				if (s.loop) {
					const after = laps ? (played + i) / rate / SEAM : 1;
					gain *= Math.min(1, after, (lap - played - i) / rate / SEAM);
				}
				for (let c = 0; c < 2; c++) out[c]![offset + done + i] = out[c]![offset + done + i]! + planes[c]![i]! * gain;
			}
			played += got;
			done += got;
			if (done === count) return;
			// A track that decodes to nothing would start again forever.
			if (!s.loop || !played) return;
			await song.close();
			song = null;
			played = 0;
			laps++;
		}
	}

	try {
		for (let at = 0; at < total;) {
			throwIfAborted(signal);
			const count = Math.min(Math.floor(rate / 2), total - at);
			const out = [new Float32Array(count), new Float32Array(count)];
			if (own) {
				const planes = await own.read(count);
				const gain = s.original / 100;
				for (let c = 0; c < 2; c++) for (let i = 0; i < planes[c]!.length; i++) out[c]![i] = planes[c]![i]! * gain;
			}
			const from = Math.max(at, enters);
			const to = Math.min(at + count, leaves);
			if (to > from) await addMusic(out, from - at, to - from, from - enters);
			yield* limiter.push(out);
			at += count;
		}
		yield* limiter.flush();
	} finally {
		await own?.close();
		await (song as SoundReader | null)?.close();
	}
}

/** Sends planar sound to an encoder in blocks of the size it likes best, on one continuous clock. */
export class SoundWriter {
	#waiting: Float32Array[] = none();
	#written = 0;

	constructor(
		private readonly M: Mediabunny,
		private readonly target: { add(sample: InstanceType<Mediabunny['AudioSample']>): Promise<void>; close(): void },
		private readonly rate: number,
		private readonly blockSize: (first: boolean) => number
	) {}

	get seconds(): number {
		return this.#written / this.rate;
	}

	async #send(planes: Float32Array[]) {
		const sample = planarSample(this.M, planes, this.rate, this.#written / this.rate);
		try {
			await this.target.add(sample);
		} finally {
			sample.close();
		}
		this.#written += planes[0]!.length;
	}

	async write(planes: Float32Array[]): Promise<void> {
		const held = this.#waiting[0]!.length;
		const all = planes.map((plane, c) => {
			const joined = new Float32Array(held + plane.length);
			joined.set(this.#waiting[c]!);
			joined.set(plane, held);
			return joined;
		});
		let at = 0;
		for (;;) {
			const size = this.blockSize(this.#written === 0);
			if (all[0]!.length - at < size) break;
			await this.#send(all.map((p) => p.subarray(at, at + size)));
			at += size;
		}
		this.#waiting = all.map((p) => p.subarray(at));
	}

	async finish(): Promise<void> {
		if (this.#waiting[0]!.length) await this.#send(this.#waiting);
		this.target.close();
	}
}
