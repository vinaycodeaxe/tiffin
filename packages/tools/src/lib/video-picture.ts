/**
 * Pictures for a video, from pixels on a canvas. Browsers turn those into a video's own colours each in its own way, and
 * some get them wrong. So that's done here, by the usual rules for HD, and the video says so.
 */
import type { VideoSample } from 'mediabunny';
import type { Mediabunny } from './media';

/** Like HD, but with the brightness curve that a canvas has (sRGB). */
const COLOURS = { primaries: 'bt709', transfer: 'iec61966-2-1', matrix: 'bt709', fullRange: false } as const;

/** Brightness for each pixel, and two colour values that every four share (NV12). The factors are 65536 times theirs. */
function toNv12(data: Uint8ClampedArray, width: number, height: number): Uint8Array<ArrayBuffer> {
	const pixels = new Uint32Array(data.buffer, data.byteOffset, width * height);
	const out = new Uint8Array(pixels.length * 1.5);
	let colour = pixels.length;
	for (let y = 0; y < height; y += 2)
		for (let x = 0; x < width; x += 2) {
			let r = 0;
			let g = 0;
			let b = 0;
			for (let k = 0; k < 4; k++) {
				const at = (y + (k >> 1)) * width + x + (k & 1);
				const pixel = pixels[at]!;
				const red = pixel & 255;
				const green = (pixel >> 8) & 255;
				const blue = (pixel >> 16) & 255;
				out[at] = (11966 * red + 40254 * green + 4064 * blue + 1081344) >> 16;
				r += red;
				g += green;
				b += blue;
			}
			out[colour++] = (-6596 * r - 22189 * g + 28784 * b + 33685504) >> 18;
			out[colour++] = (28784 * r - 26145 * g - 2639 * b + 33685504) >> 18;
		}
	return out;
}

export function videoPicture(M: Mediabunny, { data, width, height }: ImageData, { timestamp, duration }: { timestamp: number; duration: number }): VideoSample {
	const about = { codedWidth: width, codedHeight: height, timestamp, duration };
	// Colours need an even size.
	if (width % 2 || height % 2) return new M.VideoSample(data, { ...about, format: 'RGBA' });
	return new M.VideoSample(toNv12(data, width, height), { ...about, format: 'NV12', colorSpace: COLOURS });
}
