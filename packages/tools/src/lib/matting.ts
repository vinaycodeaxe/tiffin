/** AI subject masks (U²-Net), shared by background removal and passport photos. */
import { uiLabel, type RunContext } from '@tiffin/core';
import { createCanvas, ctx2d, resizeTo } from './image';
import { getOrt, getSession, toPlanar } from './ort';
import { throwIfAborted } from './util';

const MEAN = [0.485, 0.456, 0.406];
const STD = [0.229, 0.224, 0.225];

const SIZE = 320;

/**
 * Subject mask as a square canvas at the model's resolution (alpha = subject).
 * Draw it stretched over the image with `destination-in` to cut the subject out.
 */
export async function subjectMask(source: CanvasImageSource & { width: number; height: number }, ctx: RunContext): Promise<OffscreenCanvas> {
	const [ort, session] = await Promise.all([getOrt(ctx), getSession(ctx, '/models/u2netp.onnx', uiLabel('background (fast)'))]);
	throwIfAborted(ctx.signal);
	const small = resizeTo(source, SIZE, SIZE);
	const pixels = ctx2d(small).getImageData(0, 0, SIZE, SIZE).data;
	const input = new ort.Tensor('float32', toPlanar(pixels, SIZE, SIZE, { mean: MEAN, std: STD }), [1, 3, SIZE, SIZE]);
	const outputs = await session.run({ [session.inputNames[0]!]: input });
	const mask = outputs[session.outputNames[0]!]!.data as Float32Array;
	throwIfAborted(ctx.signal);

	// Normalise the model output to 0..1.
	let lo = Infinity;
	let hi = -Infinity;
	for (const v of mask) {
		if (v < lo) lo = v;
		if (v > hi) hi = v;
	}
	const range = hi - lo || 1;
	const canvas = createCanvas(SIZE, SIZE);
	const data = new ImageData(SIZE, SIZE);
	for (let i = 0; i < mask.length; i++) data.data[i * 4 + 3] = Math.round(((mask[i]! - lo) / range) * 255);
	ctx2d(canvas).putImageData(data, 0, 0);
	return canvas;
}

/** Cut the subject out of `canvas` in place using a mask from `subjectMask`. */
export function applyMask(canvas: OffscreenCanvas, mask: OffscreenCanvas): void {
	const g = ctx2d(canvas);
	g.save();
	g.globalCompositeOperation = 'destination-in';
	g.imageSmoothingQuality = 'high';
	g.drawImage(mask, 0, 0, canvas.width, canvas.height);
	g.restore();
}

/**
 * Harden the soft edge of a mask (in place) so less of the old background colour bleeds
 * into the cut-out — what you want before putting it on a flat new background.
 */
export function tightenMask(mask: OffscreenCanvas, lo = 0.35, hi = 0.9): void {
	const g = ctx2d(mask);
	const d = g.getImageData(0, 0, mask.width, mask.height);
	const a = d.data;
	for (let i = 3; i < a.length; i += 4) {
		const t = (a[i]! / 255 - lo) / (hi - lo);
		a[i] = t <= 0 ? 0 : t >= 1 ? 255 : Math.round(t * t * (3 - 2 * t) * 255);
	}
	g.putImageData(d, 0, 0);
}
