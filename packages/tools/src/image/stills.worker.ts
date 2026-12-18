/// <reference lib="webworker" />
import { phrase, ToolError } from '@tiffin/core';
import { GIFEncoder, applyPalette, quantize } from 'gifenc';
import { createCanvas, ctx2d, decodeImage } from '../lib/image';
import { gifPlan, type GifRequest, type GifUpdate } from '../lib/still-gif';
import { u8Part } from '../lib/util';

const post = (update: GifUpdate) => postMessage(update);

self.onmessage = async ({ data }: MessageEvent<GifRequest>) => {
	const { frames, side, loop, device } = data;
	try {
		const plan = gifPlan(frames, side, device);
		if ('error' in plan) throw new ToolError(plan.error);
		const { width, height } = plan;
		const gif = GIFEncoder();
		const g = ctx2d(createCanvas(width, height));
		for (const [i, frame] of frames.entries()) {
			post({ current: i + 1 });
			const image = await decodeImage(frame.file, device);
			try {
				if (image.width !== frame.width || image.height !== frame.height)
					throw new ToolError(phrase('Frame {index} changed size. Choose the images again.', { index: i + 1 }));
				const scale = Math.min(width / image.width, height / image.height);
				const w = Math.max(1, Math.round(image.width * scale));
				const h = Math.max(1, Math.round(image.height * scale));
				g.fillStyle = '#fff';
				g.fillRect(0, 0, width, height);
				g.drawImage(image, Math.floor((width - w) / 2), Math.floor((height - h) / 2), w, h);
			} finally {
				image.close();
			}
			// Unlike successive video frames, unrelated stills can have entirely different palettes.
			const rgba = g.getImageData(0, 0, width, height).data;
			const palette = quantize(rgba, 256);
			gif.writeFrame(applyPalette(rgba, palette), width, height, {
				palette, delay: frame.delay, repeat: loop ? 0 : -1
			});
		}
		gif.finish();
		post({ gif: new Blob([u8Part(gif.bytes())], { type: 'image/gif' }) });
	} catch (error) {
		post({ error: error instanceof ToolError ? error.message : 'Could not encode all frames. Try smaller images or a newer browser.' });
	}
};
