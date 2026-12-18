import { phrase, type RunFn } from '@tiffin/core';
import { collageLayout } from '../lib/collage';
import { createCanvas, ctx2d, decodeImage, encodeImage, FORMAT_EXT, FORMAT_MIME, type ImageFormat } from '../lib/image';
import { makeFile, num, str, throwIfAborted } from '../lib/util';

export const run: RunFn = async (files, params, ctx) => {
	const width = Math.min(8000, Math.max(200, Math.round(num(params.width, 2000))));
	const layout = str(params.layout, 'grid');
	// Photos never need more pixels than their place on the collage, so shrink each as it's decoded.
	const cap = Math.min(width, Math.max(256, (2.5 * width) / Math.sqrt(files.length)));
	const photos: OffscreenCanvas[] = [];
	for (const [i, f] of files.entries()) {
		ctx.progress((i / files.length) * 0.7, phrase('Reading {name}', { name: f.name }));
		const bitmap = await decodeImage(f, ctx.device);
		throwIfAborted(ctx.signal);
		const k = Math.min(1, cap / Math.max(bitmap.width, bitmap.height));
		const c = createCanvas(bitmap.width * k, bitmap.height * k);
		const g = ctx2d(c);
		g.imageSmoothingQuality = 'high';
		g.drawImage(bitmap, 0, 0, c.width, c.height);
		bitmap.close();
		photos.push(c);
	}

	ctx.progress(0.8, 'Arranging');
	const plan = collageLayout(
		photos.map((p) => ({ w: p.width, h: p.height })),
		{
			layout: layout === 'row' || layout === 'column' ? layout : 'grid',
			columns: num(params.columns, 0),
			width,
			gap: Math.max(0, num(params.gap, 12)),
			fit: str(params.fit, 'fill') === 'fit' ? 'fit' : 'fill'
		}
	);
	const out = createCanvas(plan.W, plan.H);
	const g = ctx2d(out);
	g.fillStyle = str(params.background, '#ffffff');
	g.fillRect(0, 0, plan.W, plan.H);
	g.imageSmoothingQuality = 'high';
	plan.cells.forEach((p, i) => g.drawImage(photos[i]!, p.sx, p.sy, p.sw, p.sh, p.dx, p.dy, p.dw, p.dh));

	const choice = str(params.format, 'jpeg');
	const format: ImageFormat = choice === 'png' || choice === 'webp' ? choice : 'jpeg';
	const blob = await encodeImage(out, format, 90, str(params.background, '#ffffff'));
	if (plan.W < width) ctx.log(phrase("Scaled to {W} px wide to stay within this browser's image size limit.", { W: plan.W }));
	ctx.log(phrase('{count} photos → {W}×{H} px', { count: files.length, W: plan.W, H: plan.H }));
	return [makeFile(`collage.${FORMAT_EXT[format]}`, FORMAT_MIME[format], blob)];
};
