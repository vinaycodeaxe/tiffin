/** Pitch of a single played note, for tuning instruments, with the note names and string tunings to compare it with. */
import { uiLabel } from '@tiffin/core';

export interface Pitch {
	hz: number;
	/** 0–1: how exactly the sound repeats. Noise is near 0, a clean note near 1. */
	clarity: number;
	/** Average level, relative to full scale (0–1). */
	level: number;
}

/** Below this the microphone hears little more than its own noise. */
const QUIETEST = 0.0004;
const LOWEST_HZ = 26;
const HIGHEST_HZ = 4300;

/** How well `x` matches itself `lag` samples later: 1 when it repeats exactly (McLeod's normalised difference). */
function match(x: Float32Array, lag: number): number {
	let same = 0;
	let energy = 0;
	for (let i = 0, end = x.length - lag; i < end; i++) {
		const a = x[i]!;
		const b = x[i + lag]!;
		same += a * b;
		energy += a * a + b * b;
	}
	return energy > 0 ? (2 * same) / energy : 0;
}

/** Averages neighbours while thinning out, which filters what the lower rate can't hold well enough to find a period. */
function thin(x: Float32Array, by: number): Float32Array {
	if (by === 1) return x;
	const out = new Float32Array(Math.floor(x.length / by) - 1);
	for (let i = 0; i < out.length; i++) {
		let sum = 0;
		for (let k = 0; k < 2 * by; k++) sum += x[i * by + k]! * (k < by ? k + 1 : 2 * by - k);
		out[i] = sum / (by * (by + 1));
	}
	return out;
}

/** The top of the curve through three evenly spaced values, as an offset from the middle one and a height. */
function crest(left: number, middle: number, right: number): [number, number] {
	const bend = left - 2 * middle + right;
	if (!(bend < 0)) return [0, middle];
	const offset = Math.max(-0.5, Math.min(0.5, (left - right) / (2 * bend)));
	return [offset, middle - ((left - right) * offset) / 4];
}

/** The strongest repeat near `lag` at the full sample rate. */
function refine(x: Float32Array, lag: number, reach: number): [number, number] {
	const from = Math.max(2, Math.floor(lag - reach));
	const values = Array.from({ length: Math.ceil(lag + reach) - from + 1 }, (_, i) => match(x, from + i));
	let top = 1;
	for (let i = 1; i < values.length - 1; i++) if (values[i]! > values[top]!) top = i;
	const [offset, height] = crest(values[top - 1]!, values[top]!, values[top + 1]!);
	return [from + top + offset, height];
}

/**
 * The note in about a sixth of a second of sound, or null when there isn't one. Looks for the shortest time after
 * which the sound repeats, so a note is found by its period even when its lowest harmonic is missing, as with a
 * low string through a small microphone.
 */
export function detectPitch(input: Float32Array, rate: number): Pitch | null {
	const mean = input.reduce((sum, v) => sum + v, 0) / input.length;
	const x = input.map((v) => v - mean);
	const level = Math.sqrt(x.reduce((sum, v) => sum + v * v, 0) / x.length);
	if (!(level > QUIETEST)) return null;

	// Short periods at the full rate over a short stretch; long ones at about 12 kHz over all of it.
	const by = Math.max(1, Math.round(rate / 12_000));
	const slow = thin(x, by);
	const middle = Math.round(rate / 440);
	const recent = x.subarray(Math.max(0, x.length - Math.max(2048, middle * 8)));
	const lags: number[] = [];
	const values: number[] = [];
	for (let lag = Math.floor(rate / HIGHEST_HZ) - 1; lag < middle; lag++) {
		lags.push(lag);
		values.push(match(recent, lag));
	}
	const longest = Math.min(Math.ceil(rate / by / LOWEST_HZ) + 1, Math.floor(slow.length * 0.6));
	for (let lag = Math.ceil(middle / by); lag <= longest; lag++) {
		lags.push(lag * by);
		values.push(match(slow, lag));
	}

	// One peak for each stretch where the match is positive, leaving out the one around zero.
	const peaks: { lag: number; value: number }[] = [];
	let at = 0;
	while (at < values.length && values[at]! > 0) at++;
	while (at < values.length) {
		while (at < values.length && values[at]! <= 0) at++;
		let top = at;
		for (; at < values.length && values[at]! > 0; at++) if (values[at]! > values[top]!) top = at;
		if (top > 0 && top < values.length - 1) {
			const [offset, value] = crest(values[top - 1]!, values[top]!, values[top + 1]!);
			peaks.push({ lag: lags[top]! + offset * (lags[top + 1]! - lags[top]!), value });
		}
	}
	const highest = Math.max(0, ...peaks.map((p) => p.value));
	if (highest < 0.5) return null;
	// The thinned-out sound shows roughly where the peaks are. Measure the promising ones at the full rate.
	const measured = peaks
		.filter((p) => p.value >= highest * 0.8)
		.slice(0, 6)
		.map((p) => refine(x, p.lag, by + 1));
	const best = Math.max(...measured.map(([, height]) => height));
	// The first peak about as high as the best is the period itself; later ones are two or three periods. Only
	// very short periods, a few samples long, are measured too coarsely to be strict about it.
	const first = measured.find(([lag, height]) => height >= best * (lag < rate / 1200 ? 0.85 : 0.95));
	if (!first) return null;

	let [period, clarity] = first;
	// Measuring across several periods divides the error. Stop before the note has changed too much to match.
	for (const count of [2, 4, 8, 16]) {
		if (period * count > x.length / 2) break;
		const [lag, value] = refine(x, period * count, 2);
		if (value < clarity * 0.85) break;
		period = lag / count;
	}
	clarity = Math.min(1, clarity);
	const hz = rate / period;
	return clarity > 0.7 && hz >= LOWEST_HZ && hz <= HIGHEST_HZ ? { hz, clarity, level } : null;
}

export const DEFAULT_REFERENCE = 440;
export const REFERENCE_RANGE = { min: 400, max: 480 };
const NAMES = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];

export const noteName = (midi: number) => `${NAMES[((midi % 12) + 12) % 12]!}${Math.floor(midi / 12) - 1}`;
export const noteHz = (midi: number, reference = DEFAULT_REFERENCE) => reference * 2 ** ((midi - 69) / 12);
/** Hundredths of a semitone from one pitch to another. */
export const centsFrom = (hz: number, target: number) => 1200 * Math.log2(hz / target);
export const nearestNote = (hz: number, reference = DEFAULT_REFERENCE) => Math.round(69 + 12 * Math.log2(hz / reference));

/** Strings from the lowest-numbered down, as players count them: string 1 is the one nearest the floor. */
export const tunings = [
	{ value: 'chromatic', label: uiLabel('Any note'), strings: [] },
	{ value: 'guitar', label: uiLabel('Guitar'), strings: [64, 59, 55, 50, 45, 40] },
	{ value: 'bass', label: uiLabel('Bass'), strings: [43, 38, 33, 28] },
	{ value: 'ukulele', label: uiLabel('Ukulele'), strings: [69, 64, 60, 67] },
	{ value: 'violin', label: uiLabel('Violin'), strings: [76, 69, 62, 55] }
] as const;
export type Tuning = (typeof tunings)[number]['value'];

export const IN_TUNE = 5;
export type Verdict = 'in' | 'low' | 'high';
export interface Reading {
	hz: number;
	/** The note to compare with, as a MIDI number: a string of the instrument, or the nearest note. */
	note: number;
	cents: number;
	verdict: Verdict;
}

/** A pitch compared with the chosen string, the nearest string, or the nearest note at all. */
export function readPitch(hz: number, strings: readonly number[], reference: number, chosen: number | null = null, last: number | null = null): Reading {
	const distance = (midi: number) => Math.abs(centsFrom(hz, noteHz(midi, reference)));
	let note = chosen;
	if (note === null) {
		note = strings.length ? strings.reduce((best, s) => (distance(s) < distance(best) ? s : best)) : nearestNote(hz, reference);
		// Between two notes, stay with the one already showing instead of flickering.
		if (last !== null && (!strings.length || strings.includes(last)) && distance(last) < distance(note) + 10) note = last;
	}
	const cents = centsFrom(hz, noteHz(note, reference));
	return { hz, note, cents, verdict: Math.abs(cents) <= IN_TUNE ? 'in' : cents < 0 ? 'low' : 'high' };
}

/** Steadies the readings: a note counts once most recent ones agree, and stays on show for a moment after it fades. */
export class PitchSmoother {
	#recent: (number | null)[] = [];
	#shown: { hz: number; at: number } | null = null;

	/** Seconds the last note stays on show in silence. */
	static readonly HOLD = 2;

	push(pitch: Pitch | null, now: number): number | null {
		this.#recent = [...this.#recent.slice(-5), pitch && pitch.hz];
		const heard = this.#recent.filter((hz) => hz !== null).sort((a, b) => a - b);
		const median = heard[Math.floor(heard.length / 2)];
		if (median !== undefined && pitch) {
			const close = heard.filter((hz) => Math.abs(centsFrom(hz, median)) < 40);
			if (close.length >= 3) this.#shown = { hz: close.reduce((a, b) => a + b) / close.length, at: now };
		}
		if (this.#shown && now - this.#shown.at > PitchSmoother.HOLD) this.#shown = null;
		return this.#shown?.hz ?? null;
	}

	reset(): void {
		this.#recent = [];
		this.#shown = null;
	}
}

/** A plucked string, for trying the tuner without an instrument or a microphone. */
export function pluck(hz: number, seconds: number, rate: number): Float32Array<ArrayBuffer> {
	const out = new Float32Array(Math.round(seconds * rate));
	for (let i = 0; i < out.length; i++) {
		const t = i / rate;
		let v = 0;
		for (let h = 1; h <= 8; h++) v += (Math.sin(2 * Math.PI * hz * h * t) * Math.exp(-t * (0.6 + 0.5 * h))) / h;
		out[i] = 0.25 * v * Math.min(1, t / 0.004);
	}
	return out;
}
