import { describe, expect, it } from 'vitest';
import { collageLayout } from '../src/lib/collage';
import { padJpeg, setJpegDpi } from '../src/lib/jpeg';
import {
	customSpec,
	cutMarks,
	estimateCrown,
	faceLandmarks,
	mapPoint,
	PHOTO_SPECS,
	placeFace,
	printSize,
	sheetLayout,
	SHEETS,
	uncoveredEdges,
	unmapPoint
} from '../src/lib/passport';
import { compose, hexColour, inkAlpha, inkBounds, inkColour, luminance, paperLevel, removeSpecks } from '../src/lib/signature';
import { anchor, rotatedBounds, tileGrid, watermarkOptions } from '../src/lib/watermark';

describe('passport geometry', () => {
	const face = { eye: [500, 400] as [number, number], roll: 0, chin: 600 };
	const india = PHOTO_SPECS.find((s) => s.id === 'in-passport')!;

	it('scales the head to the spec and puts the crown at the top margin', () => {
		const p = placeFace(face, 200, india);
		const crown = mapPoint(p, [500, 200]);
		const chin = mapPoint(p, [500, 600]);
		expect(chin[1] - crown[1]).toBeCloseTo(india.head * india.h, 6);
		expect(crown[1]).toBeCloseTo(india.top * india.h, 6);
		expect(crown[0]).toBeCloseTo(india.w / 2, 6);
	});

	it('levels a tilted head around the eyes', () => {
		const tilted = faceLandmarks({ x: 400, y: 300, w: 200, h: 300 }, [
			[450, 390],
			[550, 410]
		]);
		expect(tilted.roll).toBeCloseTo(Math.atan2(20, 100), 6);
		const p = placeFace(tilted, 200, india);
		const [l, r] = [mapPoint(p, [450, 390]), mapPoint(p, [550, 410])];
		expect(l[1]).toBeCloseTo(r[1], 6);
		const back = unmapPoint(p, mapPoint(p, [123, 456]));
		expect(back[0]).toBeCloseTo(123, 6);
		expect(back[1]).toBeCloseTo(456, 6);
	});

	it('ignores implausible tilts and falls back without landmarks', () => {
		expect(faceLandmarks({ x: 0, y: 0, w: 100, h: 100 }, [[0, 0], [10, 50]]).roll).toBe(0);
		const fallback = faceLandmarks({ x: 100, y: 100, w: 200, h: 200 });
		expect(fallback.eye).toEqual([200, 180]);
		expect(fallback.chin).toBe(300);
	});

	it('trusts a measured hair line only within anatomical limits', () => {
		// Eyes at 400, chin at 600: the skull top is about 200 px above the eyes.
		expect(estimateCrown(400, 600)).toBeCloseTo(176, 6);
		expect(estimateCrown(400, 600, 185)).toBe(185);
		expect(estimateCrown(400, 600, 10)).toBeCloseTo(110, 6);
		expect(estimateCrown(400, 600, 350)).toBeCloseTo(210, 6);
	});

	it('flags edges that fall outside the source photo', () => {
		const p = placeFace(face, 200, india);
		expect(uncoveredEdges(p, 1000, 1000, india.w, india.h)).toEqual({ top: false, bottom: false, sides: false });
		const tight = uncoveredEdges(p, 1000, 620, india.w, india.h);
		expect(tight.bottom).toBe(true);
		expect(tight.top).toBe(false);
	});

	it('builds custom specs and print sizes', () => {
		const c = customSpec(400, 500, 75);
		expect(c).toMatchObject({ w: 400, h: 500, head: 0.75 });
		expect(c.top).toBeCloseTo(0.095, 6);
		expect(customSpec(400, 500, 150).head).toBe(0.9);
		expect(printSize(india)).toEqual([35, 45]);
		expect(printSize(PHOTO_SPECS.find((s) => s.id === 'in-bank')!)).toEqual([35, 40.25]);
	});

	it('fits eight 35×45 mm photos on a 4×6 in print, two 2×2 in', () => {
		const four = sheetLayout(SHEETS['4x6'], [35, 45]);
		expect(four).toMatchObject({ landscape: true, cols: 4, rows: 2 });
		expect(four.cells).toHaveLength(8);
		for (const [x, y] of four.cells) {
			expect(x).toBeGreaterThanOrEqual(2);
			expect(y).toBeGreaterThanOrEqual(2);
			expect(x + 35).toBeLessThanOrEqual(four.w - 2 + 1e-9);
			expect(y + 45).toBeLessThanOrEqual(four.h - 2 + 1e-9);
		}
		expect(sheetLayout(SHEETS['4x6'], [50.8, 50.8]).cells).toHaveLength(2);
		expect(sheetLayout(SHEETS.a4, [35, 45]).cells.length).toBeGreaterThanOrEqual(25);
	});

	it('draws cut marks only in the gaps and margins', () => {
		const layout = sheetLayout(SHEETS['4x6'], [35, 45]);
		const marks = cutMarks(layout, [35, 45]);
		expect(marks.length).toBeGreaterThan(0);
		for (const [x1, y1, x2, y2] of marks) {
			for (const [x, y] of layout.cells) {
				const inside = (px: number, py: number) => px > x + 0.01 && px < x + 35 - 0.01 && py > y + 0.01 && py < y + 45 - 0.01;
				expect(inside((x1 + x2) / 2, (y1 + y2) / 2)).toBe(false);
			}
		}
	});
});

describe('jpeg container edits', () => {
	const jfif = () =>
		new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0, 0xff, 0xdb, 0, 4, 1, 2, 0xff, 0xd9]);

	it('sets the DPI in an existing JFIF header', () => {
		const out = setJpegDpi(jfif(), 300);
		expect(out.length).toBe(jfif().length);
		expect([...out.subarray(13, 18)]).toEqual([1, 1, 44, 1, 44]);
	});

	it('inserts a JFIF header when there is none', () => {
		const bare = new Uint8Array([0xff, 0xd8, 0xff, 0xdb, 0, 4, 1, 2, 0xff, 0xd9]);
		const out = setJpegDpi(bare, 600);
		expect([...out.subarray(0, 4)]).toEqual([0xff, 0xd8, 0xff, 0xe0]);
		expect(String.fromCharCode(...out.subarray(6, 11))).toBe('JFIF\0');
		expect((out[14]! << 8) | out[15]!).toBe(600);
		expect([...out.subarray(20)]).toEqual([...bare.subarray(2)]);
	});

	it('pads to a minimum size after the APP segments, leaving the image intact', () => {
		const src = jfif();
		const out = padJpeg(src, 70_000);
		expect(out.length).toBeGreaterThanOrEqual(70_000);
		expect([...out.subarray(0, 20)]).toEqual([...src.subarray(0, 20)]);
		expect([out[20], out[21]]).toEqual([0xff, 0xfe]);
		// Walk the segments: every comment has a valid length and the original data follows.
		let pos = 20;
		while (out[pos + 1] === 0xfe) pos += 2 + ((out[pos + 2]! << 8) | out[pos + 3]!);
		expect([...out.subarray(pos)]).toEqual([...src.subarray(20)]);
		expect(padJpeg(src, 10)).toBe(src);
	});
});

describe('signature extraction', () => {
	/** White paper with a gradient shadow and a dark stroke, as RGBA. */
	function page(w: number, h: number, ink: [number, number, number] = [30, 50, 160]) {
		const rgba = new Uint8ClampedArray(w * h * 4);
		for (let y = 0; y < h; y++) {
			for (let x = 0; x < w; x++) {
				const o = (y * w + x) * 4;
				const paper = 235 - (x / w) * 70;
				const stroke = y >= 40 && y < 46 && x >= 20 && x < 180;
				const c = stroke ? ink : [paper, paper, paper];
				rgba[o] = c[0]!;
				rgba[o + 1] = c[1]!;
				rgba[o + 2] = c[2]!;
				rgba[o + 3] = 255;
			}
		}
		rgba.set([20, 20, 20, 255], (5 * w + 5) * 4);
		return rgba;
	}

	it('separates ink from shaded paper', () => {
		const rgba = page(200, 100);
		const lum = luminance(rgba, 200, 100);
		const paper = paperLevel(lum, 200, 100);
		expect(paper[50 * 200 + 10]!).toBeGreaterThan(225);
		expect(paper[50 * 200 + 190]!).toBeLessThan(180);
		const alpha = inkAlpha(lum, paper, 50);
		expect(alpha[42 * 200 + 100]).toBe(255);
		expect(alpha[70 * 200 + 190]).toBe(0);
		expect(alpha[70 * 200 + 10]).toBe(0);
	});

	it('removes specks, crops tightly and keeps the pen colour', () => {
		const rgba = page(200, 100);
		const lum = luminance(rgba, 200, 100);
		const alpha = inkAlpha(lum, paperLevel(lum, 200, 100), 50);
		expect(alpha[5 * 200 + 5]).toBe(255);
		expect(removeSpecks(alpha, 200, 100, 8)).toBe(1);
		expect(alpha[5 * 200 + 5]).toBe(0);
		const box = inkBounds(alpha, 200, 100)!;
		expect(box.x).toBeLessThanOrEqual(20);
		expect(box.x).toBeGreaterThan(10);
		expect(box.y + box.h).toBeLessThan(60);
		const colour = inkColour(rgba, alpha);
		expect(colour[2]).toBeGreaterThan(colour[0] * 2);
		const px = compose(alpha, 200, box, hexColour('#112233'));
		expect(px.length).toBe(box.w * box.h * 4);
		expect([...px.subarray(0, 4)]).toEqual([0x11, 0x22, 0x33, 0]);
	});

	it('finds no ink on a blank page and darkens washed-out pens', () => {
		const blank = new Uint8ClampedArray(64 * 64 * 4).fill(240);
		const lum = luminance(blank, 64, 64);
		expect(inkBounds(inkAlpha(lum, paperLevel(lum, 64, 64), 50), 64, 64)).toBeNull();
		expect(inkColour(new Uint8ClampedArray([150, 150, 150, 255]), new Uint8Array([255]))).toEqual([70, 70, 70]);
		expect(hexColour('nope')).toEqual([17, 24, 39]);
	});
});

describe('watermark placement', () => {
	it('anchors marks in corners, edges and the centre', () => {
		expect(anchor('tl', 1000, 800, 100, 50, 10)).toEqual([60, 35]);
		expect(anchor('br', 1000, 800, 100, 50, 10)).toEqual([940, 765]);
		expect(anchor('c', 1000, 800, 100, 50, 10)).toEqual([500, 400]);
		expect(anchor('b', 1000, 800, 100, 50, 10)).toEqual([500, 765]);
		expect(anchor('r', 1000, 800, 100, 50, 10)).toEqual([940, 400]);
	});

	it('measures rotated marks', () => {
		const b = rotatedBounds(100, 20, 90);
		expect(b.w).toBeCloseTo(20, 6);
		expect(b.h).toBeCloseTo(100, 6);
		expect(rotatedBounds(100, 20, 0)).toEqual({ w: 100, h: 20 });
	});

	it('tiles past every corner of the image, whatever the angle', () => {
		const tiles = tileGrid(1200, 800, 200, 40);
		const reach = Math.hypot(600, 400);
		for (const [cx, cy] of [
			[-1, -1],
			[1, -1],
			[-1, 1],
			[1, 1]
		]) {
			expect(tiles.some(([x, y]) => Math.sign(x) === cx && Math.sign(y) === cy && Math.hypot(x, y) > reach)).toBe(true);
		}
	});

	it('reads params with safe defaults', () => {
		expect(watermarkOptions({ opacity: 40, size: 20, position: 'nowhere', outline: false })).toMatchObject({
			opacity: 0.4,
			size: 0.2,
			position: 'br',
			outline: false
		});
	});
});

describe('collage layout', () => {
	const sizes = [
		{ w: 400, h: 300 },
		{ w: 300, h: 400 },
		{ w: 800, h: 600 }
	];

	it('lines photos up side by side at one height', () => {
		const c = collageLayout(sizes, { layout: 'row', columns: 0, width: 1000, gap: 10, fit: 'fill' });
		expect(c.W).toBe(1000);
		expect(new Set(c.cells.map((p) => p.dh)).size).toBe(1);
		const last = c.cells.at(-1)!;
		expect(Math.abs(last.dx + last.dw - 990)).toBeLessThanOrEqual(1);
		expect(c.cells.every((p) => p.sw > 0 && p.sx === 0)).toBe(true);
	});

	it('stacks photos at full width', () => {
		const c = collageLayout(sizes, { layout: 'column', columns: 0, width: 520, gap: 10, fit: 'fill' });
		expect(c.cells.map((p) => p.dw)).toEqual([500, 500, 500]);
		expect(c.cells[1]!.dh).toBe(Math.round(10 + 375 + 10 + 667) - Math.round(10 + 375 + 10));
		expect(c.H).toBe(Math.round(10 + 375 + 10 + 666.67 + 10 + 375 + 10));
	});

	it('fills grid cells (keeping the top of tall photos) and centres a short last row', () => {
		const c = collageLayout(sizes, { layout: 'grid', columns: 2, width: 1010, gap: 10, fit: 'fill' });
		expect(c.cells.map((p) => p.dw)).toEqual([490, 490, 490]);
		const tall = c.cells[1]!;
		expect(tall.sx).toBe(0);
		expect(tall.sh).toBeLessThan(400);
		expect(tall.sy).toBeCloseTo((400 - tall.sh) * 0.35, 6);
		const third = c.cells[2]!;
		expect(third.dx).toBe(Math.round(10 + 250));
	});

	it('fits whole photos inside cells', () => {
		const c = collageLayout(sizes, { layout: 'grid', columns: 3, width: 1000, gap: 0, fit: 'fit' });
		const tall = c.cells[1]!;
		expect(tall.sw).toBe(300);
		expect(tall.dw).toBeLessThan(tall.dh);
	});

	it('scales down instead of exceeding the canvas limit', () => {
		const many = Array.from({ length: 30 }, () => ({ w: 1000, h: 3000 }));
		const c = collageLayout(many, { layout: 'column', columns: 0, width: 4000, gap: 20, fit: 'fill', maxPixels: 16_000_000 });
		expect(c.W * c.H).toBeLessThanOrEqual(16_000_000);
		expect(c.W).toBeLessThan(4000);
	});
});
