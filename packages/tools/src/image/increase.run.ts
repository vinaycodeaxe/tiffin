import { formatBytes, phrase, renameFile, ToolError, uiLabel, type RunFn, type UiMessage } from '@tiffin/core';
import { enlargeToRange } from '../lib/enlarge';
import { withoutMetadata } from '../lib/exif';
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
import { bool, makeFile, num, str, throwIfAborted } from '../lib/util';

/** Forms take no picture near this. It also keeps every try quick, and within a phone's memory. */
const MAX_PIXELS = 16_000_000;

/** The best quality comes first, more pixels only if that isn't enough. Nothing is ever added to fill the file up. */
export const run: RunFn = async (files, params, ctx) => {
	const f = files[0]!;
	const [min, max] = [num(params.minKB, 20), num(params.maxKB, 50)];
	if (min > max) throw new ToolError('Use whole numbers and a minimum no higher than the maximum.');
	// A form may count 1,000 or 1,024 bytes per KB: stay inside both.
	const [low, high] = [min * 1024, max * 1000];
	if (low > high) throw new ToolError('Leave more room between the minimum and the maximum.');

	const bitmap = await decodeImage(f, ctx.device);
	const canvas = toCanvas(bitmap);
	bitmap.close();
	const alpha = hasAlpha(canvas, canvas.width, canvas.height);
	const chosen = str(params.format, 'keep');
	let format: ImageFormat = chosen === 'keep' ? keepFormat(f.type, alpha) : (chosen as ImageFormat);
	const same = f.type === FORMAT_MIME[format];
	const kept = await withoutMetadata(f);
	if (kept && same && kept.blob.size >= low && kept.blob.size <= high) return [{ ...kept, note: uiLabel('Already between the minimum and the maximum — kept the original.') }];

	const keepPixels = bool(params.keepPixels);
	const whole = { width: canvas.width, height: canvas.height };
	let best: { file: Blob; width: number; height: number; fits: boolean } | undefined;
	let encode = (source: OffscreenCanvas): Promise<Blob> => encodeImage(source, 'png');
	if (format === 'png') {
		const plain = await encode(canvas);
		// Packing a PNG tighter takes long and never saves this much.
		const tight = plain.size > high && plain.size <= high * 8 ? await optimizePng(plain) : plain;
		if (tight !== plain) encode = async (source) => optimizePng(await encodeImage(source, 'png'));
		if (tight.size <= high) best = { file: tight, ...whole, fits: true };
		else {
			format = alpha ? 'webp' : 'jpeg';
			ctx.log(phrase("PNG can't reach {target} losslessly — switching to {format}.", { target: `${max} KB`, format: format.toUpperCase() }));
		}
	}
	if (!best) {
		const lossy = format as Exclude<ImageFormat, 'png'>;
		const tried = (q: number, bytes: number) => {
			throwIfAborted(ctx.signal);
			ctx.progress(0.3, phrase('Quality {q} → {bytes}', { q, bytes: formatBytes(bytes) }));
		};
		const args = [canvas, lossy, low, high, '#ffffff', tried] as const;
		const { blob, quality, ...rest } = keepPixels ? { ...(await encodeToRange(...args)), ...whole } : await encodeToFit(...args);
		best = { file: blob, ...rest };
		encode = (source) => encodeImage(source, lossy, quality);
	}
	if (best.file.size < low && !keepPixels) {
		const more = async (width: number, height: number) => {
			throwIfAborted(ctx.signal);
			ctx.progress(0.7);
			return encode(resizeTo(canvas, width, height));
		};
		best = await enlargeToRange(best, low, high, more, MAX_PIXELS);
	}

	const { file, width, height } = best;
	const size = formatBytes(file.size);
	const sizes = { sourceWidth: whole.width, sourceHeight: whole.height, width, height };
	let note: UiMessage | undefined;
	if (file.size > high) note = uiLabel('Too large at this width and height. Turn off “Keep the width and height” to fit the limit.');
	else if (file.size < low && !keepPixels)
		note = phrase('Nothing between {min} and {max} KB was possible. The closest is {size}, at {width} × {height} pixels.', { min, max, size, width, height });
	else if (file.size < low)
		note =
			format === 'png'
				? phrase('This PNG is only {size}, and a PNG has no quality to raise. Choose JPG as the format, or start from a larger picture.', { size })
				: phrase('At full quality this is only {size}. Turn off “Keep the width and height” to reach {min} KB.', { size, min });
	else if (width > whole.width || height > whole.height)
		note = phrase('Made larger to reach the minimum: {sourceWidth} × {sourceHeight} → {width} × {height} pixels. This adds no detail to the picture.', sizes);
	else if (width < whole.width || height < whole.height) note = phrase('Made smaller to fit: {sourceWidth} × {sourceHeight} → {width} × {height} pixels', sizes);
	else if (same && (kept ?? f).blob.size < low)
		note =
			format === 'png'
				? uiLabel('Packed less tightly to reach the minimum. The picture is exactly the same.')
				: uiLabel('Saved at a higher quality to reach the minimum. This adds no detail to the picture.');
	if (note) ctx.log(note);
	ctx.log(`${f.name}: ${formatBytes(f.blob.size)} → ${size}`);
	const out = makeFile(renameFile(f.name, { ext: FORMAT_EXT[format] }), FORMAT_MIME[format], file);
	return [note ? { ...out, note } : out];
};
