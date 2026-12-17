import { renameFile, ToolError, type DeviceInfo, type Params, type RunFn } from '@tiffin/core';
import {
	createCanvas,
	ctx2d,
	decodeImage,
	encodeImage,
	encodeToTarget,
	FORMAT_EXT,
	FORMAT_MIME,
	hasAlpha,
	keepFormat,
	percentageSize,
	resizeTo,
	roundCorners,
	type ImageFormat
} from '../lib/image';
import { bool, makeFile, num, str } from '../lib/util';

const PRESETS: Record<string, { w: number; h: number; fit?: string }> = {
	'square-1080': { w: 1080, h: 1080, fit: 'cover' },
	'portrait-1080': { w: 1080, h: 1350, fit: 'cover' },
	'story-1080': { w: 1080, h: 1920, fit: 'cover' },
	'hd-1920': { w: 1920, h: 1080, fit: 'cover' },
	// 35×45 mm at 300 dpi.
	'passport-35x45': { w: 413, h: 531, fit: 'cover' },
	'thumb-320': { w: 320, h: 320, fit: 'contain' }
};

export const run: RunFn = async (files, params, ctx) => {
	const f = files[0]!;
	const bitmap = await decodeImage(f, ctx.device);
	const background = str(params.background, '#ffffff');
	let out: OffscreenCanvas;
	try {
		out = resize(bitmap, params, ctx.device, background);
		ctx.log(`${f.name}: ${bitmap.width}×${bitmap.height} → ${out.width}×${out.height}`);
	} finally {
		bitmap.close();
	}
	const corners = num(params.corners);
	if (corners > 0) roundCorners(out, corners);
	const chosen = str(params.format, 'keep');
	const format: ImageFormat = corners > 0 ? 'png' : chosen === 'keep' ? keepFormat(f.type, hasAlpha(out, out.width, out.height)) : (chosen as ImageFormat);
	// The application studio requests a single encode after fitting, without a lossy intermediate.
	const target = num(params.targetBytes);
	const blob = target > 0 && format !== 'png'
		? (await encodeToTarget(out, format, target, background)).blob
		: await encodeImage(out, format, num(params.quality, 88), background);
	return [makeFile(renameFile(f.name, { ext: FORMAT_EXT[format], suffix: `${out.width}x${out.height}` }), FORMAT_MIME[format], blob)];
};

function resize(bitmap: ImageBitmap, params: Params, device: DeviceInfo, background: string) {
	let source: ImageBitmap | OffscreenCanvas = bitmap;

	// Rotate / flip first so sizes refer to the upright image.
	const rotate = num(params.rotate, 0) % 360;
	const flip = bool(params.flip);
	if (rotate || flip) {
		const swap = rotate === 90 || rotate === 270;
		const c = createCanvas(swap ? bitmap.height : bitmap.width, swap ? bitmap.width : bitmap.height);
		const g = ctx2d(c);
		g.translate(c.width / 2, c.height / 2);
		g.rotate((rotate * Math.PI) / 180);
		if (flip) g.scale(-1, 1);
		g.drawImage(bitmap, -bitmap.width / 2, -bitmap.height / 2);
		source = c;
	}

	const sw = source.width;
	const sh = source.height;
	if (params.preset === 'percent') {
		const { w, h } = percentageSize(sw, sh, num(params.percent, 100), device);
		return resizeTo(source, w, h);
	}
	const preset = PRESETS[str(params.preset, 'custom')];
	const fit = preset?.fit && str(params.fit, 'contain') === 'contain' ? preset.fit : str(params.fit, 'contain');
	let tw = preset?.w ?? Math.round(num(params.width, 0));
	let th = preset?.h ?? Math.round(num(params.height, 0));
	if (!tw && !th) throw new ToolError('Enter a width or a height.');
	if (!tw) tw = Math.round((sw * th) / sh);
	if (!th) th = Math.round((sh * tw) / sw);
	const upscale = bool(params.upscale);

	let out: OffscreenCanvas;
	if (fit === 'stretch') {
		out = resizeTo(source, tw, th);
	} else if (fit === 'cover') {
		// Crop the centre to the target ratio, then scale.
		const ratio = tw / th;
		let cw = sw;
		let ch = Math.round(sw / ratio);
		if (ch > sh) {
			ch = sh;
			cw = Math.round(sh * ratio);
		}
		const crop = createCanvas(cw, ch);
		ctx2d(crop).drawImage(source, Math.round((sw - cw) / 2), Math.round((sh - ch) / 2), cw, ch, 0, 0, cw, ch);
		const s = upscale ? tw / cw : Math.min(1, tw / cw);
		out = resizeTo(crop, Math.round(cw * s), Math.round(ch * s));
	} else {
		let s = Math.min(tw / sw, th / sh);
		if (!upscale) s = Math.min(1, s);
		const w = Math.max(1, Math.round(sw * s));
		const h = Math.max(1, Math.round(sh * s));
		const scaled = resizeTo(source, w, h);
		if (fit === 'pad') {
			out = createCanvas(tw, th);
			const g = ctx2d(out);
			g.fillStyle = background;
			g.fillRect(0, 0, tw, th);
			g.drawImage(scaled, Math.round((tw - w) / 2), Math.round((th - h) / 2));
		} else out = scaled;
	}
	return out;
}
