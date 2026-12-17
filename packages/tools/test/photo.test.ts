import { describe, expect, it } from 'vitest';
import { detectDevice } from '@tiffin/core';
import { adjustPhoto, differenceMask, original, simulateVision } from '../src/lib/photo';
import { openStill } from '../src/lib/stills';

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

it('rejects oversized or animated images before decoding, even if named like still photos', async () => {
	const head = new Uint8Array(41);
	head.set([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82]);
	new DataView(head.buffer).setUint32(16, 2000);
	new DataView(head.buffer).setUint32(20, 1500);
	head.set([97, 99, 84, 76], 37);
	const file = new File([head], 'still.jpg');
	const signal = new AbortController().signal;
	await expect(openStill(file, detectDevice({ userAgent: 'Android', deviceMemory: 1 }), signal)).rejects.toThrow(/too large/);
	await expect(openStill(file, detectDevice({}), signal)).rejects.toThrow(/Animated/);
	await expect(openStill(new File(['GIF89a'], 'still.jpg'), detectDevice({}), signal)).rejects.toThrow(/still JPEG/);
});
