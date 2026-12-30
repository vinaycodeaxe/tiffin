import { describe, expect, it } from 'vitest';
import { doneShare, heardLines, placeLine, speechParts, speechWindows, type Window } from '../src/lib/speech';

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
	it('follows what is heard, and what is read where nobody speaks', () => {
		expect(doneShare({ length: 100, read: 50, found: 50, heard: 0 })).toBeLessThan(0.02);
		expect(doneShare({ length: 100, read: 100, found: 80, heard: 40 })).toBeCloseTo(0.51, 2);
		expect(doneShare({ length: 100, read: 50, found: 0, heard: 0 })).toBe(0.5);
		expect(doneShare({ length: 100, read: 100, found: 80, heard: 80 })).toBe(1);
	});
});
