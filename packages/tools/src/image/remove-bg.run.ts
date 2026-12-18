import { phrase, renameFile, type RunFn } from '@tiffin/core';
import { createCanvas, ctx2d, decodeImage, encodeImage, toCanvas } from '../lib/image';
import { applyMask, subjectMask } from '../lib/matting';
import { bool, makeFile, str, throwIfAborted } from '../lib/util';

export const run: RunFn = async (files, params, ctx) => {
	const f = files[0]!;
	const quality = str(params.model, 'fast') === 'best' ? 'best' : 'fast';
	const bitmap = await decodeImage(f, ctx.device);
	throwIfAborted(ctx.signal);
	const W = bitmap.width;
	const H = bitmap.height;
	ctx.progress(0.55, 'Finding the subject');
	const mask = await subjectMask(bitmap, ctx, quality);

	ctx.progress(0.85, 'Cutting out');
	const cut = toCanvas(bitmap);
	bitmap.close();
	applyMask(cut, mask);

	let result = cut;
	if (bool(params.crop)) {
		// Trim to the subject's bounding box (plus a small margin).
		const a = ctx2d(cut).getImageData(0, 0, W, H).data;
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
		ctx.log(phrase('{name}: background replaced', { name: f.name }));
		return [makeFile(renameFile(f.name, { ext: 'jpg', suffix: 'cutout' }), 'image/jpeg', blob)];
	}
	const blob = await encodeImage(result, 'png');
	ctx.log(phrase('{name}: background removed', { name: f.name }));
	return [makeFile(renameFile(f.name, { ext: 'png', suffix: 'cutout' }), 'image/png', blob)];
};
