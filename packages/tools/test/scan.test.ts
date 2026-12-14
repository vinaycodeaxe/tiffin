import { describe, expect, it } from 'vitest';
import { area, cornerKey, enhance, findQuad, FULL, homography, isConvex, orderQuad, otsu, parseCorners, project, quadSize, warp, type Point, type Quad } from '../src/lib/scan';

/** A dark table with a bright, slightly rotated sheet of paper on it. */
function photo(w: number, h: number, paper: Point[], background = 60): Uint8ClampedArray {
	const px = new Uint8ClampedArray(w * h * 4);
	const inside = (x: number, y: number) => {
		let ok = true;
		for (let i = 0; i < 4; i++) {
			const [ax, ay] = paper[i]!;
			const [bx, by] = paper[(i + 1) % 4]!;
			if ((bx - ax) * (y - ay) - (by - ay) * (x - ax) < 0) ok = false;
		}
		return ok;
	};
	for (let y = 0; y < h; y++)
		for (let x = 0; x < w; x++) {
			const v = inside(x + 0.5, y + 0.5) ? 235 : background;
			px.set([v, v, v, 255], (y * w + x) * 4);
		}
	return px;
}

describe('page detection', () => {
	const paper: Point[] = [
		[40, 20],
		[170, 35],
		[160, 135],
		[30, 120]
	];

	it('finds the corners of a sheet on a darker surface', () => {
		const q = findQuad(photo(200, 150, paper), 200, 150)!;
		expect(q).not.toBeNull();
		q.forEach(([x, y], i) => {
			expect(Math.abs(x * 199 - paper[i]![0])).toBeLessThan(4);
			expect(Math.abs(y * 149 - paper[i]![1])).toBeLessThan(4);
		});
	});

	it('gives up on a plain photo instead of guessing', () => {
		expect(findQuad(new Uint8ClampedArray(100 * 80 * 4).fill(200), 100, 80)).toBeNull();
		expect(findQuad(photo(100, 80, [[0, 0], [100, 0], [100, 80], [0, 80]]), 100, 80)).toBeNull();
	});

	it('orders, measures and validates quadrilaterals', () => {
		expect(orderQuad([[1, 1], [0, 0], [0, 1], [1, 0]])).toEqual(FULL);
		expect(area(FULL)).toBe(1);
		expect(isConvex(FULL)).toBe(true);
		expect(isConvex([[0, 0], [1, 1], [1, 0], [0, 1]])).toBe(false);
		expect(otsu(new Uint8Array([10, 10, 10, 200, 200, 200]))).toBeGreaterThanOrEqual(10);
		expect(otsu(new Uint8Array([10, 10, 10, 200, 200, 200]))).toBeLessThan(200);
	});
});

describe('perspective', () => {
	it('maps corners exactly with a homography', () => {
		const from: Point[] = [[0, 0], [100, 0], [100, 50], [0, 50]];
		const to: Point[] = [[10, 5], [90, 15], [95, 70], [5, 60]];
		const H = homography(from, to);
		from.forEach((p, i) => {
			const [x, y] = project(H, p[0], p[1]);
			expect(x).toBeCloseTo(to[i]![0], 6);
			expect(y).toBeCloseTo(to[i]![1], 6);
		});
	});

	it('flattens a page to the size of its longer edges', () => {
		const q: Quad = [[40, 20], [170, 35], [160, 135], [30, 120]];
		expect(quadSize(q)).toEqual({ width: 131, height: 100 });
		const src = photo(200, 150, q);
		const out = warp({ data: src, width: 200, height: 150 }, q, 120, 90);
		// The middle of the flattened page is paper white.
		const mid = ((45 * 120 + 60) * 4);
		expect(out[mid]).toBeGreaterThan(200);
		expect(out[mid + 3]).toBe(255);
	});
});

describe('enhancement', () => {
	it('makes paper white and text black in black & white mode', () => {
		const w = 40;
		const h = 40;
		const px = new Uint8ClampedArray(w * h * 4);
		for (let i = 0; i < w * h; i++) {
			const text = i % w > 18 && i % w < 22;
			const v = text ? 70 : 170;
			px.set([v, v, v, 255], i * 4);
		}
		enhance(px, w, h, 'bw');
		expect(px[(20 * w + 20) * 4]).toBe(0);
		expect(px[(20 * w + 5) * 4]).toBe(255);
	});

	it('brightens grey paper in colour mode', () => {
		const px = new Uint8ClampedArray(10 * 10 * 4);
		for (let i = 0; i < 100; i++) px.set(i < 5 ? [20, 20, 20, 255] : [180, 170, 160, 255], i * 4);
		enhance(px, 10, 10, 'color');
		expect(px[50 * 4]).toBeGreaterThan(245);
		expect(px[50 * 4 + 2]).toBeGreaterThan(245);
		expect(px[0]).toBeLessThan(40);
	});
});

describe('saved corners', () => {
	it('parses only valid corner sets and hides file names', () => {
		expect(parseCorners('{"k":[[0,0],[1,0],[1,1],[0,1]],"bad":[[0,0]]}')).toEqual({ k: FULL });
		expect(parseCorners('oops')).toEqual({});
		const key = cornerKey({ name: 'passport-scan.jpg', blob: new Blob(['abc']) });
		expect(key).toMatch(/^[0-9a-z]+$/);
		expect(key).not.toContain('passport');
		expect(cornerKey({ name: 'passport-scan.jpg', blob: new Blob(['abcd']) })).not.toBe(key);
	});
});
