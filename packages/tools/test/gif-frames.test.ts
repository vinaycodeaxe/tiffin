import { detectDevice } from '@tiffin/core';
import { GIFEncoder } from 'gifenc';
import { describe, expect, it } from 'vitest';
import { openGif, practiceGif } from '../src/lib/gif-frames';

const read = (file: Blob) => openGif(file, detectDevice({}), new AbortController().signal);

describe('GIF logical screens', () => {
	it('decodes the practice animation and keeps the recorded delays and lettering', async () => {
		const { frames, width } = await read(practiceGif());
		expect(frames.map((f) => f.delay)).toEqual([700, 180, 600, 240, 800]);
		expect(frames.map((f) => f.rgba[(24 * width + 40) * 4])).toEqual([20, 226, 226, 226, 226]);
	});

	it('handles growing LZW codes, sub-blocks and dictionary resets with a full local palette', async () => {
		const image = GIFEncoder();
		const pixels = new Uint8Array(256 * 256);
		let seed = 133;
		for (let i = 0; i < pixels.length; i++) {
			seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
			pixels[i] = seed >>> 24;
		}
		const palette = Array.from({ length: 256 }, (_, i) => [i, 0, 0]);
		image.writeFrame(pixels, 256, 256, { palette, delay: 0 });
		image.writeFrame(pixels, 256, 256, { palette: palette.map(([v]) => [0, v!, 0]), delay: 30 });
		image.finish();
		const { frames } = await read(new Blob([image.bytes().slice()]));
		expect(frames.map((frame) => frame.delay)).toEqual([0, 30]);
		for (const [i, frame] of frames.entries()) {
			expect(pixels.every((p, j) => frame.rgba[j * 4 + i] === p && frame.rgba[j * 4 + 3] === 255)).toBe(true);
		}
	});

	it('restores the opaque logical background and interlaces a partial rectangle in four passes', async () => {
		// Rows 0, 4, 2, 6, 1, 3, 5, 7. Clear before each literal to keep the test stream at 3 bits per code.
		const codes = [1, 1, 1, 1, 0, 0, 0, 0].flatMap((n) => [4, n]).concat(5);
		const packed = new Uint8Array(7);
		codes.forEach((code, i) => {
			for (let bit = 0; bit < 3; bit++) {
				const offset = i * 3 + bit;
				packed[offset >> 3]! |= ((code >> bit) & 1) << (offset & 7);
			}
		});
		const { frames } = await read(new Blob(['GIF89a', new Uint8Array([
			2, 0, 8, 0, 0x80, 0, 0, 0, 0, 0, 255, 0, 0,
			0x21, 0xf9, 4, 8, 25, 0, 0, 0,
			0x2c, 0, 0, 0, 0, 1, 0, 8, 0, 64, 2, 7, ...packed, 0,
			0x2c, 1, 0, 0, 0, 1, 0, 1, 0, 0, 2, 2, 0x4c, 1, 0, 0x3b
		])]));
		expect([...frames[0]!.rgba.filter((_, i) => i % 8 === 0)]).toEqual([255, 0, 255, 0, 255, 0, 255, 0]);
		expect([...frames[1]!.rgba.slice(0, 8)]).toEqual([0, 0, 0, 255, 255, 0, 0, 255]);
		expect(frames[1]).toMatchObject({ delay: 0, disposal: 0, transparent: null });
	});

	it('rejects truncated, out-of-bounds and oversized GIFs without returning partial frames', async () => {
		const gif = practiceGif();
		await expect(read(gif.slice(0, -1))).rejects.toThrow(/incomplete/);
		const header = new Uint8Array([1, 0, 1, 0, 0x80, 0, 0, 0, 0, 0, 255, 255, 255]);
		const frame = new Uint8Array([0x2c, 0, 0, 0, 0, 1, 0, 1, 0, 0, 2, 2, 0x4c, 1, 0]);
		const file = (count: number) => new Blob(['GIF89a', header, ...Array<BlobPart>(count).fill(frame), ';']);
		await expect(read(file(121))).rejects.toThrow(/120 frames/);
		frame[1] = 1;
		await expect(read(file(1))).rejects.toThrow(/incomplete/);
		frame[1] = 0;
		frame[12] = 0xff;
		await expect(read(file(1))).rejects.toThrow(/incomplete/);
		header[1] = 0x20;
		await expect(read(file(1))).rejects.toThrow(/too large/);
		await expect(read(new Blob([new Uint8Array(12_000_001)]))).rejects.toThrow(/12 MB/);
	});

	it('budgets whole mobile screens, not just the small rectangles that change', async () => {
		const bytes = await practiceGif().arrayBuffer();
		const header = new DataView(bytes);
		header.setUint16(6, 1000, true);
		header.setUint16(8, 1000, true);
		const phone = detectDevice({ userAgent: 'Android' });
		await expect(openGif(new Blob([bytes]), phone, new AbortController().signal)).rejects.toThrow(/4 megapixels across/);
	});
});
