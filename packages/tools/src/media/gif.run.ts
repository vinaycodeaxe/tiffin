import { phrase, renameFile, ToolError, type RunFn } from '@tiffin/core';
import { formatTime, openMedia, parseTime } from '../lib/media';
import { makeFile, num, str, throwIfAborted, u8Part } from '../lib/util';

const MAX_SECONDS = 30;
const MAX_FRAMES = 450;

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
		const start = Math.max(0, Math.min(duration, parseTime(str(params.start)) ?? 0));
		const end = Math.min(duration, parseTime(str(params.end)) ?? Math.min(duration, start + 5));
		if (end - start < 0.1) throw new ToolError(
			'The end must come after the start.',
			phrase('“{name}” is {duration} long.', { name: f.name, duration: formatTime(duration) })
		);
		if (end - start > MAX_SECONDS) {
			throw new ToolError(
				phrase('GIFs longer than {MAX_SECONDS} seconds get huge.', { MAX_SECONDS }),
				phrase('Pick up to {MAX_SECONDS} seconds with Start point and End point.', { MAX_SECONDS })
			);
		}
		const fps = Math.min(30, Math.max(2, num(params.fps, 12)));
		const width = Math.min(1080, Math.max(80, Math.round(num(params.width, 480))));
		const k = Math.min(1, width / track.displayWidth);
		const w = Math.max(2, Math.round(track.displayWidth * k));
		const h = Math.max(2, Math.round(track.displayHeight * k));
		const count = Math.min(MAX_FRAMES, Math.max(1, Math.floor((end - start) * fps)));
		const times = Array.from({ length: count }, (_, i) => start + i / fps);

		const { GIFEncoder, quantize, applyPalette } = await import('gifenc');
		const sink = new M.CanvasSink(track, { width: w, height: h, fit: 'fill' });
		const read = async (c: OffscreenCanvas | HTMLCanvasElement) =>
			(c.getContext('2d') as OffscreenCanvasRenderingContext2D).getImageData(0, 0, w, h).data;

		// One palette for the whole clip (from a few spread-out frames) keeps colours steady and the file small.
		const sampleAt = [0, 0.33, 0.66, 0.99].map((t) => times[Math.min(count - 1, Math.floor(t * count))]!);
		const samples: Uint8ClampedArray[] = [];
		for await (const wc of sink.canvasesAtTimestamps(sampleAt)) if (wc) samples.push(await read(wc.canvas));
		if (!samples.length) throw new ToolError(
			phrase('No frames found in “{name}” between {start} and {end}.', {
				name: f.name,
				start: formatTime(start),
				end: formatTime(end)
			})
		);
		const joined = new Uint8ClampedArray(samples.reduce((n, s) => n + s.length, 0));
		let at = 0;
		for (const s of samples) {
			joined.set(s, at);
			at += s.length;
		}
		const palette = quantize(joined, Math.min(256, Math.max(16, num(params.colors, 256))));

		const gif = GIFEncoder();
		const delay = Math.round(1000 / fps);
		let i = 0;
		for await (const wc of sink.canvasesAtTimestamps(times)) {
			throwIfAborted(ctx.signal);
			if (!wc) continue;
			const index = applyPalette(await read(wc.canvas), palette);
			gif.writeFrame(index, w, h, i === 0 ? { palette, delay, repeat: params.loop === false ? -1 : 0 } : { delay });
			i++;
			if (i % 5 === 0) ctx.progress(0.1 + 0.85 * (i / count), phrase('Frame {index} of {count}', { index: i, count }));
		}
		gif.finish();
		const bytes = gif.bytes();
		ctx.log(
			phrase('{index} frames, {w}×{h}, {fps} fps, {value} MB', { index: i, w, h, fps, value: (bytes.length / 1024 / 1024).toFixed(1) })
		);
		return [makeFile(renameFile(f.name, { ext: 'gif' }), 'image/gif', u8Part(bytes))];
	} finally {
		input.dispose();
	}
};
