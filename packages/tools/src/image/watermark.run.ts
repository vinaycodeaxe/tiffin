import { phrase, renameFile, ToolError, type RunFn } from '@tiffin/core';
import { ctx2d, decodeImage, encodeImage, FORMAT_EXT, FORMAT_MIME, keepFormat, toCanvas, type ImageFormat } from '../lib/image';
import { drawWatermark, watermarkOptions } from '../lib/watermark';
import { makeFile, str, throwIfAborted } from '../lib/util';

/** The logo travels as a PNG/JPEG/WebP data URL (the picker rasterises anything else). */
async function loadLogo(dataUrl: string): Promise<ImageBitmap> {
	const m = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl);
	if (!m) throw new ToolError('Choose a logo image first.', 'Use “Choose logo” above the options, or switch to a text watermark.');
	const bytes = Uint8Array.from(atob(m[2]!), (c) => c.charCodeAt(0));
	try {
		return await createImageBitmap(new Blob([bytes], { type: m[1] }));
	} catch {
		throw new ToolError("Couldn't open the logo image.", 'Try a PNG or JPG logo.');
	}
}

export const run: RunFn = async (files, params, ctx) => {
	const f = files[0]!;
	const options = watermarkOptions(params);
	const logo = str(params.type, 'text') === 'logo' ? await loadLogo(str(params.logo)) : null;
	if (!logo && !options.text.trim()) throw new ToolError('Type the watermark text first.');
	const bitmap = await decodeImage(f, ctx.device);
	throwIfAborted(ctx.signal);
	const canvas = toCanvas(bitmap);
	bitmap.close();
	drawWatermark(ctx2d(canvas), canvas.width, canvas.height, options, logo);
	logo?.close();

	const choice = str(params.format, 'keep');
	const format: ImageFormat = choice === 'jpeg' || choice === 'png' || choice === 'webp' ? choice : keepFormat(f.type, false);
	const blob = await encodeImage(canvas, format, 90);
	ctx.log(phrase('{name}: {value} added', { name: f.name, value: logo ? phrase('logo') : `“${options.text.trim()}”` }));
	return [makeFile(renameFile(f.name, { ext: FORMAT_EXT[format], suffix: 'watermarked' }), FORMAT_MIME[format], blob)];
};
