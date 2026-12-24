import { describe, expect, it } from 'vitest';
import { parseColor } from '../src/lib/color';
import { spriteAtlas, tileGrid } from '../src/lib/image-grid';
import { artSize, averageColour, characterArt, colourKey } from '../src/lib/image-pixels';
import { fitScale, MAX_SCALE, pixelAt, reveal, settle, zoomAt } from '../src/lib/viewport';
import { contactLayout, papers, printPlan, type PrintInput } from '../src/lib/print';

describe('printing', () => {
	const input: PrintInput = {
		mode: 'pixels', width: 3600, height: 2400, ppi: 300, mmWidth: 304.8, mmHeight: 203.2,
		paper: papers[0]!, landscape: true, margin: 6
	};

	it('round-trips a 12 by 8 print and fits the whole image inside A4 margins', () => {
		const size = printPlan(input);
		expect(size.ratio).toBe('3:2');
		expect(size.mmWidth).toBeCloseTo(304.8);
		expect(size.mmHeight).toBeCloseTo(203.2);
		expect(size.fits).toBe(false);
		expect(size.fit).toMatchObject({ width: 285, height: 190 });
		expect(size.fitPpi).toBeCloseTo(3600 * 25.4 / 285);
		expect(printPlan({ ...input, mode: 'paper', width: 0, height: 0 })).toMatchObject({ width: 3600, height: 2400 });
		expect(printPlan({ ...input, mode: 'density', mmWidth: 152.4 }).ppi).toBeCloseTo(600);
		for (const fields of [{ margin: 105 }, { width: 0 }, { height: 7.5 }, { ppi: NaN }]) expect(printPlan({ ...input, ...fields }).error).toBeTruthy();
	});

	it('starts the next page in the same cell and never allocates an empty last page', () => {
		const layout = contactLayout(papers[0]!, false, 3, 4, 24);
		expect(layout.pages).toBe(2);
		expect(layout.cells![12]).toEqual({ ...layout.cells![0], index: 12 });
		expect(contactLayout(papers[0]!, false, 3, 0, 24).error).toBeTruthy();
	});
});

it('assigns each source pixel to exactly one row-major tile including one-pixel edges', () => {
	for (const [width, height, cols, rows] of [[101, 67, 3, 2], [4, 3, 4, 3], [1, 13, 1, 12]] as const) {
		const pixels = new Uint8Array(width * height);
		const grid = tileGrid({width, height}, cols, rows);
		for (const t of grid.tiles!) {
			for (let y = t.y; y < t.y + t.height; y++)
				for (let x = t.x; x < t.x + t.width; x++) pixels[y * width + x]!++;
		}
		expect(pixels.every(n => n === 1)).toBe(true);
	}
	for (const n of [0, 2.5, 5, NaN]) expect(tileGrid({ width: 4, height: 8 }, n, 2).error).toBeTruthy();
});

it('packs without overlaps or name collisions and rejects overflow before allocating', () => {
	const items = [{width: 9,height: 4}, {width: 5,height: 6}, {width: 3,height: 5}].map(size => ({name:'leaf.png', ...size}));
	const atlas = spriteAtlas(items, 10, 2, 120);
	expect(atlas).toMatchObject({ width: 10, height: 12, sprites: [
		{index: 0, x:0,y:8}, {index: 1,x:0,y:0}, {index:2,x:7,y:0}
	] });
	expect(spriteAtlas(items, 10, 2, 119).error).toMatch(/fit/);
	expect(spriteAtlas(items, 8, 2, 1000).error).toMatch(/width/);
});

it('keys exact RGB values and feathers only by reducing the original alpha', () => {
	const data = new Uint8ClampedArray([0,255,0,255, 51,255,0,128, 255,0,0,90, 0,0,0,0]);
	const green = parseColor('#00ff00')!;
	colourKey(data, green, 0, 0);
	expect(data.filter((_,i) => i%4 === 3)).toEqual(new Uint8ClampedArray([0,128,90,0]));
	colourKey(data, green, 0, 20);
	expect(data[7]).toBe(74);
	expect(data[11]).toBe(90);
});

it('retains trailing spaces, line breaks and midtones in monospaced art', () => {
	expect(artSize(300, 200, 60)).toEqual({ columns: 60, rows: 20 });
	expect(artSize(1, 900, 80).error).toBeTruthy();
	const gray = new Uint8ClampedArray([0, 255, 128, 64].flatMap(n => [n,n,n,255]));
	expect(characterArt(gray, 2, '@+. ', 100)).toBe('@ \n.+');
	expect(characterArt(gray, 2, '@+. ', 250)).toBe('@ \n.@');
});

describe('picking a colour', () => {
	const image = { width: 400, height: 300 };
	const box = { width: 200, height: 200 };
	const fitted = settle({ scale: 0, x: 0, y: 0 }, image, box);

	it('averages an area to one whole colour, weighing by opacity', () => {
		const average = (...pixels: number[][]) => {
			const { r, g, b, alpha } = averageColour(new Uint8ClampedArray(pixels.flat()));
			return [r, g, b, alpha].map((v) => v * 255);
		};
		expect(average([7, 130, 255, 255])).toEqual([7, 130, 255, 255]);
		expect(average([10, 20, 30, 255], [11, 22, 34, 255])).toEqual([11, 21, 32, 255]);
		// A clear pixel has no colour of its own to add.
		expect(average([200, 0, 0, 255], [0, 0, 0, 0])).toEqual([200, 0, 0, 128]);
		expect(average([9, 9, 9, 0])).toEqual([0, 0, 0, 0]);
	});

	it('starts with the whole picture, centred, and enlarges icons', () => {
		expect(fitted).toEqual({ scale: 0.5, x: 0, y: 25 });
		expect(fitScale({ width: 16, height: 16 }, box)).toBe(12.5);
		expect(fitScale({ width: 1, height: 1 }, box)).toBe(MAX_SCALE);
		expect(pixelAt(fitted, { x: 0, y: 25 }, image)).toEqual({ x: 0, y: 0 });
		expect(pixelAt(fitted, { x: 199.9, y: 174.9 }, image)).toEqual({ x: 399, y: 299 });
		expect(pixelAt(fitted, { x: 100, y: 24.9 }, image)).toBeNull();
	});

	it('zooms about the pointer, never past an edge or below the whole picture', () => {
		const at = { x: 120, y: 110 };
		const before = pixelAt(fitted, at, image);
		const near = zoomAt(fitted, 8, at, image, box);
		expect(near.scale).toBe(4);
		expect(pixelAt(near, at, image)).toEqual(before);
		expect(zoomAt(near, 1000, at, image, box).scale).toBe(MAX_SCALE);
		expect(zoomAt(near, 0, at, image, box)).toEqual(fitted);
		expect(settle({ ...near, x: 5000, y: -5000 }, image, box)).toEqual({ scale: 4, x: 0, y: 200 - 1200 });
	});

	it('moves just enough to keep the picked pixel in sight', () => {
		const near = zoomAt(fitted, 8, { x: 0, y: 25 }, image, box);
		expect(reveal(near, { x: 30, y: 30 }, image, box)).toEqual(near);
		const far = reveal(near, { x: 399, y: 150 }, image, box);
		expect(far.x).toBe(200 - 1600);
		const spot = { x: far.x + 399 * 4, y: far.y + 150 * 4 };
		expect(spot.x >= 0 && spot.x + 4 <= 200 && spot.y >= 0 && spot.y + 4 <= 200).toBe(true);
	});
});
