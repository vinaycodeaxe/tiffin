/**
 * Listens to a recording, for a tool on the page. Three workers do it, each ahead of the next: one reads the sound and finds
 * where somebody speaks, one takes that in (the model's encoder), and one writes it down (its decoder).
 */
import { engineOf, phrase, ToolError, type RunContext, type TFile } from '@tiffin/core';
import { pausing, stopOnLeave } from '../lib/leaving';
import type { newVideoSize } from '../lib/media';
import { whereIn } from '../lib/media-time';
import { checkRoom } from '../lib/result-file';
import { doneShare, placeLine, SPEECH_RATE, type Span } from '../lib/speech';
import type { Level } from '../lib/spoken';
import type { Heard, ModelFacts, Task } from '../lib/whisper';
import { WorkerCalls } from '../lib/worker-calls';
import type { Line, OpenHalf, Write, Writing, WrittenLines } from './listen.worker';
import type { FindSpeech, Mark, Piece, Reading } from './speech.worker';

export interface Segment extends Span {
	text: string;
}

/** How likely it is that somebody speaks a language, from 0 to 1. */
export interface Chance {
	code: string;
	chance: number;
}

/** A window that the encoder has taken in. */
interface Taken extends Piece {
	heard: Heard;
}

/** Where another listener can go on. Plain data, as in JSON. */
export interface Rest {
	mark: Mark;
	/** Seconds of speech before it, and how many of them were hard to understand. */
	done: number;
	hard: number;
}

/** With less than this left of a window, in seconds, there are no more words in it. */
const REST = 1;

/** The sound of a file that only the page can decode in this browser, at SPEECH_RATE and in one channel. */
async function decodeOnPage(file: TFile): Promise<Float32Array> {
	const Offline = globalThis.OfflineAudioContext ?? (globalThis as unknown as { webkitOfflineAudioContext: typeof OfflineAudioContext }).webkitOfflineAudioContext;
	try {
		const decoded = await new Offline(1, 1, SPEECH_RATE).decodeAudioData(await file.blob.arrayBuffer());
		const channels = Array.from({ length: decoded.numberOfChannels }, (_, i) => decoded.getChannelData(i));
		return channels[0]!.map((_, i) => channels.reduce((sum, channel) => sum + channel[i]!, 0) / channels.length);
	} catch (cause) {
		throw new ToolError(phrase("Couldn't read the audio in “{name}”.", { name: file.name }), 'Try MP3, M4A, WAV, MP4 or WebM.', { cause });
	}
}

export class Listener {
	readonly #reader: WorkerCalls;
	readonly #encoder: WorkerCalls;
	readonly #decoder: WorkerCalls;
	#forgetRuns = () => {};
	/** Windows that were needed to find out the language, and still have to be written down. */
	#early: Taken[] = [];
	/** Where the windows start that are fetched and not begun. */
	#waiting: number[] = [];
	#reading: Reading = { read: 0, open: 0, found: 0, speech: 0, length: 0 };
	/** Seconds of speech in the windows that are done, and how many of them were hard to understand. */
	#done = 0;
	#hard = 0;
	/** Seconds of the current window that are done, and where in the recording that is. */
	#now: { heard: number; at: number } | undefined;
	#share = 0;
	#level: Level = 'tiny';
	#onWriting: (news: Writing) => void = () => {};

	constructor(private readonly ctx: RunContext) {
		const half = (onNews?: (news: Writing) => void) => new WorkerCalls(new Worker(new URL('./listen.worker.ts', import.meta.url), { type: 'module' }), ctx.signal, onNews);
		this.#encoder = half();
		this.#decoder = half((news) => this.#onWriting(news));
		this.#reader = new WorkerCalls(new Worker(new URL('./speech.worker.ts', import.meta.url), { type: 'module' }), ctx.signal, (news: Reading) => {
			this.#reading = news;
			this.#report();
		});
	}

	stop() {
		this.#forgetRuns();
		for (const worker of [this.#reader, this.#encoder, this.#decoder]) worker.stop();
	}

	/** Fails when a later step that makes a new video of this one, such as with subtitles, will find no room for it. */
	async checkRoom(file: TFile): Promise<void> {
		const video = await this.#reader.ask<Awaited<ReturnType<typeof newVideoSize>>>('newVideoSize', file);
		// Whatever is wrong with the video is for that step to say.
		if (video) await checkRoom(video.bytes, video.ext, this.ctx);
	}

	/** Starts to read, or goes on with the rest, and reads ahead by itself. */
	async read(file: TFile, engine: Uint8Array, finder: Uint8Array, rest?: Rest): Promise<void> {
		this.#done = rest?.done ?? 0;
		this.#hard = rest?.hard ?? 0;
		const start: FindSpeech = { file, engine, glue: this.ctx.assetUrl('/vendor/ort/'), finder, from: rest?.mark, pausing };
		if (await this.#reader.ask<boolean>('open', start)) return;
		const sound = await decodeOnPage(file);
		await this.#reader.ask('open', { ...start, sound } satisfies FindSpeech, [sound.buffer as ArrayBuffer]);
	}

	/** Gets a speech model ready, instead of the one before. */
	async load(level: Level, engine: Uint8Array, encoder: Uint8Array, decoder: Uint8Array, facts: ModelFacts): Promise<void> {
		// In Safari's engine (27.2), several threads damage this model's numbers: every third text or so came out wrong, and none with one.
		const threads = this.ctx.device.threads && engineOf() !== 'webkit';
		const cores = threads ? navigator.hardwareConcurrency || 2 : 1;
		this.#level = level;
		const open = { engine, glue: this.ctx.assetUrl('/vendor/ort/'), pausing };
		const [stop] = await Promise.all([
			this.#encoder.ask<Uint8Array | undefined>('open', { ...open, model: encoder, threads: Math.min(4, Math.max(1, cores - 1)) } satisfies OpenHalf, [encoder.buffer as ArrayBuffer]),
			this.#decoder.ask('open', { ...open, model: decoder, facts, threads: cores < 4 ? 1 : 2 } satisfies OpenHalf, [decoder.buffer as ArrayBuffer])
		]);
		this.#forgetRuns();
		this.#forgetRuns = stopOnLeave(stop);
		this.#early = await Promise.all(this.#early.map((piece) => this.#takeIn(piece)));
	}

	async #takeIn(piece: Piece): Promise<Taken> {
		return { ...piece, heard: await this.#encoder.ask<Heard>('hear', { sound: piece.sound, from: 0 }) };
	}

	async #next(): Promise<Taken | null> {
		const piece = await this.#reader.ask<Piece | null>('next');
		if (!piece) return null;
		this.#waiting.push(piece.window.parts[0]!.start);
		return this.#takeIn(piece);
	}

	/** Whether most of the speech was hard to understand, so that many words are wrong. */
	get hard(): boolean {
		return this.#hard > this.#done / 2;
	}

	/** How likely each language is, the likeliest first. None when nobody speaks. Listens to up to three windows until it's sure. */
	async languages(): Promise<Chance[]> {
		const sums = new Map<string, number>();
		let chances: Chance[] = [];
		for (let i = 0; i < 3 && (chances[0]?.chance ?? 0) <= 0.7; i++) {
			// Another model has taken in the first windows as well.
			const taken = this.#early[i] ?? (await this.#next());
			if (!taken) break;
			this.#early[i] = taken;
			for (const [code, chance] of await this.#decoder.ask<Map<string, number>>('language', taken.heard)) sums.set(code, (sums.get(code) ?? 0) + chance);
			chances = [...sums].map(([code, sum]) => ({ code, chance: sum / (i + 1) })).sort((a, b) => b.chance - a.chance);
		}
		return chances;
	}

	/** Writes down window after window. With each comes where another listener could go on after it. */
	async *write(language: string, task: Task): AsyncGenerator<{ lines: Segment[]; rest: Rest }> {
		let last: Segment[] = [];
		const next = async () => this.#early.shift() ?? this.#next();
		let coming = next();
		for (let taken; (taken = await coming); ) {
			coming = next();
			// It fails when it's asked for, in the next round.
			coming.catch(() => {});
			const { window } = taken;
			this.#waiting.shift();
			const lines: Segment[] = [];
			let from = 0;
			const place = ({ start, end, text }: Line) => ({ ...placeLine(window, from + start, from + end), text });
			this.#onWriting = ({ at, lines: newest }) => {
				this.#now = { heard: from + at, at: placeLine(window, from + at, from + at).start };
				this.#report();
				this.#show([...last, ...lines, ...newest.map(place)]);
			};
			for (let { heard } = taken; ; heard = await this.#encoder.ask<Heard>('hear', { sound: taken.sound, from })) {
				this.#onWriting({ at: 0, lines: [] });
				const written: WrittenLines = await this.#decoder.ask('write', { heard, length: window.length - from, language, task } satisfies Write);
				lines.push(...written.lines.map(place));
				if (written.unsure) this.#hard += written.rest ?? window.length - from;
				// Where the model broke off, it goes on, unless that's the end of the window anyway.
				const rest = written.rest ?? 0;
				if (rest < REST || window.length - from - rest < REST) break;
				from += rest;
			}
			this.#done += window.length;
			this.#now = undefined;
			this.#show([...last, ...lines]);
			last = [...last, ...lines].slice(-3);
			yield { lines, rest: { mark: taken.mark, done: this.#done, hard: this.#hard } };
		}
	}

	#show(lines: Segment[]) {
		if (lines.length) this.ctx.show?.({ kind: 'words', lines: lines.slice(-3).map(({ start, text }) => ({ at: start, text: text.trim() })) });
	}

	#report() {
		const { open, length } = this.#reading;
		if (!length) return;
		this.#share = Math.max(this.#share, doneShare({ ...this.#reading, heard: this.#done + (this.#now?.heard ?? 0) }, this.#level));
		// Everything before this is done, whether somebody speaks there or not.
		const at = this.#now?.at ?? Math.min(open, ...this.#waiting);
		this.ctx.progress(this.#share, whereIn(phrase('Listening'), at, length));
	}
}
