import { describe, expect, it } from 'vitest';
import { sampled, steady, timeLeft, type Sample, type Shown } from './time-left';

const MINUTE = 60_000;

/** Plays a step whose share done at a moment is `done(ms)`, with a sign of life every `every` ms. */
function play(done: (ms: number) => number, until: number, every = 100) {
	let samples: Sample[] = [{ at: 0, share: 0 }];
	let shown: Shown | null = null;
	const said: { at: number; minutes: number | null; left: number | null }[] = [];
	for (let at = 0; at <= until; at += 100) {
		if (at % every === 0) samples = sampled(samples, at, done(at));
		const left = timeLeft(samples, at, shown !== null);
		const next = steady(shown, left, at);
		if (next !== shown) said.push({ at, minutes: next?.minutes ?? null, left });
		shown = next;
	}
	return { samples, said, left: timeLeft(samples, until) };
}

describe('timeLeft', () => {
	it('says nothing before it is worth something', () => {
		expect(play((ms) => ms / 60_000, 7900).left).toBeNull();
		expect(play((ms) => ms / 60_000, 8000).left).toBeCloseTo(52_000, -3);
		// Eight seconds in, but hardly begun.
		expect(play((ms) => ms / 1_000_000, 25_000).left).toBeNull();
		// Three percent of two hours would take minutes.
		expect(play((ms) => ms / 7_200_000, 44_900).left).toBeNull();
		expect(play((ms) => ms / 7_200_000, 45_000).left).toBeCloseTo(7_155_000, -5);
		expect(play(() => 0, 60_000).left).toBeNull();
	});

	it('waits with the first number when it takes long, as the beginning can mislead', () => {
		const first = (total: number) => play((ms) => ms / total, MINUTE).said[0]!.at;
		expect([60_000, 200_000, 400_000, 3_600_000].map(first)).toEqual([
			8000, 20_000, 40_000, 45_000
		]);
		// As measured with a video of two hours: quick at first, then slow, and steady from half a minute on.
		const video = (ms: number) =>
			ms < 9000
				? ms / 200_000
				: ms < 30_000
					? 0.045 + (ms - 9000) / 1_500_000
					: 0.059 + (0.941 * (ms - 30_000)) / 543_000;
		const { said } = play(video, 573_000);
		expect(said[0]!.at).toBeGreaterThanOrEqual(45_000);
		const numbers = said.map(({ minutes }) => minutes!);
		expect(numbers[0]).toBeGreaterThanOrEqual(9);
		expect(numbers[0]).toBeLessThanOrEqual(12);
		expect(numbers).toEqual(numbers.toSorted((a, b) => b - a));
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

	it('promises nothing any more after a silence much longer than usual', () => {
		// A model loads in ten seconds, and then nothing comes for five minutes.
		const stuck = (ms: number) => 0.35 * Math.min(1, ms / 10_000);
		expect(play(stuck, 310_000).said).toEqual([
			{ at: 8000, minutes: 0, left: expect.closeTo(20_600, -3) as number },
			{ at: 25_100, minutes: null, left: null }
		]);
		// Up to then, the number neither rises nor runs out.
		const held = [11_500, 18_000, 25_000].map((at) => play(stuck, at).left!);
		expect(Math.max(...held) - Math.min(...held)).toBeLessThan(10);
	});

	it('promises nothing after a few jumps', () => {
		const three = (ms: number) => (ms < 5000 ? 0 : ms < 12_000 ? 0.2 : ms < 20_000 ? 0.5 : 0.8);
		expect(play(three, 300_000).said).toEqual([]);
		const four = (ms: number) => [0, 0.1, 0.2, 0.3, 0.35][Math.min(4, Math.floor(ms / 2500))]!;
		expect(play(four, 310_000).said).toEqual([]);
	});

	it('measures anew after a pause, which says nothing about the rest', () => {
		const work = (ms: number) => Math.min(ms, Math.max(30_000, ms - 40_000)) / 100_000;
		const { said } = play(work, 138_000);
		expect(said.map(({ minutes }) => minutes)).toEqual([2, null, 2, 0]);
		const [begun, silent, again] = said;
		expect(begun!.at).toBe(10_000);
		expect(silent!.at).toBeCloseTo(45_000, -3);
		// The pause ends after 70 s, when the rest takes another 70.
		expect(again!.at).toBeLessThan(80_000);
		expect(again!.left).toBeCloseTo(140_000 - again!.at, -4);
	});

	it('forgets the speed from before the work got slower', () => {
		// Text recognition: pages that have text already take a third of a second each, scans take 20 s.
		for (const quick of [30, 60]) {
			const pages = quick + 30;
			const turn = quick * 300;
			const work = (ms: number) =>
				(ms < turn ? Math.floor(ms / 300) : quick + Math.floor((ms - turn) / 20_000)) / pages;
			const total = turn + 600_000;
			for (const { at, left } of play(work, total - 60_000).said) {
				if (left === null || at < turn + 15_000) continue;
				expect(left / (total - at), `${quick} pages, at ${at}`).toBeGreaterThan(0.6);
				expect(left / (total - at), `${quick} pages, at ${at}`).toBeLessThan(1.7);
			}
		}
	});

	it('takes pauses that come again and again as part of the work', () => {
		// Ten seconds of work, then half a minute of nothing.
		const work = (ms: number) =>
			(Math.floor(ms / 40_000) + Math.min(1, (ms % 40_000) / 10_000)) / 20;
		for (const at of [250_000, 265_000, 290_000, 330_000]) {
			const { left } = play(work, at);
			expect(left! / (800_000 - at), `at ${at}`).toBeGreaterThan(0.7);
			expect(left! / (800_000 - at), `at ${at}`).toBeLessThan(1.5);
		}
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
		expect(steady(at(6), null, 10_000)).toBeNull();
		expect(steady(null, null, 10_000)).toBeNull();
	});

	it('runs down calmly over a long step whose speed goes up and down', () => {
		const total = 20 * MINUTE;
		// A quarter slower and faster in turns, every 40 s.
		const wave = (ms: number) => ms + 1600 * (1 - Math.cos(ms / 6400));
		const { said } = play((ms) => Math.min(1, wave(ms) / total), total);
		expect(said[0]!.at).toBe(45_000);
		expect(said.at(-1)!.minutes).toBe(0);
		const numbers = said.map((s) => s.minutes);
		expect(numbers).toEqual([...numbers].sort((a, b) => b! - a!));
		for (const { at, minutes } of said.slice(3))
			expect(Math.abs(minutes! - (total - at) / MINUTE), `at ${at}`).toBeLessThan(2.5);
	});
});
