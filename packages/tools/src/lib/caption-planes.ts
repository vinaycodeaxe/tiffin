/**
 * Writes a caption straight into the numbers that a decoded picture is made of: the brightness of each pixel (Y), and two
 * colour values (U and V) that every four pixels share. It takes much less time than drawing the picture on a canvas and
 * reading that back, and leaves everything around the caption exactly as it was.
 */
import type { VideoSample } from 'mediabunny';
import type { Mediabunny } from './media';

/** How much red and blue count in the brightness, by the matrix that a video names. */
const MATRICES: Record<string, [red: number, blue: number]> = { bt709: [0.2126, 0.0722], bt470bg: [0.299, 0.114], smpte170m: [0.299, 0.114], 'bt2020-ncl': [0.2627, 0.0593] };

/** Whether this works for a picture. Others, such as turned ones, HDR and those with ten bits, have to go over a canvas. */
export const hasPlanes = (s: VideoSample): boolean =>
	(s.format === 'NV12' || s.format === 'I420') &&
	(s.colorSpace.matrix ?? '') in MATRICES &&
	!['pq', 'hlg'].includes(s.colorSpace.transfer ?? '') &&
	!s.rotation &&
	!s.flip &&
	s.squarePixelWidth === s.codedWidth &&
	s.squarePixelHeight === s.codedHeight &&
	s.codedWidth % 2 === 0 &&
	s.codedHeight % 2 === 0;

/** A caption as such numbers, each times how much it covers, and how much of the picture stays (255 is all). */
export interface CaptionPlanes {
	/** Where it is in the picture. All four are even. */
	x: number;
	y: number;
	w: number;
	h: number;
	light: Uint16Array;
	stays: Uint8Array;
	colours: [u: Uint16Array, v: Uint16Array];
	coloursStay: Uint8Array;
}

/** From the RGBA pixels of a caption on nothing. */
export function captionPlanes(
	area: Pick<CaptionPlanes, 'x' | 'y' | 'w' | 'h'>,
	pixels: Uint8ClampedArray,
	{ matrix, fullRange }: { matrix: string | null; fullRange: boolean | null }
): CaptionPlanes {
	const { w, h } = area;
	const [red, blue] = MATRICES[matrix!]!;
	const [black, lightRange, colourRange] = fullRange ? [0, 1, 1] : [16, 219 / 255, 224 / 255];
	const light = new Uint16Array(w * h);
	const stays = new Uint8Array(w * h);
	const quarter = (w * h) / 4;
	const [us, vs, covers] = [new Float64Array(quarter), new Float64Array(quarter), new Float64Array(quarter)];
	for (let y = 0; y < h; y++)
		for (let x = 0; x < w; x++) {
			const i = y * w + x;
			const [r, g, b, alpha] = [pixels[i * 4]!, pixels[i * 4 + 1]!, pixels[i * 4 + 2]!, pixels[i * 4 + 3]!];
			const bright = red * r + (1 - red - blue) * g + blue * b;
			light[i] = Math.round((black + bright * lightRange) * alpha);
			stays[i] = 255 - alpha;
			const shared = (y >> 1) * (w / 2) + (x >> 1);
			us[shared]! += (128 + ((b - bright) / (2 - 2 * blue)) * colourRange) * (alpha / 4);
			vs[shared]! += (128 + ((r - bright) / (2 - 2 * red)) * colourRange) * (alpha / 4);
			covers[shared]! += alpha / 4;
		}
	return { ...area, light, stays, colours: [Uint16Array.from(us, Math.round), Uint16Array.from(vs, Math.round)], coloursStay: Uint8Array.from(covers, (cover) => 255 - Math.round(cover)) };
}

/** Mixes one plane of a caption into one of a picture, whose next value is `step` bytes further. */
function mix(data: Uint8Array, offset: number, stride: number, step: number, width: number, values: Uint16Array, stays: Uint8Array) {
	for (let i = 0, row = 0; i < values.length; row++)
		for (let at = offset + row * stride, end = i + width; i < end; i++, at += step) {
			const stay = stays[i]!;
			if (stay < 255) data[at] = (data[at]! * stay + values[i]! + 127) / 255;
		}
}

/** The same picture with the caption on it. Null when the browser doesn't hand out the picture's numbers after all. */
export async function withCaption(M: Mediabunny, sample: VideoSample, o: CaptionPlanes): Promise<VideoSample | null> {
	const data = new Uint8Array(sample.allocationSize());
	const layout = await sample.copyTo(data).catch(() => null);
	if (!layout) return null;
	const at = (plane: number, x: number, y: number) => layout[plane]!.offset + y * layout[plane]!.stride + x;
	mix(data, at(0, o.x, o.y), layout[0]!.stride, 1, o.w, o.light, o.stays);
	for (const i of [0, 1] as const) {
		// NV12 has both colours in one plane, taking turns.
		const [plane, step] = sample.format === 'NV12' ? [1, 2] : [1 + i, 1];
		const offset = at(plane, (o.x / 2) * step + (step - 1) * i, o.y / 2);
		mix(data, offset, layout[plane]!.stride, step, o.w / 2, o.colours[i], o.coloursStay);
	}
	const { format, codedWidth, codedHeight, timestamp, duration, colorSpace } = sample;
	return new M.VideoSample(data, { format: format!, codedWidth, codedHeight, layout, timestamp, duration, colorSpace });
}
