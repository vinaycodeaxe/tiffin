import type { Sent } from './morse';
import { analyser } from './spectrum';

/** A piece of a Morse message: a tone or a gap. */
export interface Part {
	on: boolean;
	seconds: number;
	/** The word and the character that it belongs to. */
	word: number;
	sign: number;
}
export interface Pace {
	/** How fast each letter is, in words a minute. PARIS with its gap counts as a word: 50 short signals. */
	letters: number;
	/** How fast the whole message is. Slower than the letters means longer gaps, as Farnsworth taught it. */
	overall: number;
}

/** How long a short signal lasts, in seconds. */
export const dotSeconds = (wordsPerMinute: number): number => 1.2 / wordsPerMinute;

/** Tones and gaps in their order: a long signal is three short ones, gaps are one, three and seven. */
export function timeline(words: Sent[][], { letters, overall }: Pace): Part[] {
	const dot = dotSeconds(letters);
	// The extra time in a word of 31 units with 19 units of gaps (ARRL, “A standard for Morse timing using the Farnsworth technique”).
	const extra = overall < letters ? (60 * letters - 37.2 * overall) / (overall * letters) : 19 * dot;
	const [letterGap, wordGap] = [(3 * extra) / 19, (7 * extra) / 19];
	const parts: Part[] = [];
	const gap = (seconds: number) => {
		const last = parts.at(-1);
		if (last) parts.push({ on: false, seconds, word: last.word, sign: last.sign });
	};
	for (const [word, signs] of words.entries()) {
		let first = true;
		for (const [sign, { signals }] of signs.entries())
			for (const signal of signals) {
				gap(first ? wordGap : letterGap);
				first = false;
				for (const [i, mark] of Array.from(signal).entries()) {
					if (i) parts.push({ on: false, seconds: dot, word, sign });
					parts.push({ on: true, seconds: mark === '-' ? 3 * dot : dot, word, sign });
				}
			}
	}
	return parts;
}
export const lasts = (parts: Part[]): number => parts.reduce((sum, { seconds }) => sum + seconds, 0);

/** The tones as sound. They rise and fall within 5 ms, because a hard edge clicks. */
export function render(parts: Part[], hz: number, rate: number, peak = 0.5): Float32Array<ArrayBuffer> {
	const lead = 0.05;
	const out = new Float32Array(Math.ceil((lasts(parts) + 2 * lead) * rate));
	let time = lead;
	for (const { on, seconds } of parts) {
		if (on) {
			const edge = Math.min(0.005, seconds / 4);
			const end = Math.min(out.length, Math.round((time + seconds) * rate));
			for (let i = Math.round(time * rate); i < end; i++) {
				const at = i / rate - time;
				const near = Math.max(0, Math.min(1, Math.min(at, seconds - at) / edge));
				out[i] = peak * (0.5 - 0.5 * Math.cos(Math.PI * near)) * Math.sin(2 * Math.PI * hz * (i / rate));
			}
		}
		time += seconds;
	}
	return out;
}

/** What somebody tapped or a recording has: tones and gaps with their lengths. */
export interface Run {
	on: boolean;
	seconds: number;
}
export interface Heard {
	code: string;
	/** Words a minute, by the length of the short signals. */
	speed: number;
	/** How far the lengths are from what they should be: 0 from a machine, up to 0.3 by hand, and more isn't Morse code. */
	uneven: number;
}

/** Where a sorted list makes a step of at least `least` times: the widest one, or the first. */
function step(sorted: number[], least: number, first = false): number | undefined {
	let best = least;
	let between: number | undefined;
	for (let i = 1; i < sorted.length; i++) {
		const now = sorted[i]! / sorted[i - 1]!;
		if (now < best) continue;
		[best, between] = [now, Math.sqrt(sorted[i]! * sorted[i - 1]!)];
		if (first) break;
	}
	return between;
}
const middle = (list: number[]) => [...list].sort((a, b) => a - b)[list.length >> 1]!;

/** Finds the speed from the lengths themselves, so that it doesn't matter how fast or how evenly somebody sends. */
export function readRuns(runs: Run[]): Heard | null {
	const first = runs.findIndex(({ on }) => on);
	if (first < 0) return null;
	const last = runs.map(({ on }) => on).lastIndexOf(true);
	const used = runs.slice(first, last + 1);
	const sorted = (on: boolean) => used.filter((run) => run.on === on).map(({ seconds }) => seconds).sort((a, b) => a - b);
	const tones = sorted(true);
	const gaps = sorted(false);
	let edge = step(tones, 1.6);
	if (edge === undefined) {
		// All of one kind. Beside the shortest gaps, which are as long as a short signal, it shows which.
		const short = gaps.length ? gaps[Math.floor(gaps.length / 4)]! : 0.25;
		edge = middle(tones) > 1.9 * short ? tones[0]! * 0.7 : tones.at(-1)! * 1.5;
	}
	const shorts = tones.filter((seconds) => seconds < edge);
	const longs = tones.filter((seconds) => seconds >= edge);
	const dot = shorts.length && longs.length ? (middle(shorts) * shorts.length + (middle(longs) / 3) * longs.length) / tones.length : shorts.length ? middle(shorts) : middle(longs) / 3;
	// Gaps between letters, then between words. Both can be much longer than they should be, but never nearly the same.
	const wide = gaps.filter((seconds) => seconds > 1.3 * dot);
	const near = [...gaps.filter((seconds) => seconds <= 1.3 * dot).slice(-1), ...wide.filter((seconds) => seconds < 5 * dot)];
	const letterEdge = step(near, 1.5) ?? 2 * dot;
	const between = gaps.filter((seconds) => seconds >= letterEdge);
	// Somebody who waits makes the longest gaps, so the first step is the one between letters and words.
	let wordEdge = step(between, 1.5, true);
	if (wordEdge === undefined) {
		const usual = between.length ? middle(between) / dot : 0;
		wordEdge = usual > 5 && usual < 9 ? 0 : Infinity;
	}
	let code = '';
	for (const { on, seconds } of used) {
		if (on) code += seconds < edge ? '.' : '-';
		else if (seconds >= Math.max(letterEdge, wordEdge)) code += ' / ';
		else if (seconds >= letterEdge) code += ' ';
	}
	// Where a tone starts and ends is measured a little late and early. What a tone loses, the gap beside it gets.
	const inside = gaps.filter((seconds) => seconds < letterEdge);
	const unit = inside.length && middle(inside) < 2 * dot ? (dot + middle(inside)) / 2 : dot;
	const uneven = tones.reduce((sum, seconds) => sum + Math.abs(Math.log(seconds / (seconds < edge ? dot : 3 * dot))), 0) / tones.length;
	return { code, speed: 1.2 / unit, uneven };
}

/** The tone that comes and goes. A hum is always there, and noise is everywhere. */
function findTone(samples: Float32Array, rate: number): number | undefined {
	const size = 512;
	const hop = 256;
	const frames = Math.floor(samples.length / hop);
	const [from, to] = [Math.ceil((200 * size) / rate), Math.min(size / 2 - 2, Math.floor((2200 * size) / rate))];
	if (frames < 4 || to <= from) return;
	const frame = analyser(size);
	const powers = new Float64Array(size / 2 + 1);
	const levels = Array.from({ length: to - from + 1 }, () => new Float32Array(frames));
	for (let i = 0; i < frames; i++) {
		powers.fill(0);
		frame(samples, i * hop + hop / 2, powers);
		for (let bin = from; bin <= to; bin++) levels[bin - from]![i] = Math.sqrt(powers[bin]!);
	}
	const comes = levels.map((level) => {
		level.sort();
		const mean = (list: Float32Array) => list.reduce((a, b) => a + b, 0) / list.length;
		return mean(level.subarray(Math.floor(frames * 0.9))) - mean(level.subarray(0, Math.ceil(frames * 0.25)));
	});
	const best = comes.indexOf(Math.max(...comes));
	const [left = 0, peak, right = 0] = [comes[best - 1], comes[best]!, comes[best + 1]];
	// A tone stands out of the spectrum. Noise doesn't.
	if (!(peak > 1e-4) || peak < 3 * middle(comes)) return;
	// Between two steps of the spectrum, the neighbours say where.
	const shift = (right - left) / (2 * (2 * peak - left - right) || 1);
	return ((from + best + Math.max(-0.5, Math.min(0.5, shift))) * rate) / size;
}

/** How loud the tone is, each millisecond, over windows of `seconds`. */
function loudness(samples: Float32Array, rate: number, hz: number) {
	const block = Math.max(1, Math.round(rate / 1000));
	const count = Math.floor(samples.length / block);
	const real = new Float64Array(count + 1);
	const imag = new Float64Array(count + 1);
	const turn = (2 * Math.PI * hz) / rate;
	for (let i = 0; i < count; i++) {
		let [a, b] = [0, 0];
		for (let j = i * block; j < (i + 1) * block; j++) {
			a += samples[j]! * Math.cos(turn * j);
			b += samples[j]! * Math.sin(turn * j);
		}
		real[i + 1] = real[i]! + a;
		imag[i + 1] = imag[i]! + b;
	}
	const step = block / rate;
	return {
		step,
		over(seconds: number) {
			const half = Math.max(1, Math.round(seconds / step / 2));
			return Float32Array.from({ length: count }, (_, i) => {
				const [start, end] = [Math.max(0, i - half), Math.min(count, i + half)];
				return (2 * Math.hypot(real[end]! - real[start]!, imag[end]! - imag[start]!)) / ((end - start) * block);
			});
		},
		/** How far the pitch strays from its middle while there's a tone, in Hz. Not a number when there's hardly any. */
		wander(dot: number): number {
			const window = Math.max(8, Math.min(30, Math.round((0.4 * dot) / step)));
			const size = Math.max(0, count - window);
			const x = Float64Array.from({ length: size }, (_, i) => real[i + window]! - real[i]!);
			const y = Float64Array.from({ length: size }, (_, i) => imag[i + window]! - imag[i]!);
			const loud = x.map((value, i) => Math.hypot(value, y[i]!));
			const least = 0.6 * (loud.slice().sort()[Math.floor(size * 0.9)] ?? 0);
			const pitches: number[] = [];
			let [a, b, used] = [0, 0, 0];
			for (let i = 0; i + window < size; i++) {
				const j = i + window;
				const on = loud[i]! >= least && loud[j]! >= least;
				if (on) {
					// How much the phase turns in one window
					a += x[i]! * x[j]! + y[i]! * y[j]!;
					b += y[i]! * x[j]! - x[i]! * y[j]!;
					used++;
				}
				// Each tone, or each tenth of a second of a long one
				if (on && used < 0.1 / step) continue;
				if (used > window / 3) pitches.push(Math.atan2(b, a) / (2 * Math.PI * window * step));
				[a, b, used] = [0, 0, 0];
			}
			if (pitches.length < 3) return NaN;
			const usual = middle(pitches);
			return middle(pitches.map((pitch) => Math.abs(pitch - usual)));
		}
	};
}

/** Tones and gaps, by a threshold that follows the loudness: signals fade, and somebody moves the phone. */
function cut(level: Float32Array, step: number): Run[] | null {
	const size = Math.max(1, Math.round(0.2 / step));
	const blocks = Math.ceil(level.length / size);
	const loud = new Float32Array(blocks);
	const quiet = new Float32Array(blocks);
	for (let i = 0; i < blocks; i++) {
		const part = level.slice(i * size, (i + 1) * size).sort();
		loud[i] = part[Math.floor((part.length - 1) * 0.95)]!;
		quiet[i] = part[Math.floor((part.length - 1) * 0.1)]!;
	}
	const top = Float32Array.from(loud).sort()[Math.floor((blocks - 1) * 0.95)]!;
	const floor = Float32Array.from(quiet).sort()[Math.floor((blocks - 1) * 0.2)]!;
	if (!(top > 2.2 * floor + 1e-5)) return null;
	// Where nobody sends, the noise must not become the signal.
	const least = Math.min(top * 0.25, Math.max(top * 0.04, 10 * floor));
	const reach = 30;
	const runs: Run[] = [];
	let on = false;
	let start = 0;
	let edge = 0;
	for (let i = 0; i < level.length; i++) {
		if (i % size === 0) {
			const block = i / size;
			let [high, low] = [0, Infinity];
			for (let j = Math.max(0, block - reach); j < Math.min(blocks, block + reach + 1); j++) {
				const away = Math.abs(j - block);
				// The further away in time, the less it says about now.
				high = Math.max(high, loud[j]! * Math.exp(-away / 8));
				if (away <= 10) low = Math.min(low, quiet[j]!);
			}
			edge = low + (Math.max(high, least) - low) / 2;
		}
		const now: boolean = level[i]! > edge * (on ? 0.85 : 1.15);
		if (now === on) continue;
		runs.push({ on, seconds: (i - start) * step });
		[on, start] = [now, i];
	}
	runs.push({ on, seconds: (level.length - start) * step });
	return runs;
}

/** Without clicks and drop-outs that are much shorter than a short signal. */
function clean(runs: Run[], least: number): Run[] {
	const out: Run[] = [];
	for (const run of runs) {
		const last = out.at(-1);
		if (last && (run.seconds < least || last.on === run.on)) last.seconds += run.seconds;
		else if (run.seconds >= least || !out.length) out.push({ ...run });
	}
	// What's left beside a dropped one can be two of a kind.
	return out.reduce<Run[]>((list, run) => {
		const last = list.at(-1);
		if (last?.on === run.on) last.seconds += run.seconds;
		else list.push(run);
		return list;
	}, []);
}

/** Reads Morse code from a sound, and finds its pitch and its speed. Null when there's none. */
export function listen(samples: Float32Array, rate: number): (Heard & { hz: number }) | null {
	const hz = findTone(samples, rate);
	if (!hz) return null;
	const level = loudness(samples, rate, hz);
	const read = (window: number, dot?: number) => {
		const runs = cut(level.over(window), level.step);
		if (!runs) return null;
		const tones = runs.filter(({ on }) => on).map(({ seconds }) => seconds).sort((a, b) => a - b);
		if (!tones.length) return null;
		return readRuns(clean(runs, dot ? dot * 0.4 : tones[Math.floor(tones.length * 0.25)]! * 0.25));
	};
	// A short window suits any speed, and a long one keeps the noise out. Once the speed is known, so is the right window.
	let best: Heard | null = null;
	for (const window of [0.012, 0.03, 0.06]) {
		let heard = read(window);
		for (let pass = 0; pass < 2 && heard; pass++) {
			const dot = dotSeconds(heard.speed);
			heard = read(Math.min(0.06, Math.max(0.008, dot * 0.6)), dot);
		}
		if (heard && (!best || heard.uneven < best.uneven - 0.02)) best = heard;
	}
	// Short and long sounds are everywhere. A letter of two signals, all at one pitch, is Morse code: a voice strays by 1 to 10 %.
	if (!best || best.uneven > 0.4 || !/[.-]{2}/.test(best.code)) return null;
	// For a few tones, that can be chance.
	const tones = best.code.replace(/[^.-]/g, '').length;
	return level.wander(dotSeconds(best.speed)) < (tones < 8 ? 0.004 : 0.012) * hz ? { ...best, hz } : null;
}
