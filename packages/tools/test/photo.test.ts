import { describe, expect, it } from 'vitest';
import { detectDevice } from '@tiffin/core';
import { adjustPhoto, differenceMask, original, simulateVision } from '../src/lib/photo';
import { openStill, previewLimit, shrink, wholeLimit } from '../src/lib/stills';

describe('photo pixels', () => {
	it('applies exposure in linear light before colour and effects, without changing alpha', () => {
		const pixel = new Uint8ClampedArray([128, 128, 128, 90]);
		adjustPhoto(original)(pixel);
		expect([...pixel]).toEqual([128, 128, 128, 90]);
		adjustPhoto({ ...original, exposure: 1, warmth: 20, effect: 'negative' })(pixel);
		expect([...pixel]).toEqual([59, 79, 99, 90]);
		adjustPhoto({ ...original, saturation: 0 })(pixel);
		expect([...pixel]).toEqual([76, 76, 76, 90]);
	});

	it.each([
		['protan', [109, 95, 0]],
		['deutan', [163, 144, 0]],
		['tritan', [255, 0, 15]]
	] as const)('matches reference red and neutral swatches for %s', (mode, red) => {
		const data = new Uint8ClampedArray([255, 0, 0, 99, 128, 128, 128, 255]);
		simulateVision(data, mode);
		expect([...data]).toEqual([...red, 99, 128, 128, 128, 255]);
	});

	it('detects one-level and alpha-only changes without a noise threshold', () => {
		const a = new Uint8ClampedArray([10, 10, 10, 255, 10, 10, 10, 255, 10, 10, 10, 255]);
		const b = a.slice();
		b[6] = 9;
		b[11] = 254;
		expect(differenceMask(a, b)).toEqual({ count: 2, first: 1 });
		expect([...a]).toEqual([0, 0, 0, 255, 255, 255, 255, 255, 255, 255, 255, 255]);
		expect(differenceMask(a, a.slice())).toEqual({ count: 0, first: -1 });
	});
});

const phone = (userAgent: string, deviceMemory?: number) => detectDevice({ userAgent, deviceMemory });
const iphone = phone('iPhone');
const [normal, large, huge] = [
	{ width: 4032, height: 3024 },
	{ width: 6048, height: 8064 },
	{ width: 12_000, height: 9000 }
];

describe('how large a picture opens', () => {
	it.each([
		['a computer', detectDevice({}), normal, large, { width: 6000, height: 4500 }],
		['an iPhone', iphone, normal, { width: 3024, height: 4032 }, { width: 4000, height: 3000 }],
		['an Android phone with 4 GB', phone('Android', 4), normal, { width: 3024, height: 4032 }, { width: 4000, height: 3000 }],
		['an Android phone with 2 GB', phone('Android', 2), normal, { width: 3024, height: 4032 }, { width: 4000, height: 3000 }],
		['an Android phone with 1 GB', phone('Android', 1), { width: 2016, height: 1512 }, { width: 1512, height: 2016 }, { width: 2000, height: 1500 }]
	])('on %s, keeps what fits and takes an even part of the rest', (_, device, twelve, fortyEight, oneHundredEight) => {
		const limit = wholeLimit(device, 2, () => true);
		expect([normal, large, huge].map((size) => shrink(size, limit))).toEqual([twelve, fortyEight, oneHundredEight]);
	});

	it('keeps the 24 megapixels of newer iPhones, unless Safari is too old for such a canvas', () => {
		const photo = { width: 5712, height: 4284 };
		expect(shrink(photo, wholeLimit(iphone, 2, () => true))).toEqual(photo);
		expect(shrink(photo, wholeLimit(iphone, 2, () => false))).toEqual({ width: 2856, height: 2142 });
		// Twelve fit on any of them, so that isn't even tried.
		expect(shrink(normal, wholeLimit(iphone, 3, () => false))).toEqual(normal);
	});

	it('fits a preview to its area and its side, and never enlarges', () => {
		const { width, height } = shrink(normal, previewLimit(iphone));
		expect(width * height).toBeLessThanOrEqual(4e6);
		expect(width / height).toBeCloseTo(4 / 3, 2);
		expect(shrink({ width: 16_382, height: 3628 }, previewLimit(detectDevice({})))).toEqual({ width: 4096, height: 907 });
		expect(shrink({ width: 40, height: 1 }, { side: 20 })).toEqual({ width: 20, height: 1 });
		expect(shrink({ width: 300, height: 200 }, { side: 512 })).toEqual({ width: 300, height: 200 });
	});
});

it('refuses animated, mislabelled and really huge pictures before it decodes them', async () => {
	const png = (width: number, height: number, ...rest: [number[], number][]) => {
		const head = new Uint8Array(41);
		head.set([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82]);
		new DataView(head.buffer).setUint32(16, width);
		new DataView(head.buffer).setUint32(20, height);
		for (const [bytes, at] of rest) head.set(bytes, at);
		return new File([head], 'still.jpg');
	};
	const signal = new AbortController().signal;
	const animated = [97, 99, 84, 76];
	await expect(openStill(png(2000, 1500, [animated, 37]), detectDevice({}), signal)).rejects.toThrow(/Animated/);
	const still = [73, 68, 65, 84];
	await expect(openStill(png(8000, 6000, [still, 37]), iphone, signal)).rejects.toThrow(/8000×6000 pixels — too large/);
	await expect(openStill(new File(['GIF89a'], 'still.jpg'), detectDevice({}), signal)).rejects.toThrow(/still JPEG/);
});
