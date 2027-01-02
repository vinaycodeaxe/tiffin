import { formatCount, phrase, renameFile, ToolError, uiLabel, type DeviceInfo, type RunFn } from '@tiffin/core';
import { createCanvas, ctx2d, decodeImage, encodeImage, FORMAT_EXT, FORMAT_MIME, hasAlpha, keepFormat, toCanvas, type ImageFormat } from '../lib/image';
import { loadModel } from '../lib/ort';
import { bleedTransparent, planarRegion, planTiles, writeTile } from '../lib/tiles';
import { makeFile, num, str, throwIfAborted } from '../lib/util';

const MODEL = '/models/realesr-general-x4v3.onnx';
/** Real-ESRGAN general x4v3 always enlarges 4×; 2× averages its output (like Real-ESRGAN's --outscale 2). */
const FACTOR = 4;
/** 256 px tiles with 16 px of context leave no visible seams and keep memory small. */
const TILE = 256;
const PAD = 16;

/** Largest result we build: RGBA buffers for the output must fit comfortably in memory. */
export function maxOutputPixels(platform: DeviceInfo['platform']): number {
	return platform === 'desktop' ? 36_000_000 : 16_000_000;
}

export const run: RunFn = async (files, params, ctx) => {
	const f = files[0]!;
	const scale = str(params.scale, '2') === '4' ? 4 : 2;
	const bitmap = await decodeImage(f, ctx.device);
	const W = bitmap.width;
	const H = bitmap.height;
	const outW = W * scale;
	const outH = H * scale;
	if (outW * outH > maxOutputPixels(ctx.device.platform)) {
		bitmap.close();
		throw new ToolError(
			phrase('At {scale}× “{name}” would be {outW}×{outH} pixels — more than this device can build safely.', {
				scale,
				name: f.name,
				outW: formatCount(outW),
				outH: formatCount(outH)
			}),
			scale === 4 ? 'Try 2×, or make the image smaller first.' : 'Make the image smaller first, or use a computer.'
		);
	}
	const { ort, session } = await loadModel(ctx, MODEL, uiLabel('Getting the picture enlarger'));
	throwIfAborted(ctx.signal);

	const source = toCanvas(bitmap);
	bitmap.close();
	const alpha = hasAlpha(source, W, H);
	const rgba = ctx2d(source).getImageData(0, 0, W, H).data;
	if (alpha) bleedTransparent(rgba, W, H);

	const out = new ImageData(outW, outH);
	const tiles = planTiles(W, H, TILE, PAD);
	const inputName = session.inputNames[0]!;
	const outputName = session.outputNames[0]!;
	ctx.log(
		phrase(
			tiles.length === 1 ? 'Upscaling {W}×{H} → {outW}×{outH} in {count} tile' : 'Upscaling {W}×{H} → {outW}×{outH} in {count} tiles',
			{ W, H, outW, outH, count: tiles.length }
		)
	);
	for (let i = 0; i < tiles.length; i++) {
		throwIfAborted(ctx.signal);
		const t = tiles[i]!;
		const input = new ort.Tensor('float32', planarRegion(rgba, W, t.px, t.py, t.pw, t.ph), [1, 3, t.ph, t.pw]);
		const result = await session.run({ [inputName]: input });
		const tensor = result[outputName]!;
		if (tensor.dims[2] !== t.ph * FACTOR || tensor.dims[3] !== t.pw * FACTOR)
			throw new ToolError('The upscaler model returned an unexpected size.', 'Try downloading the model again from Settings.');
		writeTile(out.data, outW, tensor.data as Float32Array, t, FACTOR, scale);
		ctx.progress(
			(0.95 * (i + 1)) / tiles.length,
			phrase('Upscaling tile {index} of {count}', { index: i + 1, count: tiles.length })
		);
	}

	if (alpha) {
		// The model is RGB-only: enlarge the transparency smoothly and lay it over the result.
		const mask = createCanvas(outW, outH);
		const g = ctx2d(mask);
		g.imageSmoothingQuality = 'high';
		g.drawImage(source, 0, 0, outW, outH);
		const a = g.getImageData(0, 0, outW, outH).data;
		for (let i = 3; i < a.length; i += 4) out.data[i] = a[i]!;
	}

	const canvas = createCanvas(outW, outH);
	ctx2d(canvas).putImageData(out, 0, 0);
	const choice = str(params.format, 'keep');
	const format: ImageFormat = choice === 'keep' ? keepFormat(f.type, alpha) : (choice as ImageFormat);
	const quality = num(params.quality, 92);
	ctx.progress(0.97, 'Saving');
	const blob = await encodeImage(canvas, format, quality);
	ctx.log(`${f.name}: ${W}×${H} → ${outW}×${outH} (${scale}×)`);
	return [makeFile(renameFile(f.name, { ext: FORMAT_EXT[format], suffix: `${scale}x` }), FORMAT_MIME[format], blob)];
};
