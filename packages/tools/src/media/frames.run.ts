import { phrase, maxPixels, renameFile, ToolError, type RunFn } from '@tiffin/core';
import { createCanvas, ctx2d, encodeImage, FORMAT_EXT, FORMAT_MIME } from '../lib/image';
import { formatTime, frameTimes, openMedia } from '../lib/media';
import { makeFile, num, str, throwIfAborted } from '../lib/util';

export const run: RunFn = async (files, params, ctx) => {
	const f = files[0]!;
	const { M, input } = await openMedia(f);
	try {
		const track = await input.getPrimaryVideoTrack();
		if (!track) throw new ToolError(phrase('“{name}” has no video.', { name: f.name }));
		if (!(await track.canDecode())) {
			throw new ToolError(
				phrase("This browser can't read the video in “{name}”{value}.", {
					name: f.name,
					value: track.codec ? ` (${track.codec.toUpperCase()})` : ''
				}),
				'Try Chrome, Edge or Safari, or convert it to MP4 first.'
			);
		}
		const duration = await input.computeDuration();
		const mode = str(params.mode, 'interval') as 'interval' | 'times' | 'sheet';
		const times = frameTimes(mode, duration, { every: num(params.every, 5), times: str(params.times), count: num(params.count, 12) });
		if (!times.length) {
			throw new ToolError(
				mode === 'times' ? 'Add at least one time within the video.' : phrase('“{name}” is too short.', { name: f.name }),
				phrase('It is {duration} long.', { duration: formatTime(duration) })
			);
		}
		const sheet = mode === 'sheet';
		const wanted = Math.round(num(params.width, 0));
		const width = sheet ? Math.min(track.displayWidth, wanted || 320) : wanted > 0 ? Math.min(wanted, track.displayWidth) : track.displayWidth;
		const height = Math.max(2, Math.round((track.displayHeight * width) / track.displayWidth));
		const sink = new M.CanvasSink(track, { width, height, fit: 'fill' });
		const format = params.format === 'png' || params.format === 'webp' ? params.format : 'jpeg';
		const ext = FORMAT_EXT[format];
		const mime = FORMAT_MIME[format];
		const quality = params.quality === 'low' ? 60 : params.quality === 'medium' ? 78 : sheet ? 88 : 90;

		if (sheet) {
			const cols = Math.max(1, Math.min(12, Math.round(num(params.columns, 4))));
			const rows = Math.ceil(times.length / cols);
			const gap = Math.round(num(params.gap, 8));
			const label = Math.max(14, Math.round(height * 0.09));
			const w = cols * width + (cols + 1) * gap;
			const h = rows * height + (rows + 1) * gap;
			if (Math.max(w, h) > 32767 || w * h > Math.min(maxPixels(ctx.device.platform), ctx.device.memoryBudget / 16))
				throw new ToolError('This contact sheet is too large. Choose fewer frames or smaller thumbnails.');
			const out = createCanvas(w, h);
			const g = ctx2d(out);
			g.fillStyle = str(params.background, '#111111');
			g.fillRect(0, 0, out.width, out.height);
			g.font = `600 ${label}px system-ui, sans-serif`;
			g.textBaseline = 'bottom';
			let i = 0;
			for await (const wc of sink.canvasesAtTimestamps(times)) {
				throwIfAborted(ctx.signal);
				const x = gap + (i % cols) * (width + gap);
				const y = gap + Math.floor(i / cols) * (height + gap);
				if (wc) g.drawImage(wc.canvas, x, y, width, height);
				if (params.labels !== false) {
					const text = formatTime(times[i]!);
					g.fillStyle = 'rgba(0,0,0,0.6)';
					g.fillRect(x, y + height - label - 6, g.measureText(text).width + 12, label + 6);
					g.fillStyle = '#fff';
					g.fillText(text, x + 6, y + height - 3);
				}
				i++;
				ctx.progress(0.1 + 0.85 * (i / times.length), phrase('Frame {index} of {count}', { index: i, count: times.length }));
			}
			ctx.log(phrase('Contact sheet: {count} frames, {width}×{height}', { count: times.length, width: out.width, height: out.height }));
			return [makeFile(renameFile(f.name, { ext, suffix: 'contact-sheet' }), mime, await encodeImage(out, format, quality))];
		}

		const results = [];
		let i = 0;
		for await (const wc of sink.canvasesAtTimestamps(times)) {
			throwIfAborted(ctx.signal);
			const t = times[i++]!;
			if (!wc) continue;
			const canvas = wc.canvas instanceof OffscreenCanvas ? wc.canvas : null;
			const frame = canvas ?? createCanvas(width, height);
			if (!canvas) ctx2d(frame).drawImage(wc.canvas, 0, 0);
			const stamp = `${String(i).padStart(3, '0')}-${t.toFixed(1)}s`;
			results.push(makeFile(renameFile(f.name, { ext, suffix: `frame-${stamp}` }), mime, await encodeImage(frame, format, quality)));
			ctx.progress(0.1 + 0.85 * (i / times.length), phrase('Frame {index} of {count}', { index: i, count: times.length }));
		}
		ctx.log(
			phrase(results.length === 1 ? '{count} frame at {width}×{height}' : '{count} frames at {width}×{height}', {
				count: results.length,
				width,
				height
			})
		);
		return results;
	} finally {
		input.dispose();
	}
};
