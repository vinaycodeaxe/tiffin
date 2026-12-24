import { phrase, formatBytes, renameFile, ToolError, type RunFn } from '@tiffin/core';
import {
	decodeImage,
	encodeImage,
	encodeToRange,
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
	/** Bytes the file must have, only when a minimum is set. */
	let lowest = 0;

	if (str(params.mode, 'quality') === 'target') {
		const max = num(params.targetKB, 200);
		const min = num(params.minKB);
		if (min > max) throw new ToolError('Use whole numbers and a minimum no higher than the maximum.');
		lowest = min * 1024;
		// A form with a range rejects both ends, and may count 1,000 or 1,024 bytes per KB: stay inside both.
		const target = min ? max * 1000 : max * 1024;
		const limit = min ? `${max} KB` : formatBytes(target);
		if (lowest > target) throw new ToolError('Leave more room between the minimum and the maximum.');
		if (min && scale === 1 && f.type === FORMAT_MIME[format] && f.blob.size >= lowest && f.blob.size <= target) {
			ctx.log('Already between the minimum and the maximum — kept the original.');
			return [f];
		}
		let quality = 0;
		if (format === 'png') {
			// PNG is lossless: try optimising first, then fall back to WebP/JPEG to reach the target.
			const plain = await encodeImage(canvas, 'png');
			const png = await optimizePng(plain);
			// The same pixels, packed less tightly, may clear a minimum. That isn't padding.
			if (png.size <= target) blob = png.size < lowest && plain.size <= target ? plain : png;
			else {
				format = alpha ? 'webp' : 'jpeg';
				ctx.log(
					phrase("PNG can't reach {target} losslessly — switching to {format}.", {
						target: limit,
						format: format.toUpperCase()
					})
				);
				({ blob, quality } = await encodeToRange(canvas, format, lowest, target, background));
			}
		} else {
			const res = await encodeToRange(canvas, format, lowest, target, background, (q, bytes) =>
				ctx.progress(0.5, phrase('Quality {q} → {bytes}', { q, bytes: formatBytes(bytes) }))
			);
			({ blob, quality } = res);
			if (!res.fits) ctx.log(phrase('Smallest possible is {size} — try a smaller max width.', { size: formatBytes(blob.size) }));
			else if (blob.size >= lowest) ctx.log(phrase('Fits {target} at quality {quality}', { target: limit, quality: res.quality }));
		}
		if (blob.size < lowest) {
			const size = formatBytes(blob.size);
			if (format === 'png') ctx.log(phrase('This PNG is only {size}, and a PNG has no quality to raise. Choose JPG as the format, or start from a larger picture.', { size }));
			else if (quality < 100) ctx.log(phrase('No quality lands between {min} and {max} KB. The closest below is {size}. Allow a wider range or change the max width slightly.', { min, max, size }));
			else if (scale < 1) ctx.log(phrase('At full quality this is only {size}. Raise the max width, which made the picture smaller.', { size }));
			else ctx.log(phrase('At full quality this is only {size}: the picture is too small for a {min} KB minimum. Use a larger original photo or scan. Enlarging this one would add no detail.', { size, min }));
		} else if (f.blob.size < lowest && f.type === FORMAT_MIME[format] && scale === 1)
			ctx.log(
				format === 'png'
					? 'Packed less tightly to reach the minimum. The picture is exactly the same.'
					: 'Saved at a higher quality to reach the minimum. This adds no detail to the picture.'
			);
	} else {
		const quality = num(params.quality, 78);
		blob = format === 'png' ? await optimizePng(await encodeImage(canvas, 'png')) : await encodeImage(canvas, format, quality, background);
	}

	// Never hand back something bigger than the original in the same format, unless the original is under the minimum.
	if (blob.size >= f.blob.size && f.blob.size >= lowest && f.type === FORMAT_MIME[format] && scale === 1) {
		ctx.log('Already well compressed — kept the original.');
		return [f];
	}
	ctx.log(`${f.name}: ${formatBytes(f.blob.size)} → ${formatBytes(blob.size)}`);
	return [makeFile(renameFile(f.name, { ext: FORMAT_EXT[format] }), FORMAT_MIME[format], blob)];
};
