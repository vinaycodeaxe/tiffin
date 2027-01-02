/**
 * OpenAI's Whisper on ONNX Runtime: writes down up to 30 seconds of speech with times, in the spoken language or in
 * English. The model files are the ones that onnx-community publishes.
 */
import type { Engine, Model, Value } from './ort-direct';
import { Pause } from './pause';
import { SPEECH_RATE } from './speech';

const SIZE = 400;
const HOP = 160;
const BINS = SIZE / 2 + 1;
const BANDS = 80;
const FRAMES = 3000;

const angles = Array.from({ length: SIZE }, (_, i) => (2 * Math.PI * i) / SIZE);
const cos = Float64Array.from(angles, Math.cos);
const sin = Float64Array.from(angles, (a) => -Math.sin(a));
const hann = Float64Array.from(cos, (c) => 0.5 - 0.5 * c);

/** One round of a Fourier transform over SIZE values, `radix` at a time; `span` values belong together so far. */
function round([re, im]: Float64Array[], [toRe, toIm]: Float64Array[], radix: number, span: number) {
	const apart = SIZE / radix;
	const turn = SIZE / (span * radix);
	for (let group = 0; group < SIZE; group += span * radix)
		for (let k = 0; k < span; k++)
			for (let r = 0; r < radix; r++) {
				let x = 0;
				let y = 0;
				for (let q = 0; q < radix; q++) {
					const at = group / radix + k + q * apart;
					const w = (q * (k * turn + r * apart)) % SIZE;
					x += re![at]! * cos[w]! - im![at]! * sin[w]!;
					y += re![at]! * sin[w]! + im![at]! * cos[w]!;
				}
				toRe![group + k + r * span] = x;
				toIm![group + k + r * span] = y;
			}
}

const toMel = (hz: number) => (hz < 1000 ? (3 * hz) / 200 : 15 + (27 * Math.log(hz / 1000)) / Math.log(6.4));
const toHz = (mel: number) => (mel < 15 ? (200 * mel) / 3 : 1000 * Math.exp((Math.log(6.4) * (mel - 15)) / 27));

/** How much each frequency counts in each band. */
const bands = Array.from({ length: BANDS }, (_, band) => {
	const [low, middle, high] = [0, 1, 2].map((i) => toHz((toMel(SPEECH_RATE / 2) * (band + i)) / (BANDS + 1))) as [number, number, number];
	const weights = Float64Array.from({ length: BINS }, (_, bin) => {
		const hz = (bin * SPEECH_RATE) / SIZE;
		return (Math.max(0, Math.min((hz - low) / (middle - low), (high - hz) / (high - middle))) * 2) / (high - low);
	});
	const from = weights.findIndex((w) => w > 0);
	return { from, weights: weights.slice(from, weights.findLastIndex((w) => w > 0) + 1) };
});

/** What the model listens to: how loud each of 80 bands is, every hundredth of a second, for 30 seconds. */
export function melBands(sound: Float32Array): Float32Array {
	const length = FRAMES * HOP;
	const half = SIZE / 2;
	const padded = new Float64Array(length + SIZE);
	padded.set(sound.subarray(0, length), half);
	for (let i = 1; i <= half; i++) {
		padded[half - i] = padded[half + i]!;
		padded[half + length - 1 + i] = padded[half + length - 1 - i]!;
	}
	const out = new Float32Array(BANDS * FRAMES);
	const a = [new Float64Array(SIZE), new Float64Array(SIZE)];
	const b = [new Float64Array(SIZE), new Float64Array(SIZE)];
	const power = [new Float64Array(BINS), new Float64Array(BINS)];
	let loudest = -Infinity;
	// Two frames share one transform, as its real and its imaginary part.
	for (let frame = 0; frame < FRAMES; frame += 2) {
		for (const part of [0, 1]) for (let i = 0; i < SIZE; i++) a[part]![i] = padded[(frame + part) * HOP + i]! * hann[i]!;
		round(a, b, 4, 1);
		round(b, a, 10, 4);
		round(a, b, 10, 40);
		const [re, im] = b as [Float64Array, Float64Array];
		for (let k = 0; k < BINS; k++) {
			const mirror = (SIZE - k) % SIZE;
			power[0]![k] = ((re[k]! + re[mirror]!) ** 2 + (im[k]! - im[mirror]!) ** 2) / 4;
			power[1]![k] = ((im[k]! + im[mirror]!) ** 2 + (re[mirror]! - re[k]!) ** 2) / 4;
		}
		for (const part of [0, 1])
			for (const [band, { from, weights }] of bands.entries()) {
				let sum = 0;
				for (let k = 0; k < weights.length; k++) sum += weights[k]! * power[part]![from + k]!;
				const level = Math.log10(Math.max(1e-10, sum));
				out[band * FRAMES + frame + part] = level;
				if (level > loudest) loudest = level;
			}
	}
	return out.map((level) => (Math.max(level, loudest - 8) + 4) / 4);
}

/** What the encoder makes of a window: numbers for the decoder. */
export interface Heard {
	data: Float32Array;
	dims: readonly number[];
}

/** The half that takes in up to 30 seconds of sound at once. It's quicker with several threads. */
export class Encoder {
	private constructor(
		private readonly engine: Engine,
		private readonly model: Model
	) {}

	static load = async (engine: Engine, model: Uint8Array) => new Encoder(engine, await engine.open(model));

	release = () => this.model.release();

	/** When a pause comes in the middle, it begins again after that. */
	async hear(sound: Float32Array, pause = new Pause()): Promise<Heard> {
		const input = this.engine.value('float32', melBands(sound), [1, BANDS, FRAMES]);
		try {
			for (;;) {
				await pause.over();
				const out = await this.model.run({ input_features: input }, () => pause.on);
				if (!out) continue;
				const state = out.last_hidden_state!;
				const heard = { data: state.floats.slice(), dims: state.dims };
				state.free();
				return heard;
			}
		} finally {
			input.free();
		}
	}
}

/** The JSON files next to a model. */
export interface ModelFacts {
	config: { vocab_size: number; decoder_attention_heads: number; d_model: number };
	generation: {
		decoder_start_token_id: number;
		eos_token_id: number;
		no_timestamps_token_id: number;
		suppress_tokens: number[];
		lang_to_id: Record<string, number>;
		task_to_id: Record<string, number>;
	};
	tokenizer: { model: { vocab: Record<string, number> } };
}

/** The bytes behind each token. The vocabulary writes every byte as a visible letter. */
function tokenBytes(vocab: Record<string, number>): Uint8Array[] {
	const byLetter = new Map<string, number>();
	let next = 256;
	for (let byte = 0; byte < 256; byte++) {
		const visible = (byte > 32 && byte < 127) || (byte > 160 && byte !== 173);
		byLetter.set(String.fromCharCode(visible ? byte : next++), byte);
	}
	const bytes: Uint8Array[] = [];
	for (const [letters, token] of Object.entries(vocab)) bytes[token] = Uint8Array.from(letters, (letter) => byLetter.get(letter)!);
	return bytes;
}

/** Tokens for one window. A window of ordinary speech takes about 100. */
const MOST = 224;
/** The first words start within this time, in fiftieths of a second. */
const LATEST_START = 50;

/** Surer than this that nobody speaks, the model is right. */
const SILENT = 0.8;
/** Above this it's right, too, when it also isn't sure of its words. It makes them up for music and noise. */
const MAYBE_SILENT = 0.5;
/** The mean logarithm of how likely each token is. Below this, most of the words are wrong. */
const UNSURE = -1;

/** Whether the words go round in circles, as the model's do now and then: the same few again and again. */
export function goesRound(tokens: number[]): boolean {
	for (let period = 1; period <= 12; period++) {
		const span = Math.max(9, 3 * period);
		let i = span <= tokens.length ? 1 : Infinity;
		while (i <= span - period && tokens.at(-i) === tokens.at(-i - period)) i++;
		if (i === span - period + 1) return true;
	}
	return false;
}

/** The tokens that would say three in a row for a second time. */
function repeats(tokens: number[]): Set<number> {
	const [a, b] = tokens.slice(-2);
	const out = new Set<number>();
	for (let i = 2; i < tokens.length; i++) if (tokens[i - 2] === a && tokens[i - 1] === b) out.add(tokens[i]!);
	return out;
}

export type Task = 'transcribe' | 'translate';

export interface WriteOptions {
	language: string;
	task: Task;
	/** No three words in a row come twice, which gets it out of a circle. */
	fresh?: boolean;
	onTokens?: (tokens: number[]) => void;
	pause?: Pause;
}

/** Nothing when nobody speaks. */
export interface Written {
	tokens: number[];
	/** It stopped because the words went round in circles. */
	round?: boolean;
	/** The speech was so hard to understand that most of this is wrong. */
	unsure?: boolean;
}

/** What the decoder remembers of a window, in the engine's memory. */
type Memory = Record<string, Value>;

/** The half that writes, one token after another. Its steps are so short that more than two threads slow it down. */
export class Decoder {
	readonly #bytes: Uint8Array[];
	readonly #never: Uint8Array;
	readonly #past: string[];
	#last: Value | undefined;
	/** Tokens from here on are times, in fiftieths of a second. */
	readonly firstTime: number;
	readonly endOfText: number;

	private constructor(
		private readonly engine: Engine,
		private readonly model: Model,
		private readonly facts: ModelFacts
	) {
		const { suppress_tokens, no_timestamps_token_id, eos_token_id } = facts.generation;
		this.#bytes = tokenBytes(facts.tokenizer.model.vocab);
		this.#past = model.inputs.filter((name) => name.startsWith('past_key_values.'));
		this.firstTime = no_timestamps_token_id + 1;
		this.endOfText = eos_token_id;
		this.#never = new Uint8Array(facts.config.vocab_size);
		for (const token of suppress_tokens) this.#never[token] = 1;
	}

	static load = async (engine: Engine, model: Uint8Array, facts: ModelFacts) => new Decoder(engine, await engine.open(model), facts);

	release = () => this.model.release();

	/** Takes a window into the engine's memory, where forget() deletes it. */
	#remember(heard: Heard): Memory {
		const { decoder_attention_heads: heads, d_model } = this.facts.config;
		const nothing = () => this.engine.value('float32', new Float32Array(), [1, heads, 0, d_model / heads]);
		return { encoder_hidden_states: this.engine.value('float32', heard.data, heard.dims), ...Object.fromEntries(this.#past.map((name) => [name, nothing()])) };
	}

	#forget(memory: Memory) {
		for (const value of [...Object.values(memory), this.#last]) value?.free();
		this.#last = undefined;
	}

	/** Runs the decoder on the next tokens. Returns the scores after each, until the next run. Updates what it remembers. */
	async #scores(tokens: number[], memory: Memory, first = false): Promise<Float32Array> {
		const own = {
			input_ids: this.engine.value('int64', BigInt64Array.from(tokens, BigInt), [1, tokens.length]),
			use_cache_branch: this.engine.value('bool', Uint8Array.of(first ? 0 : 1), [1])
		};
		const { logits, ...present } = (await this.model.run({ ...memory, ...own }))!;
		for (const value of [...Object.values(own), this.#last]) value?.free();
		this.#last = logits;
		for (const [name, value] of Object.entries(present)) {
			const past = name.replace('present', 'past_key_values');
			// What it remembers of the sound stays the same after the first time.
			const stays = !first && !name.includes('.decoder.');
			(stays ? value : memory[past])?.free();
			if (!stays) memory[past] = value;
		}
		return logits!.floats;
	}

	/** How likely nobody speaks, from 0 to 1, by the scores after the first token. */
	#silence = (scores: Float32Array) => share(scores.subarray(0, this.facts.config.vocab_size), this.firstTime - 2);

	/** How likely each language is, by its code. Together they're as likely as that somebody speaks at all. */
	async language(heard: Heard): Promise<Map<string, number>> {
		const { decoder_start_token_id, lang_to_id } = this.facts.generation;
		const memory = this.#remember(heard);
		const scores = await this.#scores([decoder_start_token_id], memory, true);
		const tokens = Object.entries(lang_to_id);
		const top = Math.max(...tokens.map(([, token]) => scores[token]!));
		const weights = tokens.map(([name, token]) => [name.slice(2, -2), Math.exp(scores[token]! - top)] as const);
		const sum = weights.reduce((n, [, weight]) => n + weight, 0);
		const speech = 1 - this.#silence(scores);
		this.#forget(memory);
		return new Map(weights.map(([code, weight]) => [code, (speech * weight) / sum]));
	}

	/** Writes down what was heard. */
	async write(heard: Heard, o: WriteOptions): Promise<Written> {
		const memory = this.#remember(heard);
		try {
			return await this.#write(memory, o);
		} finally {
			this.#forget(memory);
		}
	}

	async #write(memory: Memory, { language, task, fresh, onTokens, pause = new Pause() }: WriteOptions): Promise<Written> {
		const { decoder_start_token_id, lang_to_id, task_to_id } = this.facts.generation;
		const size = this.facts.config.vocab_size;
		const start = [decoder_start_token_id, lang_to_id[`<|${language}|>`]!, task_to_id[task]!];
		await pause.over();
		let scores = await this.#scores(start, memory, true);
		const silence = this.#silence(scores);
		if (silence > SILENT) return { tokens: [] };
		scores = scores.subarray((start.length - 1) * size);
		const tokens: number[] = [];
		const text: number[] = [];
		let sure = 0;
		let round = false;
		while (tokens.length < MOST && !round) {
			const next = this.#next(scores, tokens, fresh ? repeats(text) : undefined);
			if (next === this.endOfText) break;
			sure += Math.log(share(scores, next));
			tokens.push(next);
			if (next < this.endOfText) text.push(next);
			round = goesRound(text);
			if (silence <= MAYBE_SILENT) onTokens?.(tokens);
			await pause.over();
			if (!round) scores = await this.#scores([next], memory);
		}
		const unsure = sure < UNSURE * tokens.length;
		return unsure && silence > MAYBE_SILENT ? { tokens: [] } : { tokens, round, unsure };
	}

	/** The likeliest next token, by the model's own rules: a time before and after each line, and none that goes back. */
	#next(scores: Float32Array, tokens: number[], not?: Set<number>): number {
		const { firstTime, endOfText } = this;
		const isTime = (i: number) => i < 0 || tokens[i]! >= firstTime;
		const last = tokens.length - 1;
		const opened = last >= 0 && isTime(last) && isTime(last - 1);
		const closed = last >= 0 && isTime(last) && !opened;
		let best = endOfText;
		let top = -Infinity;
		if (last >= 0)
			for (let token = closed ? endOfText : 0; token <= endOfText; token++)
				if (scores[token]! > top && !this.#never[token] && !not?.has(token)) [best, top] = [token, scores[token]!];
		if (opened) return best;
		// All times together against the best word.
		const before = tokens.findLast((token) => token >= firstTime);
		const from = before === undefined ? firstTime : before + (closed ? 0 : 1);
		const to = last < 0 ? firstTime + LATEST_START : firstTime + FRAMES / 2;
		let time = from;
		for (let token = from; token <= to; token++) if (scores[token]! > scores[time]!) time = token;
		let sum = 0;
		for (let token = from; token <= to; token++) sum += Math.exp(scores[token]! - scores[time]!);
		return scores[time]! + Math.log(sum) > top ? time : best;
	}

	/** The words of some tokens. A letter that isn't complete yet is left out. */
	text(tokens: number[]): string {
		const decoder = new TextDecoder();
		return tokens.map((token) => (token < this.endOfText ? decoder.decode(this.#bytes[token], { stream: true }) : '')).join('');
	}
}

/** One score's share of all, as a probability. */
function share(scores: Float32Array, token: number): number {
	const own = scores[token]!;
	let sum = 0;
	for (const score of scores) sum += Math.exp(score - own);
	return 1 / sum;
}
