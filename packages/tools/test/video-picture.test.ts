import { expect, it } from 'vitest';
import { turnBack } from '../src/lib/captions';
import type { Mediabunny } from '../src/lib/media';
import { videoPicture } from '../src/lib/video-picture';

const M = { VideoSample: class { constructor(public data: Uint8Array, public init: object) {} } } as unknown as Mediabunny;
const [WHITE, RED, BLUE] = [[255, 255, 255], [255, 0, 0], [0, 0, 255]] as const;

function picture(width: number, pixels: (readonly number[])[]) {
	const image = { data: Uint8ClampedArray.from(pixels.flatMap((rgb) => [...rgb, 255])), width, height: pixels.length / width } as ImageData;
	return videoPicture(M, image, { timestamp: 1, duration: 2 }) as unknown as { data: Uint8Array; init: object };
}

it('gives a picture the colours of an HD video', () => {
	const { data, init } = picture(4, [WHITE, WHITE, RED, BLUE, WHITE, WHITE, RED, BLUE]);
	expect([...data]).toEqual([235, 235, 63, 32, 235, 235, 63, 32, 128, 128, 171, 179]);
	expect(init).toMatchObject({ format: 'NV12', codedWidth: 4, codedHeight: 2, timestamp: 1, duration: 2, colorSpace: { matrix: 'bt709', fullRange: false } });
	expect(picture(1, [RED, BLUE]).init).toMatchObject({ format: 'RGBA' });
});

it('finds an area of a turned video in the stored picture', () => {
	// At the bottom of an upright video that's stored as 1920 by 1080.
	const area = { x: 200, y: 1700, w: 700, h: 100 };
	expect(turnBack(area, 1920, 1080, 90)).toEqual({ x: 1700, y: 180, w: 100, h: 700 });
	expect(turnBack(area, 1920, 1080, 270)).toEqual({ x: 120, y: 200, w: 100, h: 700 });
	expect(turnBack({ ...area, y: 900 }, 1920, 1080, 180)).toEqual({ x: 1020, y: 80, w: 700, h: 100 });
});
