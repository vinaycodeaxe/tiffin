import { renameFile, ToolError, type RunFn } from '@tiffin/core';
import { createCanvas, ctx2d, encodeImage } from '../lib/image';
import { formatTime, frameTimes, openMedia } from '../lib/media';
import { makeFile, num, str, throwIfAborted } from '../lib/util';

export const run: RunFn = async (files, params, ctx) => {
	const f = files[0]!;
	const { M, input } = await openMedia(f);
	try {
		const track = await input.getPrimaryVideoTrack();
		if (!track) throw new ToolError(`“${f.name}” has no video.`);
		if (!(await track.canDecode())) {
			throw new ToolError(`This browser can't read the video in “${f.name}”${track.codec ? ` (${track.codec.toUpperCase()})` : ''}.`, 'Try Chrome, Edge or Safari, or convert it to MP4 first.');
		}
		const duration = await input.computeDuration();
		const mode = str(params.mode, 'interval') as 'interval' | 'times' | 'sheet';
		const times = frameTimes(mode, duration, { every: num(params.every, 5), times: str(params.times), count: num(params.count, 12) });
		if (!times.length) {
			throw new ToolError(mode === 'times' ? 'Add at least one time within the video.' : `“${f.name}” is too short.`, `It is ${formatTime(duration)} long.`);
		}
		const sheet = mode === 'sheet';
		const wanted = Math.round(num(params.width, 0));
		const width = sheet ? Math.min(track.displayWidth, wanted || 320) : wanted > 0 ? Math.min(wanted, track.displayWidth) : track.displayWidth;
		const height = Math.max(2, Math.round((track.displayHeight * width) / track.displayWidth));
		const sink = new M.CanvasSink(track, { width, height, fit: 'fill' });
		const format = str(params.format, 'jpeg') === 'png' ? 'png' : 'jpeg';
		const ext = format === 'png' ? 'png' : 'jpg';
		const mime = format === 'png' ? 'image/png' : 'image/jpeg';

		if (sheet) {
			const cols = Math.max(1, Math.min(12, Math.round(num(params.columns, 4))));
			const rows = Math.ceil(times.length / cols);
			const gap = 8;
			const label = Math.max(14, Math.round(height * 0.09));
			const out = createCanvas(cols * width + (cols + 1) * gap, rows * height + (rows + 1) * gap);
			const g = ctx2d(out);
			g.fillStyle = '#111';
			g.fillRect(0, 0, out.width, out.height);
			g.font = `600 ${label}px system-ui, sans-serif`;
			g.textBaseline = 'bottom';
			let i = 0;
			for await (const wc of sink.canvasesAtTimestamps(times)) {
				throwIfAborted(ctx.signal);
				const x = gap + (i % cols) * (width + gap);
				const y = gap + Math.floor(i / cols) * (height + gap);
				if (wc) g.drawImage(wc.canvas, x, y, width, height);
				const text = formatTime(times[i]!);
				g.fillStyle = 'rgba(0,0,0,0.6)';
				g.fillRect(x, y + height - label - 6, g.measureText(text).width + 12, label + 6);
				g.fillStyle = '#fff';
				g.fillText(text, x + 6, y + height - 3);
				i++;
				ctx.progress(0.1 + 0.85 * (i / times.length), `Frame ${i} of ${times.length}`);
			}
			ctx.log(`Contact sheet: ${times.length} frames, ${out.width}×${out.height}`);
			return [makeFile(renameFile(f.name, { ext, suffix: 'contact-sheet' }), mime, await encodeImage(out, format, 88))];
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
			results.push(makeFile(renameFile(f.name, { ext, suffix: `frame-${stamp}` }), mime, await encodeImage(frame, format, 90)));
			ctx.progress(0.1 + 0.85 * (i / times.length), `Frame ${i} of ${times.length}`);
		}
		ctx.log(`${results.length} frame${results.length === 1 ? '' : 's'} at ${width}×${height}`);
		return results;
	} finally {
		input.dispose();
	}
};
