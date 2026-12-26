import { describe, expect, it } from 'vitest';
import { easierToRead } from '../src/lib/ocr-borders';

type Box = [x0: number, y0: number, x1: number, y1: number, light?: number];
const [width, height] = [900, 600];
/** A page with these boxes on it, black if nothing else is said, on paper that's as light as this. */
function page(boxes: Box[], paper = 250) {
	const data = new Uint8ClampedArray(width * height * 4).fill(255);
	const paint = ([x0, y0, x1, y1, light = 20]: Box) => {
		for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) data.fill(light, (y * width + x) * 4, (y * width + x) * 4 + 3);
	};
	for (const box of [[0, 0, width, height, paper] as Box, ...boxes]) paint(box);
	return { data, width, height };
}
/** How much of a box is dark afterwards. */
function darkIn({ data }: ReturnType<typeof page>, [x0, y0, x1, y1]: Box): number {
	let dark = 0;
	for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) dark += Number(data[(y * width + x) * 4]! < 128);
	return dark / (x1 - x0) / (y1 - y0);
}
/** The letter H: strokes of a letter are as thin as a border, but far shorter. */
const letter = (x: number, y: number): Box[] => [[x, y, x + 3, y + 24], [x + 13, y, x + 16, y + 24], [x, y + 11, x + 16, y + 14]];
const isWhole = (seen: ReturnType<typeof page>, x: number, y: number) => letter(x, y).every((box) => darkIn(seen, box) === 1);

describe('a picture that is easier to read', () => {
	it('has no borders any more, and all its letters', () => {
		const across = [100, 160, 220, 280].map((y): Box => [80, y, 700, y + 3]);
		const down = [80, 200, 697].map((x): Box => [x, 100, x + 3, 283]);
		// One is right beside a border, and one goes through it.
		const letters = [[120, 118], [205, 178], [400, 216]] as const;
		for (const paper of [250, 150]) {
			const seen = page([...across, ...down, ...letters.flatMap(([x, y]) => letter(x, y))], paper);
			expect(easierToRead(seen)).toBe(true);
			for (const [x, y] of letters) expect(isWhole(seen, x, y)).toBe(true);
			for (const [x0, y0, x1, y1] of [...across, ...down]) expect(darkIn(seen, [x0, y0, x1, y1])).toBeLessThan(0.02);
			// What's there instead is paper, not white.
			expect(seen.data[(101 * width + 300) * 4]).toBe(paper);
		}
	});

	it('leaves everything else as it is: words, short lines, and pictures', () => {
		const seen = page([...[100, 130, 160].flatMap((x) => letter(x, 100)), [100, 200, 140, 202], [300, 300, 500, 450]]);
		const before = seen.data.slice();
		expect(easierToRead(seen)).toBe(false);
		expect(seen.data).toEqual(before);
	});

	it('finds lines that slope, and short ones between two others', () => {
		// As in a photo: 14 lower on the right. Each part is where the line is one pixel lower.
		const sloping = (y: number) => Array.from({ length: 14 }, (_, i): Box => [100 + i * 50, y + i, 150 + i * 50, y + i + 3]);
		const seen = page([...sloping(100), ...sloping(140), [300, 104, 303, 146]]);
		expect(easierToRead(seen)).toBe(true);
		expect(darkIn(seen, [90, 90, 810, 170])).toBe(0);
	});

	it('turns white letters on a dark fill into dark ones on white, but no bold letter', () => {
		const white = letter(130, 108).map(([x0, y0, x1, y1]): Box => [x0, y0, x1, y1, 250]);
		const seen = page([[100, 98, 400, 142, 90], ...white, [500, 100, 512, 160], [512, 100, 540, 112], [512, 124, 536, 136], [512, 148, 540, 160]]);
		expect(easierToRead(seen)).toBe(true);
		expect(isWhole(seen, 130, 108)).toBe(true);
		expect(darkIn(seen, [160, 98, 400, 142])).toBe(0);
		expect(darkIn(seen, [500, 100, 512, 160])).toBe(1);
	});
});
