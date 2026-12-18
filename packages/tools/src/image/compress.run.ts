import { phrase, formatBytes, renameFile, type RunFn } from '@tiffin/core';
import {
	decodeImage,
	encodeImage,
	encodeToTarget,
	FORMAT_EXT,
	FORMAT_MIME,
	hasAlpha,
	keepFormat,
	optimizePng,
	resizeTo,
	toCanvas,
	type ImageFormat
} from '../lib/image';
import { makeFile, num, str } from '../lib/util';

export const run: RunFn = async (files, params, ctx) => {
	const f = files[0]!;
	const bitmap = await decodeImage(f, ctx.device);
	const maxSide = num(params.maxSide, 0);
	const scale = maxSide > 0 ? Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height)) : 1;
	const canvas = scale < 1 ? resizeTo(bitmap, Math.round(bitmap.width * scale), Math.round(bitmap.height * scale)) : toCanvas(bitmap);
	bitmap.close();
	const alpha = hasAlpha(canvas, canvas.width, canvas.height);
	const chosen = str(params.format, 'keep');
	let format: ImageFormat = chosen === 'keep' ? keepFormat(f.type, alpha) : (chosen as ImageFormat);
	const background = str(params.background, '#ffffff');
	let blob: Blob;

	if (str(params.mode, 'quality') === 'target') {
		const target = num(params.targetKB, 200) * 1024;
		if (format === 'png') {
			// PNG is lossless: try optimising first, then fall back to WebP/JPEG to reach the target.
			const png = await optimizePng(await encodeImage(canvas, 'png'));
			if (png.size <= target) blob = png;
			else {
				format = alpha ? 'webp' : 'jpeg';
				ctx.log(
					phrase("PNG can't reach {target} losslessly — switching to {format}.", {
						target: formatBytes(target),
						format: format.toUpperCase()
					})
				);
				blob = (await encodeToTarget(canvas, format, target, background)).blob;
			}
		} else {
			const res = await encodeToTarget(canvas, format, target, background, (q, bytes) =>
				ctx.progress(0.5, phrase('Quality {q} → {bytes}', { q, bytes: formatBytes(bytes) }))
			);
			blob = res.blob;
			ctx.log(
				res.fits
					? phrase('Fits {target} at quality {quality}', { target: formatBytes(target), quality: res.quality })
					: phrase('Smallest possible is {size} — try a smaller max width.', { size: formatBytes(blob.size) })
			);
		}
	} else {
		const quality = num(params.quality, 78);
		blob = format === 'png' ? await optimizePng(await encodeImage(canvas, 'png')) : await encodeImage(canvas, format, quality, background);
	}

	// Never hand back something bigger than the original in the same format.
	if (blob.size >= f.blob.size && f.type === FORMAT_MIME[format] && scale === 1) {
		ctx.log('Already well compressed — kept the original.');
		return [f];
	}
	ctx.log(`${f.name}: ${formatBytes(f.blob.size)} → ${formatBytes(blob.size)}`);
	return [makeFile(renameFile(f.name, { ext: FORMAT_EXT[format] }), FORMAT_MIME[format], blob)];
};
