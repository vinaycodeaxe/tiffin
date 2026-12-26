import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderMessage, type Params } from '@tiffin/core';
import { checkSize, sizeTarget } from '../src/lib/byte-limits';
import { enlargeToRange } from '../src/lib/enlarge';
import { readMetadata } from '../src/lib/exif';
import { run as compress } from '../src/image/compress.run';
import { run } from '../src/image/increase.run';
import { run as resize } from '../src/image/resize.run';
import { bytes as bytesOf, ctx, file, jpegWithGps } from './helpers';

/** Bytes of a picture with this many pixels: a header, then detail that thins out as the picture is enlarged. */
const model = (perPixel: number, rate = 0.8, header = 300) => (pixels: number) => Math.round(header + perPixel * pixels ** rate);

describe('enlarging a picture into a range of bytes', () => {
	const search = async (width: number, height: number, bytes: (pixels: number) => number, min: number, max: number, maxPixels = 16e6) => {
		const tries: number[] = [];
		const encode = async (w: number, h: number) => {
			tries.push(w * h);
			return { size: bytes(w * h) };
		};
		const found = await enlargeToRange({ width, height, file: { size: bytes(width * height) } }, min, max, encode, maxPixels);
		return { ...found, size: found.file.size, tries };
	};

	it('accepts exactly the smallest and the largest number of bytes, and nothing past them', async () => {
		for (const [size, fits] of [[20479, false], [20480, true], [50000, true], [50001, false]] as const) {
			// Every enlarged picture has the same size, so it either is the answer or there is none.
			const found = await search(100, 100, (pixels) => (pixels === 10_000 ? 9000 : size), 20480, 50000);
			expect(found.fits, String(size)).toBe(fits);
			expect(found.size, String(size)).toBe(fits || size < 20480 ? size : 9000);
		}
	});

	it('stops just past the minimum, keeps the shape and needs few tries, for any kind of picture', async () => {
		for (const [width, height] of [[1, 1], [60, 80], [140, 60], [413, 531], [2000, 9]] as const)
			for (const rate of [0.35, 0.6, 0.85, 1])
				for (const [min, max] of [[10, 20], [20, 50], [100, 200]] as const) {
					const [low, high] = [min * 1024, max * 1000];
					const start = 4000 / (width * height) ** rate;
					const found = await search(width, height, model(start, rate), low, high, 1e12);
					const name = `${width}×${height} rate ${rate} ${min}–${max} KB`;
					expect(found.fits, name).toBe(true);
					expect(found.tries.length, name).toBeLessThanOrEqual(8);
					// Whole pixels leave a picture this tiny no size in between.
					if (width === 1) continue;
					expect(found.size, name).toBeLessThan(low * 1.1);
					if (height > 9) expect(found.width / found.height, name).toBeCloseTo(width / height, 1);
				}
	});

	it('finds a narrow range, even when the bytes jump about', async () => {
		const bumpy = (pixels: number) => model(6)(pixels) + ((pixels * 7919) % 500);
		const found = await search(120, 150, bumpy, 20 * 1024, 21 * 1000);
		expect(found.fits).toBe(true);
		expect(found.size).toBeGreaterThanOrEqual(20480);
		expect(found.size).toBeLessThanOrEqual(21000);
	});

	it('gives up at the largest picture it may make, with the closest file', async () => {
		const found = await search(100, 100, model(0.01, 0.8), 20480, 50000, 1e6);
		expect(found).toMatchObject({ fits: false, width: 1000, height: 1000 });
		expect(Math.max(...found.tries)).toBe(1e6);
		// Already at the limit: there is nothing to try.
		expect(await search(1000, 1000, model(0.01, 0.8), 20480, 50000, 1e6)).toMatchObject({ fits: false, width: 1000, tries: [] });
	});
});

/** What the stand-in codecs make of a picture: bytes per pixel at full quality, and whether it has see-through parts. */
let picture = { width: 200, height: 230, detail: 1, alpha: 255 };
const jpegBytes = (pixels: number, quality: number) => Math.round(200 + picture.detail * pixels ** 0.92 * 2 ** ((quality - 100) / 18));
const pngBytes = (pixels: number) => Math.round(100 + picture.detail * pixels ** 0.95 * 2.5);

vi.mock('@jsquash/jpeg', () => ({ encode: async ({ width, height }: ImageData, { quality }: { quality: number }) => new ArrayBuffer(jpegBytes(width * height, quality)) }));
vi.mock('@jsquash/oxipng', () => ({ optimise: async (png: ArrayBuffer) => png.slice(0, Math.round(png.byteLength * 0.6)) }));

class Canvas {
	constructor(public width: number, public height: number) {}
	getContext() {
		return { drawImage() {}, fillRect() {}, getImageData: (_x: number, _y: number, width: number, height: number) => ({ width, height, data: [0, 0, 0, picture.alpha] }) };
	}
	async convertToBlob() {
		return new Blob([new Uint8Array(pngBytes(this.width * this.height))], { type: 'image/png' });
	}
}

describe('photo size increaser', () => {
	beforeEach(() => {
		vi.stubGlobal('OffscreenCanvas', Canvas);
		vi.stubGlobal('createImageBitmap', async () => ({ width: picture.width, height: picture.height, close() {} }));
	});
	afterEach(() => vi.unstubAllGlobals());

	const increase = async (bytes: number, params: Params = {}, type = 'image/jpeg') => {
		const source = file(`photo.${type.slice(6)}`, type, new Uint8Array(bytes));
		const [out] = await run([source], { minKB: 20, maxKB: 50, keepPixels: false, format: 'keep', ...params }, ctx());
		const verdict = checkSize(out!.blob.size, sizeTarget('image.increase', { minKB: 20, maxKB: 50, ...params })!);
		return { type: out!.type, blob: out!.blob, source: source.blob, size: out!.blob.size, verdict, note: out!.note ? renderMessage(out!.note) : '' };
	};
	const madeLarger = /^Made larger to reach the minimum: (\d+) × (\d+) → (\d+) × (\d+) pixels\. This adds no detail/;

	it('leaves a file alone that is large enough, to the byte', async () => {
		picture = { width: 200, height: 230, detail: 1.5, alpha: 255 };
		for (const bytes of [20480, 50000]) {
			const { blob, source, note } = await increase(bytes);
			expect(blob).toBe(source);
			expect(note).toBe('Already between the minimum and the maximum — kept the original.');
		}
		// One byte less, and a form that counts 1,024 bytes per KB would reject it.
		expect((await increase(20479)).note).toMatch(/^Saved at a higher quality/);
	});

	it('hands back a photo without where it was taken, and counts it that way', async () => {
		picture = { width: 200, height: 230, detail: 9, alpha: 255 };
		const gps = jpegWithGps();
		const photo = (bytes: number) => file('photo.jpg', 'image/jpeg', new Uint8Array([...gps.subarray(0, -2), ...new Uint8Array(bytes - gps.length), 0xff, 0xd9]));
		const kept = async (tool: typeof run, params: Params, bytes: number) => {
			const [out] = await tool([photo(bytes)], params, ctx());
			return { size: out!.blob.size, place: readMetadata(await bytesOf(out!)).gps };
		};
		const range = { minKB: 20, maxKB: 50, keepPixels: false, format: 'keep' };
		for (const [tool, params] of [[run, range], [compress, { mode: 'target', targetKB: 50, minKB: 20 }], [compress, { mode: 'quality', quality: 100 }]] as const) {
			const { size, place } = await kept(tool, params, 30_000);
			expect(size).toBeGreaterThan(29_700);
			expect(size).toBeLessThan(30_000);
			expect(place).toBeUndefined();
		}
		// The same pixels with another DPI are the same photo, too.
		expect((await kept(resize, { preset: 'dpi', dpi: 200, format: 'keep' }, 30_000)).place).toBeUndefined();
		// A PNG would lose which way up it goes, so it's drawn again even though that makes it larger.
		const chunk = (type: string, hex: string) => Buffer.concat([Buffer.from([0, 0, 0, hex.length / 2]), Buffer.from(type), Buffer.from(`${hex}00000000`, 'hex')]);
		const exif = '4d4d002a00000008000101120003000000010006000000000000';
		const turned = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', '00000008000000080800000000'), chunk('eXIf', exif), chunk('IEND', '')]);
		expect(readMetadata(turned).orientation).toBe(6);
		const [drawn] = await compress([file('turned.png', 'image/png', turned)], { mode: 'quality', format: 'keep' }, ctx());
		expect(drawn!.blob.size).toBeGreaterThan(1000);
		// Without these few bytes it's below the minimum, so it's saved at a higher quality instead.
		picture = { width: 200, height: 230, detail: 1.5, alpha: 255 };
		for (const [tool, params] of [[run, range], [compress, { mode: 'target', targetKB: 50, minKB: 20 }]] as const) {
			const { size, place } = await kept(tool, params, 20_500);
			expect(size).toBeGreaterThan(20_500);
			expect(place).toBeUndefined();
		}
	});

	it('raises the quality first, and enlarges only when that is not enough', async () => {
		picture = { width: 200, height: 230, detail: 1.5, alpha: 255 };
		const better = await increase(9000);
		expect(better).toMatchObject({ type: 'image/jpeg', verdict: 'pass', note: 'Saved at a higher quality to reach the minimum. This adds no detail to the picture.' });

		picture = { width: 60, height: 80, detail: 1, alpha: 255 };
		const larger = await increase(1500);
		expect(larger.verdict).toBe('pass');
		// Just past the minimum, not up to the maximum.
		expect(larger.size).toBeLessThan(20480 * 1.1);
		const [, , , width, height] = larger.note.match(madeLarger)!.map(Number);
		expect(width! / height!).toBeCloseTo(60 / 80, 1);
		expect(width).toBeGreaterThan(60);
	});

	it('keeps the width and height when asked, and says how far that gets', async () => {
		picture = { width: 60, height: 80, detail: 1, alpha: 255 };
		const small = await increase(1500, { keepPixels: true });
		expect(small.verdict).toBe('fail');
		expect(small.size).toBe(jpegBytes(60 * 80, 100));
		expect(small.note).toMatch(/^At full quality this is only 2\.6 KB\. Turn off “Keep the width and height” to reach 20 KB\.$/);
		const png = await increase(1500, { keepPixels: true }, 'image/png');
		expect(png.note).toMatch(/^This PNG is only .* a PNG has no quality to raise/);
	});

	it('enlarges a PNG with transparency as a PNG, or makes the JPG that a form wants', async () => {
		picture = { width: 80, height: 40, detail: 1, alpha: 0 };
		const png = await increase(3000, {}, 'image/png');
		expect(png).toMatchObject({ type: 'image/png', verdict: 'pass' });
		expect(png.note).toMatch(madeLarger);
		expect(await increase(3000, { format: 'jpeg' }, 'image/png')).toMatchObject({ type: 'image/jpeg', verdict: 'pass' });
		// The same pixels, packed less tightly than in the original, can be enough.
		picture = { width: 110, height: 110, detail: 1, alpha: 0 };
		expect((await increase(9000, { minKB: 10, maxKB: 20 }, 'image/png')).note).toBe('Packed less tightly to reach the minimum. The picture is exactly the same.');
	});

	it('brings a huge photo under the maximum, too', async () => {
		picture = { width: 6000, height: 8000, detail: 1.2, alpha: 255 };
		const huge = await increase(9_000_000);
		expect(huge.verdict).toBe('pass');
		expect(huge.note).toMatch(/^Made smaller to fit: 6000 × 8000 → /);
	});

	it('is honest when nothing lands in between, and refuses impossible limits', async () => {
		// A plain colour hardly grows.
		picture = { width: 60, height: 80, detail: 0.0005, alpha: 255 };
		const plain = await increase(400);
		expect(plain.verdict).toBe('fail');
		expect(plain.note).toMatch(/^Nothing between 20 and 50 KB was possible\. The closest is .* pixels\.$/);
		await expect(increase(9000, { minKB: 60 })).rejects.toThrow('a minimum no higher than the maximum');
		await expect(increase(9000, { minKB: 50 })).rejects.toThrow('Leave more room between the minimum and the maximum.');
	});
});
