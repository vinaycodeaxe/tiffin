import { describe, expect, it } from 'vitest';
import { crc32 } from 'node:zlib';
import { collageLayout } from '../src/lib/collage';
import { setDpi } from '../src/lib/dpi';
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
import { compose, hexColour, inkAlpha, inkBounds, inkColour, likeness, luminance, paperLevel, removeSpecks, stackedSignatures, stackLayout } from '../src/lib/signature';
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

	it('finds the JFIF header after the EXIF block an Android phone puts first', () => {
		const exif = [0xff, 0xe1, 0, 8, 0x45, 0x78, 0x69, 0x66, 0, 0];
		const src = new Uint8Array([0xff, 0xd8, ...exif, ...jfif().subarray(2)]);
		const out = setJpegDpi(src, 300);
		expect(out.length).toBe(src.length);
		expect([...out.subarray(13 + exif.length, 18 + exif.length)]).toEqual([1, 1, 44, 1, 44]);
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

describe('print resolution', () => {
	const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0));
	const be = (n: number, size: number) => Array.from({ length: size }, (_, i) => (n >>> (8 * (size - 1 - i))) & 255);
	const picture = [0xff, 0xdb, 0, 4, 1, 2, 0xff, 0xda, 0, 2, 9, 8, 7, 0xff, 0xd9];
	const segment = (marker: number, body: number[]) => [0xff, marker, ...be(body.length + 2, 2), ...body];

	/** A TIFF block with an orientation and a resolution of 72 per centimetre. */
	function exif(le: boolean) {
		const n = (value: number, size: number) => (le ? be(value, size).reverse() : be(value, size));
		const entry = (tag: number, type: number, value: number[]) => [...n(tag, 2), ...n(type, 2), ...n(1, 4), ...value];
		return [
			...ascii(le ? 'II' : 'MM'), ...n(42, 2), ...n(8, 4), ...n(4, 2),
			...entry(0x0112, 3, [...n(6, 2), 0, 0]),
			...entry(0x011a, 5, n(62, 4)),
			...entry(0x011b, 5, n(70, 4)),
			...entry(0x0128, 3, [...n(3, 2), 0, 0]),
			...n(0, 4), ...n(720, 4), ...n(10, 4), ...n(720, 4), ...n(10, 4)
		];
	}

	it.each([true, false])('keeps the EXIF copy in a photo in step, little-endian: %s', (le) => {
		const src = new Uint8Array([0xff, 0xd8, ...segment(0xe1, [...ascii('Exif\0\0'), ...exif(le)]), ...picture]);
		const out = setDpi(src, 'image/jpeg', 300)!;
		expect([...out.subarray(6, 18)]).toEqual([...ascii('JFIF\0'), 1, 1, 1, ...be(300, 2), ...be(300, 2)]);
		const view = new DataView(out.buffer, 20 + 10);
		const resolution = [62, 70].map((at) => view.getUint32(at, le) / view.getUint32(at + 4, le));
		expect([...resolution, view.getUint16(10 + 3 * 12 + 8, le)]).toEqual([300, 300, 2]);
		expect(view.getUint16(10 + 8, le)).toBe(6);
		expect([...out.subarray(-picture.length)]).toEqual(picture);
		// The file handed in is not touched.
		expect([...src.subarray(12, 12 + 78)]).toEqual(exif(le));
	});

	it('corrects the resolution Photoshop saved for itself', () => {
		const block = (id: number, name: string, data: number[]) => [...ascii('8BIM'), ...be(id, 2), name.length, ...ascii(name), ...(name.length % 2 ? [] : [0]), ...be(data.length, 4), ...data, ...(data.length % 2 ? [0] : [])];
		const old = [...be(72 * 65536, 4), 0, 2, 0, 1, ...be(72 * 65536, 4), 0, 2, 0, 1];
		const src = new Uint8Array([0xff, 0xd8, ...segment(0xed, [...ascii('Photoshop 3.0\0'), ...block(0x0404, 'odd', [1, 2, 3]), ...block(0x03ed, '', old)]), ...picture]);
		const out = [...setDpi(src, 'image/jpeg', 200)!];
		expect(out.slice(-picture.length - 16, -picture.length)).toEqual([...be(200 * 65536, 4), 0, 1, 0, 1, ...be(200 * 65536, 4), 0, 1, 0, 1]);
	});

	it('writes one valid pHYs chunk before the picture data of a PNG', () => {
		const chunk = (type: string, data: number[]) => [...be(data.length, 4), ...ascii(type), ...data, ...be(crc32(new Uint8Array([...ascii(type), ...data])), 4)];
		const signature = [0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10];
		const [header, data, end] = [chunk('IHDR', [0, 0, 0, 2, 0, 0, 0, 2, 8, 2, 0, 0, 0]), chunk('IDAT', [5, 6, 7]), chunk('IEND', [])];
		const phys = chunk('pHYs', [...be(11811, 4), ...be(11811, 4), 1]);
		const write = (...parts: number[][]) => [...setDpi(new Uint8Array([signature, ...parts].flat()), 'image/png', 300)!];
		expect(write(header, data, end)).toEqual([signature, header, phys, data, end].flat());
		expect(write(header, chunk('gAMA', [0, 0, 177, 143]), chunk('pHYs', [0, 0, 11, 19, 0, 0, 11, 19, 1]), data, end)).toEqual([signature, header, phys, chunk('gAMA', [0, 0, 177, 143]), data, end].flat());
		// macOS screenshots carry an EXIF copy: it changes too, with a new checksum.
		const old = exif(false);
		const now = exif(false);
		now.splice(62, 16, ...be(300, 4), ...be(1, 4), ...be(300, 4), ...be(1, 4));
		now[10 + 3 * 12 + 9] = 2;
		expect(write(header, chunk('eXIf', old), data, end)).toEqual([signature, header, phys, chunk('eXIf', now), data, end].flat());
	});

	it('does not add a header that would change the colours of an RGB JPEG', () => {
		const adobe = (transform: number) => segment(0xee, [...ascii('Adobe'), 0, 100, 0, 0, 0, 0, transform]);
		const frame = segment(0xc0, [8, 0, 2, 0, 2, 3, 1, 0x11, 0, 2, 0x11, 0, 3, 0x11, 0]);
		const file = (transform: number) => new Uint8Array([0xff, 0xd8, ...adobe(transform), ...frame, ...picture]);
		expect(setDpi(file(0), 'image/jpeg', 300)).toBeNull();
		expect([...setDpi(file(1), 'image/jpeg', 300)!.subarray(6, 11)]).toEqual(ascii('JFIF\0'));
	});

	it('leaves other formats and damaged EXIF alone', () => {
		expect(setDpi(new Uint8Array([1, 2, 3]), 'image/webp', 300)).toBeNull();
		const cut = new Uint8Array([0xff, 0xd8, ...segment(0xe1, [...ascii('Exif\0\0'), ...exif(true).slice(0, 30)]), ...picture]);
		expect([...setDpi(cut, 'image/jpeg', 300)!.subarray(-picture.length)]).toEqual(picture);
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

describe('three signatures', () => {
	const W = 300;
	const H = 400;
	/** Ink on a page: zigzags that fill boxes, like signatures, and solid bars, like underlines. */
	function ink(marks: [x: number, y: number, w: number, h: number, shape?: 'bar' | number][]) {
		const alpha = new Uint8Array(W * H);
		for (const [x, y, w, h, shape = 5] of marks)
			for (let i = 0; i < w; i++) {
				const at = shape === 'bar' ? null : Math.round(((Math.sin((i / w) * Math.PI * shape) + 1) / 2) * (h - 3));
				for (let j = at ?? 0; j < (at === null ? h : at + 3); j++) alpha[(y + j) * W + x + i] = 255;
			}
		return alpha;
	}
	const rows = (marks: Parameters<typeof ink>[0]) => stackedSignatures(ink(marks), W, H)?.map((b) => [b.x, b.y, b.w, b.h]);

	it('finds three stacked signatures, each with its own dots and underline', () => {
		expect(rows([[40, 20, 200, 60], [60, 150, 180, 70], [50, 290, 190, 60]])).toEqual([[36, 16, 208, 68], [56, 146, 188, 78], [46, 286, 198, 68]]);
		const underlined = [20, 150, 280].flatMap((y) => [[40, y, 200, 60], [60, y + 70, 150, 3, 'bar'], [90, y - 8, 4, 4, 'bar']] as Parameters<typeof ink>[0]);
		expect(rows(underlined)).toEqual([[36, 8, 208, 89], [36, 138, 208, 89], [36, 268, 208, 89]]);
	});

	it('refuses anything else: one, two or four signatures, or one with a name and date under it', () => {
		expect(rows([[40, 150, 200, 80]])).toBeUndefined();
		expect(rows([[40, 20, 200, 60], [40, 200, 200, 60]])).toBeUndefined();
		expect(rows([20, 110, 200, 290].map((y) => [40, y, 200, 50]))).toBeUndefined();
		expect(rows([[40, 40, 220, 120], [60, 200, 160, 24], [60, 260, 110, 22]])).toBeUndefined();
	});

	it('tells a copy from a second signing', () => {
		const mark = (x: number, y: number, w: number, h: number, waves: number) => {
			const alpha = ink([[x, y, w, h, waves]]);
			return { alpha, w: W, box: inkBounds(alpha, W, H, 0)! };
		};
		const first = mark(20, 20, 200, 60, 5);
		expect(likeness(first, first)).toBeCloseTo(1, 6);
		// The same photo saved at half the size.
		const [w, h] = [W / 2, H / 2];
		const alpha = Uint8Array.from({ length: w * h }, (_, i) => {
			const at = 2 * (Math.floor(i / w) * W + (i % w));
			return (first.alpha[at]! + first.alpha[at + 1]! + first.alpha[at + W]! + first.alpha[at + W + 1]!) / 4;
		});
		expect(likeness(first, { alpha, w, box: inkBounds(alpha, w, h, 0)! })).toBeGreaterThan(0.965);
		expect(likeness(first, mark(20, 20, 200, 60, 5.6))).toBeLessThan(0.9);
	});

	it('gives each signature its own row, inside the form and apart from the next', () => {
		for (const sameScale of [true, false]) {
			const boxes = stackLayout([{ w: 900, h: 300 }, { w: 1200, h: 200 }, { w: 300, h: 280 }], 400, 500, sameScale);
			boxes.forEach((b, i) => {
				expect(b.x).toBeGreaterThanOrEqual(19.9);
				expect(b.x + b.w).toBeLessThanOrEqual(380.1);
				if (i) expect(b.y - boxes[i - 1]!.y - boxes[i - 1]!.h).toBeGreaterThanOrEqual(34.9);
				expect(b.w / b.h).toBeCloseTo([3, 6, 300 / 280][i]!, 6);
			});
			expect(boxes[0]!.y).toBeGreaterThanOrEqual(19.9);
			expect(boxes[2]!.y + boxes[2]!.h).toBeLessThanOrEqual(480.1);
			expect(boxes[0]!.w / 900 === boxes[2]!.w / 300).toBe(sameScale);
		}
	});
});
