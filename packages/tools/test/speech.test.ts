import { describe, expect, it } from 'vitest';
import { doneShare, expectSpeech, heardLines, PLACE_LENGTH, placeLine, placesIn, speechIn, speechParts, speechWindows, type Window } from '../src/lib/speech';

const FRAME = 0.032;
/** Scores for a recording of `seconds` with speech in `parts`. */
const scores = (seconds: number, ...parts: [number, number, number?][]) =>
	Array.from({ length: Math.round(seconds / FRAME) }, (_, i) => parts.find(([a, b]) => i * FRAME >= a && i * FRAME < b)?.[2] ?? (parts.some(([a, b]) => i * FRAME >= a && i * FRAME < b) ? 0.9 : 0.01));
const rounded = (list: { start: number; end: number }[]) => list.map(({ start, end }) => [Math.round(start * 10) / 10, Math.round(end * 10) / 10]);

describe('speech in a recording', () => {
	it('is found with a margin, across short pauses, and without clicks', () => {
		expect(rounded(speechParts(scores(20, [2, 4], [4.3, 6], [9, 9.1], [12, 13])))).toEqual([[1.6, 6.4], [11.6, 13.4]]);
	});

	it('is found when quiet, and up to the very start and end', () => {
		expect(rounded(speechParts(scores(10, [0, 1], [8, 10, 0.3])))).toEqual([[0, 1.4], [7.6, 10]]);
	});

	it('is cut where the voice is weakest when nobody pauses', () => {
		const parts = speechParts(scores(70, [0, 22.4], [22.4, 22.5, 0.2], [22.5, 47], [47, 47.1, 0.2], [47.1, 70]));
		expect(rounded(parts)).toEqual([[0, 22.4], [22.4, 47], [47, 70]]);
		for (const [i, part] of parts.entries()) expect(part.start).toBe(i ? parts[i - 1]!.end : 0);
	});

	it('is packed into windows that the model can hear at once', () => {
		const windows = speechWindows([{ start: 0, end: 20 }, { start: 100, end: 108 }, { start: 200, end: 203 }, { start: 300, end: 327 }]);
		expect(windows.map((w) => w.parts.map((p) => [p.start, p.at]))).toEqual([[[0, 0], [100, 20.3]], [[200, 0]], [[300, 0]]]);
		expect(windows.every((w) => w.length <= 29)).toBe(true);
	});
});

describe('lines in a window', () => {
	const window: Window = { parts: [{ start: 10, end: 14, at: 0 }, { start: 15, end: 18, at: 4.3 }, { start: 500, end: 510, at: 7.6 }], length: 17.6 };
	const placed = (start: number, end: number) => Object.values(placeLine(window, start, end)).map((n) => Math.round(n * 10) / 10);

	it('go back to where they were in the recording', () => {
		expect(placed(1, 3)).toEqual([11, 13]);
		expect(placed(4.3, 7.3)).toEqual([15, 18]);
		expect(placed(8.6, 30)).toEqual([501, 510]);
	});

	it('can go over a short pause, but not over a long one', () => {
		expect(placed(2, 6)).toEqual([12, 16.7]);
		expect(placed(6, 12)).toEqual([500, 504.4]);
	});

	const [first, end] = [1000, 900];
	const at = (seconds: number) => first + seconds * 50;

	it('are the text between two times', () => {
		expect(heardLines([at(0), 1, 2, at(2), at(2.5), 3, at(4), end], first, end, 20)).toEqual({ lines: [{ start: 0, end: 2, tokens: [1, 2] }, { start: 2.5, end: 4, tokens: [3] }] });
	});

	it('start again where the model broke off', () => {
		expect(heardLines([at(0), 1, at(2), at(2), 3, 4], first, end, 20)).toEqual({ lines: [{ start: 0, end: 2, tokens: [1] }], rest: 2 });
		expect(heardLines([at(1), 1, 2], first, end, 20)).toEqual({ lines: [{ start: 1, end: 20, tokens: [1, 2] }] });
	});
});

describe('progress', () => {
	it('goes on evenly, whether somebody speaks all the time, from the start, late or hardly ever', () => {
		// How far real recordings were after so many seconds of work: what was read, found and heard. The last one is the end.
		const runs = [
			[[60, 1966, 1966, 449], [210, 3600, 3600, 1775], [300, 3600, 3600, 2544], [448, 3600, 3600, 3600]],
			[[24, 852, 600, 182], [48, 1901, 682, 408], [128, 5964, 1049, 1026], [160, 8000, 1212, 1212]],
			[[40, 3539, 0, 0], [140, 7471, 3871, 865], [260, 8000, 4001, 2150], [420, 8000, 4001, 4001]],
			[[24, 1573, 51, 26], [48, 3539, 115, 104], [80, 6095, 204, 181], [107, 8000, 268, 268]]
		] as [seconds: number, read: number, found: number, heard: number][][];
		for (const run of runs) {
			const [whole, length, speech] = run.at(-1)!;
			for (const [seconds, read, found, heard] of run) expect(Math.abs(doneShare({ length, read, found, speech, heard }, 'tiny') - seconds / whole)).toBeLessThan(0.06);
		}
		expect(doneShare({ length: 100, read: 50, found: 0, speech: 0, heard: 0 }, 'small')).toBe(0.5);
	});
});

describe('how much speech there is', () => {
	it('is known early from places all over the recording', () => {
		// Ten minutes of talk, and then somebody says something now and then.
		const talk = (at: number) => at < 600 || at % 100 < 10;
		const places = placesIn(8000).map((at) => ({ at, speech: speechIn(scores(PLACE_LENGTH, ...(talk(at) ? [[0, PLACE_LENGTH] as [number, number]] : []))) }));
		expect(places).toHaveLength(160);
		const really = 600 + 740;
		const guess = expectSpeech([{ start: 0, end: 120 }], places, 120, 8000);
		expect(Math.abs(guess / really - 1)).toBeLessThan(0.25);
		// Going by the beginning alone, it would be all of it.
		expect(expectSpeech([{ start: 0, end: 120 }], [], 120, 8000)).toBe(8000);
		expect(expectSpeech([{ start: 0, end: 600 }], places, 8000, 8000)).toBe(600);
	});

	it('comes from places that are spread, however few there was time for', () => {
		for (const few of [8, 20, 160]) {
			const places = placesIn(8000).slice(0, few).sort((a, b) => a - b);
			const gaps = [...places, 8000].map((at, i) => at - (places[i - 1] ?? 0));
			expect(Math.max(...gaps)).toBeLessThan((8000 / few) * 2.2);
		}
		expect(placesIn(40)).toEqual([]);
	});
});
