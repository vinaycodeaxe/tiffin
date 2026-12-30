/**
 * How far Whisper is in a recording, and what it has just heard. It hears 30 seconds at a time. These windows overlap,
 * because the first and last 5 seconds of each only help with the rest. transformers.js cuts them the same way.
 */
export const WINDOW = 30;
export const MARGIN = 5;
/** From the start of one window to that of the next. */
const STEP = WINDOW - 2 * MARGIN;
/** Seconds between two time marks of the model that follow each other. */
const TICK = 0.02;

/** How many windows a recording of so many seconds takes. */
export const windowCount = (seconds: number): number => 1 + Math.max(0, Math.ceil((seconds - WINDOW) / STEP));

/** Up to where, in seconds, it's done after so many windows. */
export function heardUntil(windows: number, seconds: number): number {
	if (!windows) return 0;
	return windows < windowCount(seconds) ? windows * STEP + MARGIN : seconds;
}

/** What it takes to read the model's tokens (its tokenizer). */
export interface Reader {
	/** The first of its time marks. Below are words and signs. */
	timestamp_begin: number;
	decode(tokens: number[], options: { skip_special_tokens: boolean }): string;
}

export interface HeardLine {
	/** Its start and end in the recording, in seconds. */
	at: number;
	end: number;
	text: string;
}

/**
 * The lines in what the model made of a window (counted from 0) that are new. They begin in the part that no other window
 * is there for, and not before the last line that was shown (`after`) has ended: windows don't always agree on lines.
 */
export function newLines(tokens: number[], window: number, seconds: number, after: number, reader: Reader): HeardLine[] {
	const offset = window * STEP;
	const lines: HeardLine[] = [];
	let at = offset;
	let words: number[] = [];
	const close = (end: number) => {
		if (!words.length) return;
		const text = reader.decode(words, { skip_special_tokens: true }).trim();
		if (text) lines.push({ at, end, text });
		words = [];
	};
	for (const token of tokens) {
		if (token < reader.timestamp_begin) {
			words.push(token);
			continue;
		}
		const time = offset + (token - reader.timestamp_begin) * TICK;
		close(time);
		at = time;
	}
	close(offset + WINDOW);
	const [from, until] = [heardUntil(window, seconds), heardUntil(window + 1, seconds)];
	return lines.filter((line) => line.at >= Math.max(from, after - 0.5) && line.at < until);
}
