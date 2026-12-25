import { formatBytes, phrase, renameFile, ToolError, type RunFn } from '@tiffin/core';
import { ctx2d, decodeImage, resizeTo, samplePixels, toCanvas } from '../lib/image';
import { finishSvg, isEmpty, looksLikePhoto, prepareTrace, svgShapes, tracePixels, type TraceStyle } from '../lib/trace';
import { photoNote } from '../lib/trace-limits';
import { bool, makeFile, num, str, throwIfAborted } from '../lib/util';
import { vectorize } from '../lib/vtracer';

export const run: RunFn = async (files, params, ctx) => {
	const f = files[0]!;
	const style = str(params.style, 'logo') as TraceStyle;
	const bitmap = await decodeImage(f, ctx.device);
	const { width, height } = bitmap;
	let photo = false;
	let canvas: OffscreenCanvas;
	const limit = tracePixels(style, ctx.device);
	try {
		photo = style !== 'lines' && looksLikePhoto(samplePixels(bitmap));
		const scale = Math.sqrt(limit / (width * height));
		canvas = scale < 1 ? resizeTo(bitmap, Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale))) : toCanvas(bitmap);
	} finally {
		bitmap.close();
	}
	throwIfAborted(ctx.signal);
	// Before the slow part, so the preview can say it while tracing.
	if (photo) ctx.log(photoNote);
	ctx.progress(0.2, 'Finding the shapes');
	const job = prepareTrace(
		ctx2d(canvas).getImageData(0, 0, canvas.width, canvas.height),
		{
			style,
			colours: Math.round(num(params.colours)),
			detail: num(params.detail, 50),
			clear: bool(params.clear),
			ink: str(params.ink, '#000000')
		},
		limit
	);
	throwIfAborted(ctx.signal);
	ctx.progress(0.5, 'Drawing the curves');
	const svg = isEmpty(job.pixels) ? '' : finishSvg(await vectorize(job.pixels, job.options, ctx), job, width, height);
	const { shapes, colours } = svgShapes(svg);
	if (!shapes)
		throw new ToolError(
			style === 'lines' ? 'No lines found in this picture.' : 'There is nothing to trace in this picture.',
			style === 'lines' ? 'Raise Detail for faint lines, or try the logo style.' : 'It’s see-through or a single colour.'
		);

	const out = makeFile(renameFile(f.name, { ext: 'svg' }), 'image/svg+xml', svg);
	ctx.log(
		style === 'lines'
			? phrase('{name}: {size}, shapes: {shapes}', { name: f.name, shapes, size: formatBytes(out.blob.size) })
			: phrase('{name}: {size}, shapes: {shapes}, colours: {colours}', { name: f.name, shapes, colours, size: formatBytes(out.blob.size) })
	);
	if (job.inverted) ctx.log('Light lines on a dark background: traced the lines, not the background.');
	if (style === 'logo' && bool(params.clear) && !job.cleared) ctx.log('No single background colour to leave out.');
	return [out];
};
