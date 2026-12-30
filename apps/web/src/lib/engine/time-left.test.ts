import { describe, expect, it } from 'vitest';
import { sampled, steady, timeLeft, type Sample, type Shown } from './time-left';

const MINUTE = 60_000;

/** Plays a step whose share done at a moment is `done(ms)`, with a sign of life every `every` ms. */
function play(done: (ms: number) => number, until: number, every = 100) {
	let samples: Sample[] = [{ at: 0, share: 0 }];
	let shown: Shown | null = null;
	const said: { at: number; minutes: number; left: number }[] = [];
	for (let at = 0; at <= until; at += 100) {
		if (at % every === 0) samples = sampled(samples, at, done(at));
		const left = timeLeft(samples, at);
		const next = steady(shown, left, at);
		if (next !== shown) said.push({ at, minutes: next!.minutes, left: left! });
		shown = next;
	}
	return { samples, said, left: timeLeft(samples, until) };
}

describe('timeLeft', () => {
	it('says nothing before it is worth something', () => {
		expect(play((ms) => ms / 100_000, 7900).left).toBeNull();
		expect(play((ms) => ms / 100_000, 8000).left).toBeCloseTo(92_000, -3);
		// Eight seconds in, but hardly begun.
		expect(play((ms) => ms / 1_000_000, 25_000).left).toBeNull();
		// Three percent of two hours would take minutes.
		expect(play((ms) => ms / 7_200_000, 35_000).left).toBeNull();
		expect(play((ms) => ms / 7_200_000, 37_000).left).toBeCloseTo(7_163_000, -5);
		expect(play(() => 0, 60_000).left).toBeNull();
	});

	it('follows when the work gets slower or faster', () => {
		const slower = (ms: number) => (ms < 100_000 ? ms / 200_000 : 0.5 + (ms - 100_000) / 800_000);
		// Half is done after 100 s, and the other half takes 400 s.
		expect(play(slower, 170_000).left).toBeCloseTo(330_000, -4);
		const faster = (ms: number) => (ms < 100_000 ? ms / 800_000 : 0.125 + (ms - 100_000) / 100_000);
		expect(play(faster, 170_000).left).toBeCloseTo(17_500, -4);
	});

	it('counts down between the jumps of work that moves in jumps', () => {
		const jumps = (ms: number) => Math.floor(ms / 10_000) * 0.05;
		for (const at of [60_000, 64_000, 69_900]) {
			const { left } = play(jumps, at);
			expect(Math.abs(left! - (200_000 - at))).toBeLessThan(1000);
		}
	});

	it('takes longer the longer nothing happens', () => {
		const stuck = (ms: number) => Math.min(ms, 60_000) / 120_000;
		const left = [61_000, 120_000, 300_000].map((at) => play(stuck, at).left!);
		expect(left[0]).toBeCloseTo(59_000, -3);
		expect(left[1]).toBeGreaterThan(100_000);
		expect(left[2]).toBeGreaterThan(left[1]! * 2);
	});

	it('keeps one sample a second', () => {
		const { samples } = play((ms) => ms / 1_000_000, 100_000);
		expect(samples.length).toBeLessThan(102);
		expect(samples.at(-1)).toEqual({ at: 100_000, share: 0.1 });
	});
});

describe('steady', () => {
	const at = (minutes: number, time = 0): Shown => ({ minutes, at: time });
	const next = (shown: Shown | null, left: number, now = 10_000) =>
		steady(shown, left * MINUTE, now)!.minutes;

	it('rounds up to whole minutes, and above an hour to five', () => {
		const said = [0.5, 1, 1.1, 5.2, 60, 60.1, 112].map((left) => next(null, left));
		expect(said).toEqual([0, 0, 2, 6, 60, 65, 115]);
	});

	it('changes every five seconds at most, and goes up only when it is clearly longer', () => {
		expect(next(at(6), 4.5, 4900)).toBe(6);
		expect(next(at(6), 4.5, 5000)).toBe(5);
		expect(next(at(6), 7.1)).toBe(6);
		expect(next(at(6), 7.3)).toBe(8);
		expect(next(at(0), 1.4)).toBe(0);
		expect(next(at(0), 1.6)).toBe(2);
		expect(steady(at(6), null, 10_000)).toEqual(at(6));
		expect(steady(null, null, 10_000)).toBeNull();
	});

	it('runs down calmly over a long step whose speed goes up and down', () => {
		const total = 20 * MINUTE;
		// A quarter slower and faster in turns, every 40 s.
		const wave = (ms: number) => ms + 1600 * (1 - Math.cos(ms / 6400));
		const { said } = play((ms) => Math.min(1, wave(ms) / total), total);
		expect(said[0]!.at).toBeLessThan(40_000);
		expect(said.at(-1)!.minutes).toBe(0);
		const numbers = said.map((s) => s.minutes);
		expect(numbers).toEqual([...numbers].sort((a, b) => b - a));
		for (const { at, minutes } of said.slice(3))
			expect(Math.abs(minutes - (total - at) / MINUTE), `at ${at}`).toBeLessThan(2.5);
	});
});
