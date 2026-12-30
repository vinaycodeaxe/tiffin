/// <reference lib="webworker" />
// One half of Whisper: the encoder, which takes in windows of speech, or the decoder, which writes them down. The page
// runs a worker for each (listener.ts), as they need different numbers of threads and can work at the same time.
import { startOrt } from '../lib/ort';
import { heardLines, SPEECH_RATE, type Span } from '../lib/speech';
import { Decoder, Encoder, type Heard, type ModelFacts, type Task } from '../lib/whisper';
import { answerCalls, tell } from '../lib/worker-calls';

export interface OpenHalf {
	model: Uint8Array;
	/** For the decoder. */
	facts?: ModelFacts;
	engine: Uint8Array;
	glue: string;
	threads: number;
}

export interface Write {
	heard: Heard;
	/** Seconds of sound in the window. */
	length: number;
	language: string;
	task: Task;
}

/** A line, with its times in the window. */
export interface Line extends Span {
	text: string;
}

export interface WrittenLines {
	lines: Line[];
	/** Where in the window the model broke off, if it did. */
	rest?: number;
	/** The speech was so hard to understand that most of this is wrong. */
	unsure?: boolean;
}

/** What's written so far, up to this second of the window. */
export interface Writing extends WrittenLines {
	at: number;
}

let encoder: Encoder | undefined;
let decoder: Decoder | undefined;

answerCalls({
	async open({ model, facts, engine, glue, threads }: OpenHalf) {
		const ort = await startOrt(engine, glue, threads);
		await (encoder ?? decoder)?.release();
		if (facts) decoder = await Decoder.load(ort, model, facts);
		else encoder = await Encoder.load(ort, model);
	},
	/** Takes in a window, from a second of it on. */
	async hear({ sound, from }: { sound: Blob; from: number }): Promise<Heard> {
		const samples = new Int16Array(await sound.arrayBuffer()).subarray(Math.round(from * SPEECH_RATE));
		return encoder!.hear(Float32Array.from(samples, (value) => value / 32768));
	},
	/** How likely each language is, by its code. */
	language: (heard: Heard): Promise<Map<string, number>> => decoder!.language(heard),
	async write({ heard, length, language, task }: Write): Promise<WrittenLines> {
		const { firstTime, endOfText } = decoder!;
		const read = (tokens: number[]): WrittenLines => {
			const { lines, rest } = heardLines(tokens, firstTime, endOfText, length);
			return { lines: lines.map(({ start, end, tokens }) => ({ start, end, text: decoder!.text(tokens) })).filter(({ text }) => text.trim()), rest };
		};
		let told = 0;
		const onTokens = (tokens: number[]) => {
			// Showing the words mustn't slow down the writing.
			if (performance.now() - told < 250) return;
			told = performance.now();
			const time = tokens.findLast((token) => token >= firstTime) ?? firstTime;
			tell({ at: (time - firstTime) / 50, ...read(tokens) } satisfies Writing);
		};
		const o = { language, task, onTokens };
		let written = await decoder!.write(heard, o);
		if (written.round) written = await decoder!.write(heard, { ...o, fresh: true });
		return { ...read(written.tokens), unsure: written.unsure };
	}
});
