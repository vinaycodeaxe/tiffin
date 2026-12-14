/** AI subject masks (U²-Net / BiRefNet), shared by background removal and passport photos. */
import type { RunContext } from '@tiffin/core';
import { createCanvas, ctx2d, resizeTo } from './image';
import { getOrt, getSession, toPlanar } from './ort';
import { throwIfAborted } from './util';

const MEAN = [0.485, 0.456, 0.406];
const STD = [0.229, 0.224, 0.225];

export const MATTING_MODELS = {
	fast: { path: '/models/u2netp.onnx', size: 320, label: 'background (fast)', sigmoid: false },
	best: { path: '/models/birefnet-lite.onnx', size: 1024, label: 'background (best)', sigmoid: true }
} as const;

/**
 * Subject mask as a square canvas at the model's resolution (alpha = subject).
 * Draw it stretched over the image with `destination-in` to cut the subject out.
 */
export async function subjectMask(
	source: CanvasImageSource & { width: number; height: number },
	ctx: RunContext,
	quality: 'fast' | 'best' = 'fast'
): Promise<OffscreenCanvas> {
	const spec = MATTING_MODELS[quality];
	const [ort, session] = await Promise.all([getOrt(ctx), getSession(ctx, spec.path, spec.label)]);
	throwIfAborted(ctx.signal);
	const small = resizeTo(source, spec.size, spec.size);
	const pixels = ctx2d(small).getImageData(0, 0, spec.size, spec.size).data;
	const input = new ort.Tensor('float32', toPlanar(pixels, spec.size, spec.size, { mean: MEAN, std: STD }), [1, 3, spec.size, spec.size]);
	const outputs = await session.run({ [session.inputNames[0]!]: input });
	const raw = outputs[session.outputNames[spec.sigmoid ? session.outputNames.length - 1 : 0]!]!.data as Float32Array;
	throwIfAborted(ctx.signal);

	// Normalise the model output to 0..1.
	let lo = Infinity;
	let hi = -Infinity;
	const mask = new Float32Array(raw.length);
	for (let i = 0; i < raw.length; i++) {
		const v = spec.sigmoid ? 1 / (1 + Math.exp(-raw[i]!)) : raw[i]!;
		mask[i] = v;
		if (v < lo) lo = v;
		if (v > hi) hi = v;
	}
	const range = hi - lo || 1;
	const canvas = createCanvas(spec.size, spec.size);
	const data = new ImageData(spec.size, spec.size);
	for (let i = 0; i < mask.length; i++) {
		const a = spec.sigmoid ? mask[i]! : (mask[i]! - lo) / range;
		data.data[i * 4 + 3] = Math.round(Math.min(1, Math.max(0, a)) * 255);
	}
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
