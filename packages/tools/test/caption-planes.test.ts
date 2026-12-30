import type { VideoSample } from 'mediabunny';
import { describe, expect, it } from 'vitest';
import { captionPlanes, hasPlanes, withCaption } from '../src/lib/caption-planes';
import type { Mediabunny } from '../src/lib/media';

const [W, H] = [16, 8];
const PICTURE = { light: 100, u: 90, v: 200 };

/** A picture of one colour, with four spare bytes after each row. */
function picture(format: 'NV12' | 'I420', matrix = 'bt709', fullRange = false) {
	const wide = W + 4;
	const half = format === 'NV12' ? wide : wide / 2;
	const layout = [{ offset: 0, stride: wide }, { offset: wide * H, stride: half }, ...(format === 'I420' ? [{ offset: wide * H + (half * H) / 2, stride: half }] : [])];
	const data = new Uint8Array(wide * H * 1.5).fill(PICTURE.light, 0, wide * H);
	for (let i = wide * H; i < data.length; i++) data[i] = (format === 'NV12' ? i % 2 === 0 : i < layout[2]!.offset) ? PICTURE.u : PICTURE.v;
	const facts = { format, codedWidth: W, codedHeight: H, squarePixelWidth: W, squarePixelHeight: H, rotation: 0, flip: false, timestamp: 1, duration: 2, colorSpace: { matrix, fullRange } };
	return { ...facts, allocationSize: () => data.length, copyTo: async (to: Uint8Array) => (to.set(data), layout) } as unknown as VideoSample;
}

const M = { VideoSample: class { constructor(public data: Uint8Array, public init: object) {} } } as unknown as Mediabunny;

/** Y, U and V at a place, after a caption of one colour has been put on part of the picture. */
async function after(sample: VideoSample, [r, g, b, alpha]: number[], area = { x: 4, y: 2, w: 8, h: 4 }) {
	const pixels = Uint8ClampedArray.from({ length: area.w * area.h * 4 }, (_, i) => [r, g, b, alpha][i % 4]!);
	const { data, init } = (await withCaption(M, sample, captionPlanes(area, pixels, sample.colorSpace))) as unknown as { data: Uint8Array; init: { layout: { offset: number; stride: number }[]; timestamp: number } };
	expect(init.timestamp).toBe(1);
	const [light, u, v] = init.layout;
	return (x: number, y: number) => {
		const [cx, cy] = [x >> 1, y >> 1];
		const colours = v ? [data[u!.offset + cy * u!.stride + cx], data[v.offset + cy * v.stride + cx]] : [0, 1].map((i) => data[u!.offset + cy * u!.stride + 2 * cx + i]);
		return [data[light!.offset + y * light!.stride + x], ...colours];
	};
}

describe.each(['NV12', 'I420'] as const)('a caption in the numbers of a picture (%s)', (format) => {
	it('covers its own area and leaves the rest alone', async () => {
		const at = await after(picture(format), [255, 255, 255, 255]);
		for (const [x, y] of [[4, 2], [11, 5], [7, 4]]) expect(at(x!, y!)).toEqual([235, 128, 128]);
		for (const [x, y] of [[3, 2], [12, 5], [4, 1], [11, 6]]) expect(at(x!, y!)).toEqual([PICTURE.light, PICTURE.u, PICTURE.v]);
	});

	it('has the right colour for each kind of video', async () => {
		const yellow = [255, 238, 0, 255];
		expect((await after(picture(format, 'bt709'), yellow))(6, 3)).toEqual([209, 22, 145]);
		expect((await after(picture(format, 'smpte170m'), yellow))(6, 3)).toEqual([201, 21, 152]);
		expect((await after(picture(format, 'bt709', true), yellow))(6, 3)).toEqual([224, 7, 147]);
		expect((await after(picture(format, 'bt2020-ncl'), yellow))(6, 3)).toEqual([212, 21, 144]);
	});

	it('lets the picture through where it is see-through', async () => {
		const at = await after(picture(format), [0, 0, 0, 158]);
		expect(at(6, 3)).toEqual([48, 114, 155]);
	});
});

it('leaves it to the canvas when the browser refuses to hand out the numbers', async () => {
	const refused = { ...picture('NV12'), copyTo: () => Promise.reject(new Error('NotSupportedError')) } as unknown as VideoSample;
	const area = { x: 0, y: 0, w: 2, h: 2 };
	expect(await withCaption(M, refused, captionPlanes(area, new Uint8ClampedArray(16), refused.colorSpace))).toBeNull();
});

it('is only for pictures whose numbers it knows', () => {
	expect(hasPlanes(picture('NV12'))).toBe(true);
	const other = (facts: object) => hasPlanes({ ...picture('NV12'), ...facts } as VideoSample);
	expect([{ format: 'I420P10' }, { format: null }, { rotation: 90 }, { codedWidth: 15, squarePixelWidth: 15 }, { squarePixelWidth: 32 }, { colorSpace: { matrix: null } }, { colorSpace: { matrix: 'bt2020-ncl', transfer: 'pq' } }].filter(other)).toEqual([]);
});
