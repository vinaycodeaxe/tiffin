/// <reference lib="webworker" />
// Reads the sound of a recording and finds the speech in it (Silero VAD), ahead of the model that writes it down.
import type { TFile } from '@tiffin/core';
import type { AudioSample } from 'mediabunny';
import type * as Ort from 'onnxruntime-web';
import { newVideoSize, openMedia, samplePlanes } from '../lib/media';
import { startOrt } from '../lib/ort';
import { SincResampler } from '../lib/resample';
import { expectSpeech, lengthOf, PLACE_LENGTH, placesIn, SPEECH_FRAME, SPEECH_RATE, speechIn, speechParts, speechWindows, type Place, type Window } from '../lib/speech';
import { answerCalls, tell } from '../lib/worker-calls';

export interface FindSpeech {
	file: TFile;
	/** Its sound at SPEECH_RATE, one channel, if this browser can only decode it on the page. */
	sound?: Float32Array;
	engine: Uint8Array;
	glue: string;
	finder: Uint8Array;
}

/** Where the reader is, in seconds. */
export interface Reading {
	read: number;
	/** Nobody has fetched the speech from here on. */
	open: number;
	/** How much speech there is in what's read, and in all of it as far as that is known. */
	found: number;
	speech: number;
	/** How long the recording is. */
	length: number;
}

/** A window and its sound, as 16-bit numbers at SPEECH_RATE. */
export interface Piece {
	window: Window;
	sound: Blob;
}

type Media = Awaited<ReturnType<typeof openMedia>>;

/** One channel. In a film with five or more, people speak from the middle one. */
function toMono(planes: Float32Array[]): Float32Array {
	if (planes.length === 1) return planes[0]!;
	const [left, right, middle] = planes as [Float32Array, Float32Array, Float32Array?];
	const side = planes.length < 5 ? 0.5 : 0.35;
	return left.map((value, i) => (value + right[i]!) * side + (planes.length < 5 ? 0 : middle![i]!));
}

/** Damaged places to get over. With more of them, there's something else wrong, such as a file that has been moved. */
const DAMAGES = 100;

/** All of a track that can be decoded. A damaged place ends the browser's decoder, so a new one goes on a second later. */
async function* samples({ M, input }: Media, length: number): AsyncGenerator<AudioSample> {
	const track = (await input.getPrimaryAudioTrack())!;
	let from = -Infinity;
	for (let damages = 0; ; ) {
		try {
			for await (const sample of new M.AudioSampleSink(track).samples(from)) {
				from = sample.timestamp + sample.duration;
				yield sample;
			}
			return;
		} catch (error) {
			from = Math.max(0, from) + 1;
			if (++damages > DAMAGES) throw error;
			if (from >= length) return;
		}
	}
}

/** A recording's sound at SPEECH_RATE in small pieces, with silence where it has gaps. */
async function* readSound(media: Media, length: number): AsyncGenerator<Float32Array> {
	let rate = 0;
	let resampler: SincResampler | undefined;
	/** Where the next sample belongs, counted at the track's rate. */
	let position = 0;
	const push = (sound: Float32Array) => resampler!.push([sound])[0]!;
	for await (const sample of samples(media, length)) {
		if (sample.sampleRate !== rate) {
			if (resampler) yield resampler.flush()[0] ?? new Float32Array();
			position = Math.round((position / (rate || 1)) * sample.sampleRate);
			rate = sample.sampleRate;
			resampler = new SincResampler(rate, SPEECH_RATE, 8);
		}
		const sound = toMono(samplePlanes(sample));
		const start = Math.round(sample.timestamp * rate);
		sample.close();
		// Many files round their times to a thousandth of a second.
		for (let gap = start - position; gap > rate / 20; gap = start - position) {
			const silence = Math.min(gap, rate);
			yield push(new Float32Array(silence));
			position += silence;
		}
		const early = position - start > (position ? rate / 20 : 0) ? position - start : 0;
		if (early >= sound.length) continue;
		yield push(sound.subarray(early));
		position += sound.length - early;
	}
	yield resampler?.flush()[0] ?? new Float32Array();
}

/** A few seconds of a recording. */
async function soundOf({ M, input }: Media, at: number): Promise<Float32Array> {
	const track = (await input.getPrimaryAudioTrack())!;
	const out: Float32Array[] = [];
	let resampler: SincResampler | undefined;
	for await (const sample of new M.AudioSampleSink(track).samples(at, at + PLACE_LENGTH)) {
		resampler ??= new SincResampler(sample.sampleRate, SPEECH_RATE, 8);
		out.push(resampler.push([toMono(samplePlanes(sample))])[0]!);
		sample.close();
	}
	const all = new Float32Array(out.reduce((n, part) => n + part.length, 0));
	let end = 0;
	for (const part of out) {
		all.set(part, end);
		end += part.length;
	}
	return all;
}

/** The finder also wants the end of the frame before. */
const CONTEXT = 64;

/** Says for each frame of a recording how likely somebody speaks. It remembers what came before. */
class SpeechFinder {
	#state: Ort.Tensor;
	readonly #rate: Ort.Tensor;
	readonly #heard = new Float32Array(CONTEXT + SPEECH_FRAME);

	constructor(
		private readonly ort: typeof Ort,
		private readonly session: Ort.InferenceSession
	) {
		this.#state = new ort.Tensor('float32', new Float32Array(2 * 128), [2, 1, 128]);
		this.#rate = new ort.Tensor('int64', BigInt64Array.from([BigInt(SPEECH_RATE)]), []);
	}

	async score(sound: Float32Array): Promise<number[]> {
		const scores: number[] = [];
		for (let at = 0; at < sound.length; at += SPEECH_FRAME) {
			this.#heard.copyWithin(0, SPEECH_FRAME);
			this.#heard.fill(0, CONTEXT).set(sound.subarray(at, at + SPEECH_FRAME), CONTEXT);
			const input = new this.ort.Tensor('float32', this.#heard, [1, this.#heard.length]);
			const { output, stateN } = await this.session.run({ input, state: this.#state, sr: this.#rate });
			this.#state = stateN!;
			scores.push((output!.data as Float32Array)[0]!);
		}
		return scores;
	}
}

/** Samples that are scored and kept together, about a minute. */
const BLOCK = 2048 * SPEECH_FRAME;

/** What's found and not fetched yet. */
const pieces: Piece[] = [];
let finished = false;
let failure: unknown;
let wake = () => {};

/** How long listening into the recording may take, as a share of its length. Reading all of it takes about a hundredth. */
const LISTENING_IN = 0.0003;

/** Listens into a few places all over the recording, to know how much of it is speech long before it's read. */
async function listenIn(soundAt: (start: number) => Promise<Float32Array>, length: number, finder: () => SpeechFinder): Promise<Place[]> {
	const places: Place[] = [];
	const start = performance.now();
	for (const at of placesIn(length)) {
		if (performance.now() - start > length * LISTENING_IN * 1000) break;
		places.push({ at, speech: speechIn(await finder().score(await soundAt(at))) });
	}
	return places;
}

async function find(sound: AsyncIterable<Float32Array>, length: number, finder: SpeechFinder, places: Place[]) {
	/** The recording in blocks of 16-bit numbers, as long as windows can still need them. */
	const blocks = new Map<number, Int16Array>();
	const scores: number[] = [];
	let block = new Float32Array(BLOCK);
	let filled = 0;
	let sent = 0;

	const cut = ({ parts, length }: Window) => {
		const out = new Int16Array(Math.ceil(length * SPEECH_RATE));
		for (const { start, end, at } of parts) {
			const to = Math.round(at * SPEECH_RATE);
			const from = Math.round(start * SPEECH_RATE);
			const count = Math.min(Math.round((end - start) * SPEECH_RATE), out.length - to);
			for (let i = 0; i < count; ) {
				const [number, offset] = [Math.floor((from + i) / BLOCK), (from + i) % BLOCK];
				const part = blocks.get(number)?.subarray(offset, offset + count - i);
				if (!part?.length) break;
				out.set(part, to + i);
				i += part.length;
			}
		}
		return new Blob([out]);
	};
	const use = async (last: boolean) => {
		const number = (scores.length * SPEECH_FRAME) / BLOCK;
		blocks.set(number, Int16Array.from(block.subarray(0, filled), (value) => Math.max(-1, Math.min(1, value)) * 32767));
		if (filled) scores.push(...(await finder.score(block.subarray(0, filled))));
		const parts = speechParts(scores);
		const windows = speechWindows(parts);
		// More speech can still go into the last one.
		const ready = last ? windows.length : windows.length - 1;
		for (; sent < ready; sent++) pieces.push({ window: windows[sent]!, sound: cut(windows[sent]!) });
		const needed = windows[sent]?.parts[0]!.start ?? Infinity;
		for (const old of blocks.keys()) if (old < number && (old + 1) * BLOCK < needed * SPEECH_RATE) blocks.delete(old);
		const read = last ? length : Math.min(length, (scores.length * SPEECH_FRAME) / SPEECH_RATE);
		const open = (pieces[0]?.window ?? windows[sent])?.parts[0]!.start ?? read;
		tell({ read, open, found: lengthOf(parts), speech: expectSpeech(parts, places, read, length), length } satisfies Reading);
		wake();
		block = new Float32Array(BLOCK);
		filled = 0;
	};
	for await (let part of sound) {
		while (part.length) {
			const some = part.subarray(0, BLOCK - filled);
			block.set(some, filled);
			filled += some.length;
			part = part.subarray(some.length);
			if (filled === BLOCK) await use(false);
		}
	}
	await use(true);
}

answerCalls({
	newVideoSize,
	/** Starts to read. False when this browser can only decode the sound on the page. */
	async open({ file, sound, engine, glue, finder }: FindSpeech): Promise<boolean> {
		const media = sound ? null : await openMedia(file).catch(() => null);
		const track = await media?.input.getPrimaryAudioTrack();
		// Nobody speaks in a silent film.
		if (media && !track) return (finished = true);
		if (!sound && !(await track?.canDecode())) return false;
		const ort = await startOrt(engine, glue, 1);
		const session = await ort.InferenceSession.create(finder, { executionProviders: ['wasm'] });
		const length = sound ? sound.length / SPEECH_RATE : await media!.input.computeDuration();
		const all = sound ? (async function* () { yield sound; })() : readSound(media!, length);
		const soundAt = sound ? async (at: number) => sound.slice(at * SPEECH_RATE, (at + PLACE_LENGTH) * SPEECH_RATE) : (at: number) => soundOf(media!, at);
		const finderFor = () => new SpeechFinder(ort, session);
		void listenIn(soundAt, length, finderFor)
			.catch(() => [])
			.then((places) => find(all, length, finderFor(), places))
			.catch((error: unknown) => (failure = error))
			.finally(() => {
				finished = true;
				media?.input.dispose();
				wake();
			});
		return true;
	},
	/** The next window with speech, or null after the last. */
	async next(): Promise<Piece | null> {
		while (!pieces.length && !finished) await new Promise<void>((resolve) => (wake = resolve));
		if (!pieces.length && failure) throw failure;
		return pieces.shift() ?? null;
	}
});
