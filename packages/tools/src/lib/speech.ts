/**
 * Where somebody speaks in a recording, and which pieces of it the speech model listens to. The model hears 30 seconds
 * at a time and makes up words for silence, so only speech goes in, packed close together. Times are in seconds.
 */
import type { Level } from './spoken';

/** Samples per second that both speech models take. */
export const SPEECH_RATE = 16_000;
/** Samples per score of the speech finder. */
export const SPEECH_FRAME = 512;
const FRAME = SPEECH_FRAME / SPEECH_RATE;

/** Speech starts at this score and ends below the lower one. At the usual 0.5, quiet voices get lost. */
const ON = 0.25;
const OFF = 0.15;
const SHORTEST = 0.2;
const PAUSE = 0.5;
/** Kept around speech: the finder misses soft first and last sounds. */
const MARGIN = 0.4;

/** What fits into one window, with a second to spare. */
const WINDOW = 29;
/** Silence between two parts in a window, on top of their margins. */
const GAP = 0.3;

export interface Span {
	start: number;
	end: number;
}

/** Where the search for speech is: somebody speaks since frame `start`, and has paused since frame `quiet`, or -1. */
export interface Ear {
	at: number;
	start: number;
	quiet: number;
}

/** Finds speech in the finder's scores for each frame, from `ear` on. Returns how it is at the end as well, to go on from there. */
export function hearSpeech(scores: ArrayLike<number>, { at, start, quiet }: Ear = { at: 0, start: -1, quiet: -1 }): { parts: Span[]; ear: Ear } {
	const parts: Span[] = [];
	let ear: Ear = { at, start, quiet };
	for (let i = at; i <= scores.length; i++) {
		const last = i === scores.length;
		if (last) ear = { at: i, start, quiet };
		const score = last ? 0 : scores[i]!;
		if (start < 0) {
			if (score >= ON) [start, quiet] = [i, -1];
			continue;
		}
		if (score >= OFF) {
			quiet = -1;
			continue;
		}
		if (quiet < 0) quiet = i;
		if (!last && (i - quiet) * FRAME < PAUSE) continue;
		if ((quiet - start) * FRAME >= SHORTEST) {
			const from = Math.max(0, start * FRAME - MARGIN);
			const to = Math.min(scores.length * FRAME, quiet * FRAME + MARGIN);
			const before = parts.at(-1);
			if (before && from <= before.end) before.end = to;
			else parts.push({ start: from, end: to });
		}
		start = -1;
	}
	return { parts, ear };
}

/** The same after this second, in parts of which none is longer than a window. */
export const cutSpeech = (parts: Span[], scores: ArrayLike<number>, done = 0): Span[] =>
	parts.filter(({ end }) => end > done).flatMap(({ start, end }) => cut({ start: Math.max(start, done), end }, scores));

/** The parts of a recording with speech, from the finder's score for each frame. */
export const speechParts = (scores: ArrayLike<number>): Span[] => cutSpeech(hearSpeech(scores).parts, scores);

/** Cuts a long part where the voice is weakest, so that no word is lost or heard twice. Goes on the same from any cut. */
function cut({ start, end }: Span, scores: ArrayLike<number>): Span[] {
	const out: Span[] = [];
	while (end - start > WINDOW - 1) {
		let weakest = Math.floor((start + WINDOW * 0.6) / FRAME);
		for (let i = weakest; i < Math.floor((start + WINDOW - 1) / FRAME); i++) if (scores[i]! < scores[weakest]!) weakest = i;
		const at = (weakest + 0.5) * FRAME;
		out.push({ start, end: at });
		start = at;
	}
	return [...out, { start, end }];
}

/** A part of the recording, and where it is in the window. */
export interface Part extends Span {
	at: number;
}

export interface Window {
	parts: Part[];
	length: number;
}

/** Puts parts together into windows. */
export function speechWindows(parts: Span[]): Window[] {
	const windows: Window[] = [];
	for (const part of parts) {
		const length = part.end - part.start;
		const last = windows.at(-1);
		if (last && last.length + GAP + length <= WINDOW) {
			last.parts.push({ ...part, at: last.length + GAP });
			last.length += GAP + length;
		} else windows.push({ parts: [{ ...part, at: 0 }], length });
	}
	return windows;
}

/** Parts with less than this between them can share a line. */
const LINKED = 1.5;

/**
 * Where a line of a window is in the recording. The model sometimes writes one line over a long pause. That one belongs
 * to the part with most of it, or it would stay on the screen until the next person speaks.
 */
export function placeLine({ parts }: Window, start: number, end: number): Span {
	const shared = (i: number) => {
		const part = parts[i];
		return part ? Math.min(end, part.at + part.end - part.start) - Math.max(start, part.at) : -Infinity;
	};
	const pause = (i: number) => parts[i + 1]!.start - parts[i]!.end;
	let first = 0;
	for (let i = 1; i < parts.length; i++) if (shared(i) > shared(first)) first = i;
	let last = first;
	while (shared(first - 1) > 0 && pause(first - 1) < LINKED) first--;
	while (shared(last + 1) > 0 && pause(last) < LINKED) last++;
	const time = ({ start: from, end: to, at }: Part, t: number) => Math.min(to, Math.max(from, from + t - at));
	return { start: time(parts[first]!, start), end: time(parts[last]!, end) };
}

export interface HeardLine extends Span {
	tokens: number[];
}

/**
 * The lines in what the model wrote for a window: text between two time tokens, which start at `firstTime` and count
 * fiftieths of a second. `rest` is where it broke off, if it did.
 */
export function heardLines(tokens: number[], firstTime: number, endOfText: number, length: number): { lines: HeardLine[]; rest?: number } {
	const lines: HeardLine[] = [];
	let start = 0;
	let text: number[] = [];
	for (const token of tokens) {
		if (token < endOfText) text.push(token);
		if (token < firstTime) continue;
		const time = Math.min(length, (token - firstTime) / 50);
		if (text.length) lines.push({ start, end: Math.max(start, time), tokens: text });
		[start, text] = [time, []];
	}
	if (!text.length) return { lines };
	if (lines.length) return { lines, rest: start };
	return { lines: [{ start, end: length, tokens: text }] };
}

/** Seconds that are listened into at each place. Many short ones tell more than a few long ones. */
export const PLACE_LENGTH = 1.5;

/** Where to listen into a recording, spread over all of it however few of them there's time for. */
export function placesIn(length: number): number[] {
	const golden = (Math.sqrt(5) - 1) / 2;
	return Array.from({ length: Math.min(200, Math.floor(length / 50)) }, (_, i) => (((i + 0.5) * golden) % 1) * (length - PLACE_LENGTH));
}

/** How much of what's there is speech, from 0 to 1. */
export interface Place {
	at: number;
	speech: number;
}

export const lengthOf = (parts: Span[]): number => parts.reduce((n, { start, end }) => n + end - start, 0);

export const speechIn = (scores: ArrayLike<number>): number => (scores.length ? lengthOf(speechParts(scores)) / (scores.length * FRAME) : 0);

/** How much speech there is in a recording: what was found up to `read`, and what the places say about the rest. */
export function expectSpeech(found: Span[], places: Place[], read: number, length: number): number {
	const sofar = lengthOf(found);
	if (read >= length) return sofar;
	const ahead = places.filter(({ at }) => at >= read);
	const share = ahead.length ? ahead.reduce((n, { speech }) => n + speech, 0) / ahead.length : read ? sofar / read : 1;
	return sofar + share * (length - read);
}

/**
 * How long it takes to read a second in which nobody speaks, next to listening to a second of speech with each model.
 * Speech is read while the listener is busy anyway, so that isn't counted. Measured with recordings of one and two hours.
 */
const READING: Record<Level, number> = { tiny: 0.12, base: 0.04, small: 0.018 };

/** How much of the work is done. `found` and `speech`: seconds of speech in what's read, and in all of it. */
export function doneShare(o: { length: number; read: number; found: number; speech: number; heard: number }, level: Level): number {
	const reading = READING[level];
	return Math.min(1, (reading * (o.read - o.found) + o.heard) / Math.max(0.001, reading * (o.length - o.speech) + o.speech));
}
