import { describe, expect, it } from 'vitest';
import { bleedTransparent, planarRegion, planTiles, writeTile } from '../src/lib/tiles';

describe('upscaler tiles', () => {
	it('covers every pixel exactly once, with clipped context padding', () => {
		const W = 600;
		const H = 300;
		const tiles = planTiles(W, H, 256, 16);
		expect(tiles).toHaveLength(6);
		const seen = new Uint8Array(W * H);
		for (const t of tiles) {
			expect(t.px).toBeGreaterThanOrEqual(0);
			expect(t.py).toBeGreaterThanOrEqual(0);
			expect(t.px + t.pw).toBeLessThanOrEqual(W);
			expect(t.py + t.ph).toBeLessThanOrEqual(H);
			expect(t.x - t.px).toBeLessThanOrEqual(16);
			for (let y = t.y; y < t.y + t.h; y++) for (let x = t.x; x < t.x + t.w; x++) seen[y * W + x]!++;
		}
		expect(seen.every((v) => v === 1)).toBe(true);
		expect(tiles[1]).toEqual({ x: 256, y: 0, w: 256, h: 256, px: 240, py: 0, pw: 288, ph: 272 });
		expect(() => planTiles(0, 10, 256, 16)).toThrow();
	});

	it('reads planar RGB from a region', () => {
		// 2×2 RGBA: red, green / blue, white
		const rgba = new Uint8ClampedArray([255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 255, 255, 255, 255]);
		expect([...planarRegion(rgba, 2, 1, 0, 1, 2)]).toEqual([0, 1, 1, 1, 0, 1]);
		expect([...planarRegion(rgba, 2, 0, 0, 2, 2)].slice(0, 4)).toEqual([1, 0, 0, 1]);
	});

	it('stitches the model output at 4× and averages it for 2×', () => {
		const tile = { x: 1, y: 0, w: 1, h: 1, px: 0, py: 0, pw: 2, ph: 1 };
		// Model output for a 2×1 padded input at 4×: 8×4 per channel. Left half 0, right half 0, ¼, ½, ¾.
		const mw = 8;
		const mh = 4;
		const data = new Float32Array(3 * mw * mh);
		for (let k = 0; k < 3; k++)
			for (let y = 0; y < mh; y++) for (let x = 4; x < 8; x++) data[k * mw * mh + y * mw + x] = (x - 4) / 4;
		const out4 = new Uint8ClampedArray(8 * 4 * 4);
		writeTile(out4, 8, data, tile, 4, 4);
		// Output pixels (4,0)..(7,0) take the tile's columns: 0, 63.75, 127.5, 191.25 (rounded half to even).
		expect([0, 1, 2, 3].map((i) => out4[(4 + i) * 4])).toEqual([0, 64, 128, 191]);
		expect(out4[0]).toBe(0); // left area untouched (belongs to another tile)
		expect(out4[3]).toBe(0);
		expect(out4[(4 * 4) + 3]).toBe(255);

		const out2 = new Uint8ClampedArray(4 * 2 * 4);
		writeTile(out2, 4, data, tile, 4, 2);
		// 2×2 block averages: (0 + ¼)/2 and (½ + ¾)/2, times 255.
		expect(out2[2 * 4]).toBe(32);
		expect(out2[3 * 4]).toBe(159);
		expect(() => writeTile(out2, 4, data, tile, 4, 3)).toThrow();
	});

	it('bleeds visible colours into transparent pixels without touching alpha', () => {
		// 4×2: row 0 = [transparent, red, transparent, transparent], row 1 fully transparent.
		const px = (r: number, g: number, b: number, a: number) => [r, g, b, a];
		const rgba = new Uint8ClampedArray([
			...px(0, 0, 0, 0),
			...px(200, 10, 10, 255),
			...px(0, 0, 0, 0),
			...px(9, 9, 9, 0),
			...px(0, 0, 0, 0),
			...px(0, 0, 0, 0),
			...px(0, 0, 0, 0),
			...px(0, 0, 0, 0)
		]);
		bleedTransparent(rgba, 4, 2);
		for (let i = 0; i < 8; i++) expect([...rgba.slice(i * 4, i * 4 + 3)], `pixel ${i}`).toEqual([200, 10, 10]);
		expect(rgba[3]).toBe(0);
		expect(rgba[7]).toBe(255);
		const empty = new Uint8ClampedArray(16);
		bleedTransparent(empty, 2, 2);
		expect([...empty]).toEqual(new Array(16).fill(0));
	});
});
