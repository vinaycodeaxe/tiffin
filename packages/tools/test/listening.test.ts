import { describe, expect, it } from 'vitest';
import { heardUntil, MARGIN, newLines, WINDOW, windowCount, type Reader } from '../src/media/listening';

describe('windows', () => {
	it('are as many as transformers.js cuts', () => {
		/** The way its speech pipeline does it, in samples. */
		const cut = (samples: number) => {
			const [window, jump] = [WINDOW * 16_000, (WINDOW - 2 * MARGIN) * 16_000];
			let count = 1;
			for (let offset = 0; offset + window < samples; offset += jump) count++;
			return count;
		};
		for (const samples of [1600, 480_000, 480_001, 799_999, 800_000, 800_001, 2_969_600, 108_352_000])
			expect(windowCount(samples / 16_000), `${samples}`).toBe(cut(samples));
	});

	it('tell how far it is, up to the end', () => {
		expect([0, 1, 2, 3].map((done) => heardUntil(done, 62))).toEqual([0, 25, 45, 62]);
		expect([0, 1].map((done) => heardUntil(done, 12.5))).toEqual([0, 12.5]);
	});
});

describe('newLines', () => {
	/** Below 100 a word, from there a sign that nobody reads, from 1000 time marks. */
	const reader: Reader = {
		timestamp_begin: 1000,
		decode(tokens) {
			// As the real one does.
			if (!tokens.length) throw new Error('token_ids must be a non-empty array of integers.');
			return tokens.map((t) => (t < 100 ? ` w${t}` : '')).join('');
		}
	};
	const mark = (second: number) => 1000 + Math.round(second * 50);
	/** Start, words and end of each line, or no end. */
	const window = (...lines: [number, number[], number?][]) => [
		100,
		101,
		...lines.flatMap(([start, words, end]) => [mark(start), ...words, ...(end === undefined ? [] : [mark(end)])]),
		102
	];
	const read = (tokens: number[], index: number, after = 0, seconds = 62) =>
		newLines(tokens, index, seconds, after, reader).map(({ at, end, text }) => [Number(at.toFixed(2)), Number(end.toFixed(2)), text]);

	it('come with their place in the recording, each from the one window that is there for it', () => {
		expect(read(window([0, [1, 2], 6.5], [6.5, [3], 24], [24, [4], 28], [28, [5], 30]), 0)).toEqual([
			[0, 6.5, 'w1 w2'],
			[6.5, 24, 'w3'],
			[24, 28, 'w4']
		]);
		// The next window starts at 20 s.
		expect(read(window([0, [3], 4], [4, [4], 8], [8, [5], 11], [11, [6], 29.5]), 1, 28)).toEqual([
			[28, 31, 'w5'],
			[31, 49.5, 'w6']
		]);
	});

	it('leave out what an earlier window has shown as part of a longer line', () => {
		expect(read(window([0, [3], 5.4], [5.4, [4], 9], [9, [5], 12]), 1, 29)).toEqual([[29, 32, 'w5']]);
	});

	it('last until the window ends when the model sets no end, and are not from after the recording', () => {
		expect(read(window([2, [1, 2]]), 0)).toEqual([[2, 30, 'w1 w2']]);
		expect(read(window([5, [1], 21], [21, [2], 22.5], [23, [3], 25]), 2, 44)).toEqual([
			[45, 61, 'w1'],
			[61, 62.5, 'w2']
		]);
		expect(read(window(), 0)).toEqual([]);
	});
});
