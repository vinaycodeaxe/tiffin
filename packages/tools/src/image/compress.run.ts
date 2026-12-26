import { phrase, formatBytes, renameFile, ToolError, uiLabel, type RunFn, type UiMessage } from '@tiffin/core';
import {
	decodeImage,
	encodeImage,
	encodeToFit,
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
import { withoutMetadata } from '../lib/exif';
import { bool, makeFile, num, str, throwIfAborted } from '../lib/util';

export const run: RunFn = async (files, params, ctx) => {
	const f = files[0]!;
	/** What's handed back when a new copy would be no better, if the photo can be passed on. */
	const kept = await withoutMetadata(f);
	const bitmap = await decodeImage(f, ctx.device);
	const { width: sourceWidth, height: sourceHeight } = bitmap;
	const maxSide = num(params.maxSide, 0);
	const scale = maxSide > 0 ? Math.min(1, maxSide / Math.max(sourceWidth, sourceHeight)) : 1;
	const canvas = scale < 1 ? resizeTo(bitmap, Math.round(sourceWidth * scale), Math.round(sourceHeight * scale)) : toCanvas(bitmap);
	bitmap.close();
	const alpha = hasAlpha(canvas, canvas.width, canvas.height);
	const chosen = str(params.format, 'keep');
	let format: ImageFormat = chosen === 'keep' ? keepFormat(f.type, alpha) : (chosen as ImageFormat);
	const background = str(params.background, '#ffffff');
	let blob: Blob;
	let note: UiMessage | undefined;
	/** Bytes the file must have, only when a minimum is set. */
	let lowest = 0;

	if (str(params.mode, 'quality') === 'target') {
		const max = num(params.targetKB, 200);
		const min = num(params.minKB);
		if (min > max) throw new ToolError('Use whole numbers and a minimum no higher than the maximum.');
		lowest = min * 1024;
		// A form may count 1,000 or 1,024 bytes per KB: stay inside both.
		const target = max * 1000;
		const limit = `${max} KB`;
		if (lowest > target) throw new ToolError('Leave more room between the minimum and the maximum.');
		const fits = kept && scale === 1 && f.type === FORMAT_MIME[format] && kept.blob.size >= lowest && kept.blob.size <= target;
		if (min && fits) {
			ctx.log('Already between the minimum and the maximum — kept the original.');
			return [kept];
		}
		const encode = async (to: Exclude<ImageFormat, 'png'>) => {
			const tried = (q: number, bytes: number) => {
				throwIfAborted(ctx.signal);
				ctx.progress(0.5, phrase('Quality {q} → {bytes}', { q, bytes: formatBytes(bytes) }));
			};
			const args = [canvas, to, lowest, target, background, tried] as const;
			return bool(params.keepPixels) ? { ...(await encodeToRange(...args)), width: canvas.width, height: canvas.height } : encodeToFit(...args);
		};
		let quality = 0;
		let result: Awaited<ReturnType<typeof encode>> | undefined;
		if (format === 'png') {
			// PNG is lossless: try optimising first, then fall back to WebP/JPEG to reach the target.
			const plain = await encodeImage(canvas, 'png');
			// Packing a PNG tighter takes long and never saves this much.
			const png = plain.size > target * 8 ? plain : await optimizePng(plain);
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
				result = await encode(format);
				({ blob, quality } = result);
			}
		} else {
			result = await encode(format);
			({ blob, quality } = result);
		}
		if (result) {
			const { width, height } = result;
			if (width < canvas.width || height < canvas.height) {
				// Made with a lower quality than this tool uses, but small enough as it is.
				if (fits) {
					ctx.log('Already well compressed — kept the original.');
					return [kept];
				}
				note = phrase('Made smaller to fit: {sourceWidth} × {sourceHeight} → {width} × {height} pixels', {
					sourceWidth,
					sourceHeight,
					width,
					height
				});
			} else if (!result.fits) note = uiLabel('Too large at this width and height. Turn off “Keep the width and height” to fit the limit.');
			if (note) ctx.log(note);
			if (result.fits && blob.size >= lowest) ctx.log(phrase('Fits {target} at quality {quality}', { target: limit, quality }));
		}
		if (blob.size < lowest) {
			const size = formatBytes(blob.size);
			if (format === 'png') ctx.log(phrase('This PNG is only {size}, and a PNG has no quality to raise. Choose JPG as the format, or start from a larger picture.', { size }));
			else if (quality < 100) ctx.log(phrase('No quality lands between {min} and {max} KB. The closest below is {size}. Allow a wider range or change the max width slightly.', { min, max, size }));
			else if (scale < 1) ctx.log(phrase('At full quality this is only {size}. Raise the max width, which made the picture smaller.', { size }));
			else ctx.log(phrase('At full quality this is only {size}: the picture is too small for a {min} KB minimum. Use a larger original photo or scan. Enlarging this one would add no detail.', { size, min }));
		} else if (kept && kept.blob.size < lowest && f.type === FORMAT_MIME[format] && scale === 1)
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
	if (kept && blob.size >= kept.blob.size && kept.blob.size >= lowest && f.type === FORMAT_MIME[format] && scale === 1) {
		ctx.log('Already well compressed — kept the original.');
		return [kept];
	}
	ctx.log(`${f.name}: ${formatBytes(f.blob.size)} → ${formatBytes(blob.size)}`);
	const out = makeFile(renameFile(f.name, { ext: FORMAT_EXT[format] }), FORMAT_MIME[format], blob);
	return [note ? { ...out, note } : out];
};
