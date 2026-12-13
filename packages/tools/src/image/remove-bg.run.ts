import { renameFile, type RunFn } from '@tiffin/core';
import { createCanvas, ctx2d, decodeImage, encodeImage, resizeTo, toCanvas } from '../lib/image';
import { getOrt, getSession, toPlanar } from '../lib/ort';
import { bool, makeFile, str, throwIfAborted } from '../lib/util';

const MEAN = [0.485, 0.456, 0.406];
const STD = [0.229, 0.224, 0.225];

const MODELS = {
	fast: { path: '/models/u2netp.onnx', size: 320, label: 'background (fast)', sigmoid: false },
	best: { path: '/models/birefnet-lite.onnx', size: 1024, label: 'background (best)', sigmoid: true }
} as const;

export const run: RunFn = async (files, params, ctx) => {
	const f = files[0]!;
	const spec = MODELS[str(params.model, 'fast') === 'best' ? 'best' : 'fast'];
	const [ort, session] = await Promise.all([getOrt(ctx), getSession(ctx, spec.path, spec.label)]);
	throwIfAborted(ctx.signal);

	const bitmap = await decodeImage(f, ctx.device);
	const W = bitmap.width;
	const H = bitmap.height;
	ctx.progress(0.55, 'Finding the subject');
	const small = resizeTo(bitmap, spec.size, spec.size);
	const pixels = ctx2d(small).getImageData(0, 0, spec.size, spec.size).data;
	const input = new ort.Tensor('float32', toPlanar(pixels, spec.size, spec.size, { mean: MEAN, std: STD }), [1, 3, spec.size, spec.size]);
	const outputs = await session.run({ [session.inputNames[0]!]: input });
	const raw = outputs[session.outputNames[spec.sigmoid ? session.outputNames.length - 1 : 0]!]!.data as Float32Array;
	throwIfAborted(ctx.signal);

	// Normalise the mask to 0..1.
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
	const maskCanvas = createCanvas(spec.size, spec.size);
	const maskData = new ImageData(spec.size, spec.size);
	for (let i = 0; i < mask.length; i++) {
		const a = spec.sigmoid ? mask[i]! : (mask[i]! - lo) / range;
		maskData.data[i * 4 + 3] = Math.round(Math.min(1, Math.max(0, a)) * 255);
	}
	ctx2d(maskCanvas).putImageData(maskData, 0, 0);

	ctx.progress(0.85, 'Cutting out');
	const cut = toCanvas(bitmap);
	bitmap.close();
	const g = ctx2d(cut);
	g.globalCompositeOperation = 'destination-in';
	g.imageSmoothingQuality = 'high';
	g.drawImage(maskCanvas, 0, 0, W, H);
	g.globalCompositeOperation = 'source-over';

	let result = cut;
	if (bool(params.crop)) {
		// Trim to the subject's bounding box (plus a small margin).
		const a = g.getImageData(0, 0, W, H).data;
		let minX = W;
		let minY = H;
		let maxX = -1;
		let maxY = -1;
		for (let y = 0; y < H; y += 2) {
			for (let x = 0; x < W; x += 2) {
				if (a[(y * W + x) * 4 + 3]! > 24) {
					if (x < minX) minX = x;
					if (x > maxX) maxX = x;
					if (y < minY) minY = y;
					if (y > maxY) maxY = y;
				}
			}
		}
		if (maxX > minX && maxY > minY) {
			const pad = Math.round(Math.max(W, H) * 0.02);
			const x0 = Math.max(0, minX - pad);
			const y0 = Math.max(0, minY - pad);
			const w = Math.min(W, maxX + pad) - x0;
			const h = Math.min(H, maxY + pad) - y0;
			result = createCanvas(w, h);
			ctx2d(result).drawImage(cut, x0, y0, w, h, 0, 0, w, h);
		}
	}

	if (str(params.output, 'transparent') === 'color') {
		const blob = await encodeImage(result, 'jpeg', 92, str(params.color, '#ffffff'));
		ctx.log(`${f.name}: background replaced`);
		return [makeFile(renameFile(f.name, { ext: 'jpg', suffix: 'cutout' }), 'image/jpeg', blob)];
	}
	const blob = await encodeImage(result, 'png');
	ctx.log(`${f.name}: background removed`);
	return [makeFile(renameFile(f.name, { ext: 'png', suffix: 'cutout' }), 'image/png', blob)];
};
