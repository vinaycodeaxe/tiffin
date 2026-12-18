import { phrase, renameFile, type RunFn } from '@tiffin/core';
import { cropRect, frameSize } from '../lib/crop';
import { createCanvas, ctx2d, decodeImage, encodeImage, FORMAT_EXT, FORMAT_MIME, hasAlpha, keepFormat, percentageSize, resizeTo, roundCorners, type ImageFormat } from '../lib/image';
import { bool, makeFile, num, str } from '../lib/util';

export const run: RunFn = async (files, params, ctx) => {
	const f = files[0]!;
	const bitmap = await decodeImage(f, ctx.device);
	const turn = (((Math.round(num(params.turn, 0) / 90) * 90) % 360) + 360) % 360;
	const angle = Math.max(-45, Math.min(45, num(params.straighten, 0)));
	const flip = bool(params.flip);
	const circle = str(params.shape, 'rect') === 'circle';
	const frame = frameSize(bitmap.width, bitmap.height, turn, angle);
	const rect = cropRect(frame.width, frame.height, str(params.aspect, 'free'), str(params.box));

	let out = createCanvas(rect.w, rect.h);
	const g = ctx2d(out);
	g.imageSmoothingQuality = 'high';
	if (circle) {
		g.beginPath();
		g.ellipse(rect.w / 2, rect.h / 2, rect.w / 2, rect.h / 2, 0, 0, Math.PI * 2);
		g.clip();
	}
	// Frame centre = image centre: crop offset, then rotate (quarter turns + straighten) about it.
	g.translate(frame.width / 2 - rect.x, frame.height / 2 - rect.y);
	g.rotate(((turn + angle) * Math.PI) / 180);
	if (flip) g.scale(-1, 1);
	g.drawImage(bitmap, -bitmap.width / 2, -bitmap.height / 2);
	const srcSize = `${bitmap.width}×${bitmap.height}`;
	bitmap.close();

	const width = Math.round(num(params.width, 0));
	if (params.scaleMode === 'percent') {
		const { w, h } = percentageSize(out.width, out.height, num(params.percent, 100), ctx.device);
		if (w !== out.width || h !== out.height) out = resizeTo(out, w, h);
	} else if (width > 0 && width !== out.width) out = resizeTo(out, width, Math.max(1, Math.round((width * out.height) / out.width)));

	const rounded = params.shape === 'rounded';
	if (rounded) roundCorners(out, num(params.corners, 12));
	const chosen = str(params.format, 'keep');
	const format: ImageFormat = circle || rounded ? 'png' : chosen === 'keep' ? keepFormat(f.type, hasAlpha(out, out.width, out.height)) : (chosen as ImageFormat);
	const blob = await encodeImage(out, format, num(params.quality, 90));
	ctx.log(
		phrase('{name}: {srcSize} → {width}×{height}{value}', {
			name: f.name,
			srcSize,
			width: out.width,
			height: out.height,
			value: circle ? phrase(' circle') : ''
		})
	);
	return [makeFile(renameFile(f.name, { ext: FORMAT_EXT[format], suffix: 'cropped' }), FORMAT_MIME[format], blob)];
};
