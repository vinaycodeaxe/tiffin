import { describe, expect, it } from 'vitest';
import { areaFor, follow, TALLEST, toRows, toScroll } from './scroll';

const view = 600;
// Rows of 24 pixels for 16 bytes each: a small file, 50 MB and 20 GB.
const heights = [30_000, 78_000_000, 30_000_000_000];

describe('scrolling through long files', () => {
	it('gets everywhere, and back to the same place', () => {
		for (const height of heights) {
			expect(areaFor(height)).toBeLessThanOrEqual(TALLEST);
			expect(toRows(0, height, view)).toBe(0);
			expect(toRows(areaFor(height) - view, height, view)).toBe(height - view);
			for (const part of [0, 0.00001, 0.01, 0.3, 0.5, 0.9, 0.99999, 1]) {
				const top = (height - view) * part;
				expect(
					Math.abs(toRows(toScroll(top, height, view), height, view) - top),
					`${height} ${part}`
				).toBeLessThan(0.01);
			}
		}
	});

	it('moves by single pixels under a wheel, wherever it is', () => {
		for (const height of heights)
			for (const part of [0.2, 0.5, 0.8]) {
				const top = Math.round((height - view) * part);
				const last = toScroll(top, height, view);
				for (const step of [-120, -1, 3, 900])
					expect(
						follow(top, last, last + step, height, view),
						`${height} ${part} ${step}`
					).toBeCloseTo(top + step, 3);
			}
	});

	it('goes to the place of the scroll bar when that is dragged, and to both ends', () => {
		const [, , height] = heights as [number, number, number];
		const half = (TALLEST - view) / 2;
		expect(follow(0, 0, half, height, view)).toBeCloseTo((height - view) / 2, 0);
		// A few pixels from the start of the area there can still be much above.
		expect(follow(3000, 40, 0, height, view)).toBe(0);
		expect(follow(height - 9000, TALLEST - view - 30, TALLEST - view, height, view)).toBe(
			height - view
		);
	});

	it('doesn’t move what fits on the screen', () => {
		expect(toRows(50, 400, view)).toBe(0);
		expect(toScroll(50, 400, view)).toBe(0);
	});
});
