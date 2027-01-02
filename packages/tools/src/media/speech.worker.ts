/// <reference lib="webworker" />
// Reads the sound of a recording and finds the speech in it (Silero VAD), ahead of the model that writes it down.
import type { TFile } from '@tiffin/core';
import type { AudioSample } from 'mediabunny';
import type * as Ort from 'onnxruntime-web';
import { newVideoSize, openMedia, samplePlanes } from '../lib/media';
import { startOrt } from '../lib/ort';
import { Pause } from '../lib/pause';
import { SincResampler } from '../lib/resample';
import { cutSpeech, expectSpeech, hearSpeech, lengthOf, PLACE_LENGTH, placesIn, SPEECH_FRAME, SPEECH_RATE, speechIn, speechWindows, type Ear, type Place, type Window } from '../lib/speech';
import { answerCalls, tell } from '../lib/worker-calls';

export interface FindSpeech {
	file: TFile;
	/** Its sound at SPEECH_RATE, one channel, if this browser can only decode it on the page. */
	sound?: Float32Array;
	engine: Uint8Array;
	glue: string;
	finder: Uint8Array;
	/** Goes on after this window. */
	from?: Mark;
	/** Says when to pause (leaving.ts). */
	pausing?: Int32Array;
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
	/** Where another reader can go on after it. */
	mark: Mark;
}

/** What it takes to go on after a window so that all later ones come out as if nobody had stopped. Plain data, as in JSON. */
export interface Mark {
	/** Everything up to this second is done, and so many seconds of speech that was. */
	done: number;
	found: number;
	/** Reading goes on with this block of the recording. What the finder remembered then, and whether somebody was speaking. */
	block: number;
	memory: number[];
	ear?: Ear;
	/** Something from a moment before that block. Not if the sound was decoded on the page. */
	sample?: Placed;
}

/** When a sample of the track is played, and how many others come before it, silence in gaps included. */
interface Placed {
	time: number;
	position: number;
	rate: number;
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
async function* samples({ M, input }: Media, length: number, from = -Infinity): AsyncGenerator<AudioSample> {
	const track = (await input.getPrimaryAudioTrack())!;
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

/** So many seconds before a mark, a decoder starts to warm up, and the two rates can meet. */
const RUN_UP = 2;

/** A recording's sound at SPEECH_RATE in small pieces, with silence where it has gaps, or what comes after a mark. */
async function* readSound(media: Media, length: number, placed: Placed[], mark?: Mark): AsyncGenerator<Float32Array> {
	let resampler: SincResampler | undefined;
	/** Where the next sample belongs, counted at the track's rate. */
	let { position, rate } = mark?.sample ?? { position: 0, rate: 0 };
	/** Samples of the result that come before the mark. */
	let known = 0;
	const fresh = (sound: Float32Array = new Float32Array()) => {
		const out = sound.subarray(Math.min(known, sound.length));
		known -= sound.length - out.length;
		return out;
	};
	const push = (sound: Float32Array) => {
		if (!resampler) {
			// At every full second both rates meet, so from there on it's the same as without a stop.
			const early = Math.min(sound.length, (rate - (position % rate)) % rate);
			position += early;
			sound = sound.subarray(early);
			if (!sound.length) return sound;
			resampler = new SincResampler(rate, SPEECH_RATE, 8);
			known = Math.max(0, (mark?.block ?? 0) * BLOCK - (position / rate) * SPEECH_RATE);
		}
		position += sound.length;
		return fresh(resampler.push([sound])[0]);
	};
	let from = mark?.sample?.time;
	for await (const sample of samples(media, length, from === undefined ? from : from - 1)) {
		const { timestamp, sampleRate } = sample;
		if (from !== undefined) {
			if (timestamp < from - 0.001) {
				sample.close();
				continue;
			}
			position += Math.round((timestamp - from) * rate);
			from = undefined;
		}
		if (sampleRate !== rate) {
			if (resampler) yield fresh(resampler.flush()[0]);
			position = Math.round((position / (rate || 1)) * sampleRate);
			rate = sampleRate;
			if (resampler) resampler = new SincResampler(rate, SPEECH_RATE, 8);
		}
		const sound = toMono(samplePlanes(sample));
		const start = Math.round(timestamp * rate);
		sample.close();
		// Many files round their times to a thousandth of a second.
		for (let gap = start - position; gap > rate / 20; gap = start - position) yield push(new Float32Array(Math.min(gap, rate)));
		const early = position - start > (position ? rate / 20 : 0) ? position - start : 0;
		if (early >= sound.length) continue;
		if (!early && timestamp - (placed.at(-1)?.time ?? -Infinity) >= 1) placed.push({ time: timestamp, position, rate });
		yield push(sound.subarray(early));
	}
	yield fresh(resampler?.flush()[0]);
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

/** Numbers that the finder passes on from one frame to the next. */
const STATE = 2 * 128;

/** Says for each frame of a recording how likely somebody speaks. It remembers what came before. */
class SpeechFinder {
	#state: Ort.Tensor;
	readonly #rate: Ort.Tensor;
	readonly #heard = new Float32Array(CONTEXT + SPEECH_FRAME);

	constructor(
		private readonly ort: typeof Ort,
		private readonly session: Ort.InferenceSession,
		private readonly pause: Pause,
		memory: number[] = new Array<number>(STATE + CONTEXT).fill(0)
	) {
		this.#state = new ort.Tensor('float32', Float32Array.from(memory.slice(0, STATE)), [2, 1, 128]);
		this.#heard.set(memory.slice(STATE), SPEECH_FRAME);
		this.#rate = new ort.Tensor('int64', BigInt64Array.from([BigInt(SPEECH_RATE)]), []);
	}

	get memory(): number[] {
		return [...(this.#state.data as Float32Array), ...this.#heard.subarray(SPEECH_FRAME)];
	}

	async score(sound: Float32Array): Promise<number[]> {
		const scores: number[] = [];
		for (let at = 0; at < sound.length; at += SPEECH_FRAME) {
			if (this.pause.on) await this.pause.over();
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

async function find(sound: AsyncIterable<Float32Array>, length: number, finder: SpeechFinder, places: Place[], placed: Placed[], from?: Mark) {
	/** The recording in blocks of 16-bit numbers, as long as windows can still need them. */
	const blocks = new Map<number, Int16Array>();
	/** How it was at the start of each block. */
	const starts = new Map<number, Pick<Mark, 'memory' | 'ear'>>([[from?.block ?? 0, { memory: finder.memory, ear: from?.ear }]]);
	const scores: number[] = new Array<number>(((from?.block ?? 0) * BLOCK) / SPEECH_FRAME).fill(0);
	/** Speech that is done. */
	const before = { start: 0, end: from?.found ?? 0 };
	let found = before.end;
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
	const markAfter = ({ parts }: Window): Mark => {
		const done = parts.at(-1)!.end;
		const block = Math.floor((done * SPEECH_RATE) / BLOCK);
		const sample = placed.findLast(({ position, rate }) => position / rate <= (block * BLOCK) / SPEECH_RATE - RUN_UP);
		found += lengthOf(parts);
		return { done, found, block, ...starts.get(block)!, sample };
	};
	const use = async (last: boolean) => {
		const number = (scores.length * SPEECH_FRAME) / BLOCK;
		blocks.set(number, Int16Array.from(block.subarray(0, filled), (value) => Math.max(-1, Math.min(1, value)) * 32767));
		if (filled) scores.push(...(await finder.score(block.subarray(0, filled))));
		const heard = hearSpeech(scores, from?.ear);
		starts.set(number + 1, { memory: finder.memory, ear: heard.ear });
		const parts = cutSpeech(heard.parts, scores, from?.done);
		const windows = speechWindows(parts);
		// More speech can still go into the last one.
		const ready = last ? windows.length : windows.length - 1;
		for (; sent < ready; sent++) pieces.push({ window: windows[sent]!, sound: cut(windows[sent]!), mark: markAfter(windows[sent]!) });
		const needed = windows[sent]?.parts[0]!.start ?? Infinity;
		for (const old of blocks.keys()) if (old < number && (old + 1) * BLOCK < needed * SPEECH_RATE) blocks.delete(old);
		const read = last ? length : Math.min(length, (scores.length * SPEECH_FRAME) / SPEECH_RATE);
		const open = (pieces[0]?.window ?? windows[sent])?.parts[0]!.start ?? read;
		const all = [before, ...parts];
		tell({ read, open, found: lengthOf(all), speech: expectSpeech(all, places, read, length), length } satisfies Reading);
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
	async open({ file, sound, engine, glue, finder, from, pausing }: FindSpeech): Promise<boolean> {
		const media = sound ? null : await openMedia(file).catch(() => null);
		const track = await media?.input.getPrimaryAudioTrack();
		// Nobody speaks in a silent film.
		if (media && !track) return (finished = true);
		if (!sound && !(await track?.canDecode())) return false;
		const ort = await startOrt(engine, glue, 1);
		const session = await ort.InferenceSession.create(finder, { executionProviders: ['wasm'] });
		const length = sound ? sound.length / SPEECH_RATE : await media!.input.computeDuration();
		const placed: Placed[] = [];
		const all = sound ? (async function* () { yield sound.subarray((from?.block ?? 0) * BLOCK); })() : readSound(media!, length, placed, from);
		const soundAt = sound ? async (at: number) => sound.slice(at * SPEECH_RATE, (at + PLACE_LENGTH) * SPEECH_RATE) : (at: number) => soundOf(media!, at);
		const finderFor = (memory?: number[]) => new SpeechFinder(ort, session, new Pause(pausing), memory);
		void listenIn(soundAt, length, finderFor)
			.catch(() => [])
			.then((places) => find(all, length, finderFor(from?.memory), places, placed, from))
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
