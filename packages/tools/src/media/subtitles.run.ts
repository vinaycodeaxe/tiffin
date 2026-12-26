import { phrase, renameFile, ToolError, type RunFn, type TFile } from '@tiffin/core';
import type { VideoSample } from 'mediabunny';
import { captionFonts, drawCaption, textDraws, type CaptionStyle } from '../lib/captions';
import { createCanvas, ctx2d } from '../lib/image';
import { CONTAINERS, containerFor, openMedia, transcode } from '../lib/media';
import { decodeSubtitles } from '../lib/subtitle-edit';
import { cueAt, isSubtitleFile, parseSubtitles, type Cue } from '../lib/subtitles';
import { makeFile, str, u8Part } from '../lib/util';

const SIZES: Record<string, number> = { small: 0.042, medium: 0.055, large: 0.07 };

function same(a: Uint8ClampedArray, b: Uint8ClampedArray): boolean {
	for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
	return true;
}

const stem = (name: string) => name.replace(/\.[^.]+$/, '').toLowerCase();

export const run: RunFn = async (files, params, ctx) => {
	const subs = files.filter(isSubtitleFile);
	const videos = files.filter((f) => !isSubtitleFile(f) && f.type.startsWith('video/'));
	if (!videos.length) throw new ToolError('Add the video too.', 'Drop the video together with its .srt or .vtt subtitles.');
	if (!subs.length) throw new ToolError('Add the subtitles too (.srt or .vtt).', 'Make them with “Transcribe audio & video”, or drop your own file.');
	const style: CaptionStyle = {
		size: SIZES[str(params.size, 'medium')] ?? SIZES.medium!,
		color: str(params.color, '#ffffff'),
		box: str(params.style, 'box') === 'box',
		top: str(params.position, 'bottom') === 'top'
	};
	const M = await import('mediabunny');
	const results: TFile[] = [];
	for (const [i, v] of videos.entries()) {
		// Pair by name (clip.mp4 + clip.srt); a single subtitle file goes with every video.
		const sub = subs.find((s) => stem(s.name) === stem(v.name)) ?? (subs.length === 1 ? subs[0] : subs[i]);
		if (!sub) {
			ctx.log(phrase('No subtitles for “{name}” — skipped.', { name: v.name }));
			continue;
		}
		const { text: source, sure } = decodeSubtitles(new Uint8Array(await sub.blob.arrayBuffer()));
		if (!sure) ctx.log('The file isn’t UTF-8 text, so letters such as é or अ may come out wrong.');
		const cues: Cue[] = parseSubtitles(source, ctx.log);
		if (!cues.length) throw new ToolError(
			phrase('No subtitles found in “{name}”.', { name: sub.name }),
			'Use an .srt or .vtt file with timed lines.'
		);
		const font = await captionFonts(cues.map((c) => c.text).join(' '), ctx);
		if (!textDraws(font)) {
			throw new ToolError(
				'This browser couldn’t draw the subtitle text, so nothing was burned in.',
				'Try a recent Chrome, Edge or Safari.'
			);
		}
		const { input } = await openMedia(v);
		let container;
		try {
			container = containerFor(await input.getMimeType(), true);
		} finally {
			input.dispose();
		}
		let canvas: OffscreenCanvas | null = null;
		let checked = false;
		let burned = 0;
		const process = (sample: VideoSample): VideoSample => {
			const text = cueAt(cues, sample.timestamp);
			// Frames without a caption go through untouched.
			if (!text) return sample;
			const w = sample.displayWidth;
			const h = sample.displayHeight;
			if (!canvas || canvas.width !== w || canvas.height !== h) canvas = createCanvas(w, h);
			const g = ctx2d(canvas);
			sample.draw(g, 0, 0, w, h);
			const plain = checked ? null : g.getImageData(0, 0, w, h).data;
			const area = drawCaption(g, text, w, h, style, font);
			// The frame is built from the pixels themselves: a canvas snapshot can miss drawing that's still queued.
			const pixels = g.getImageData(0, 0, w, h);
			if (plain) {
				const box = (d: Uint8ClampedArray) => {
					const out = new Uint8ClampedArray(area.w * area.h * 4);
					for (let row = 0; row < area.h; row++)
						out.set(d.subarray(((area.y + row) * w + area.x) * 4, ((area.y + row) * w + area.x + area.w) * 4), row * area.w * 4);
					return out;
				};
				// Never hand back a video that looks done but has no subtitles in it.
				if (same(box(plain), box(pixels.data))) {
					throw new ToolError('This browser couldn’t draw the subtitles onto the video, so nothing was burned in.', 'Try a recent Chrome, Edge or Safari.');
				}
				checked = true;
			}
			burned++;
			return new M.VideoSample(pixels.data, { format: 'RGBA', codedWidth: w, codedHeight: h, timestamp: sample.timestamp, duration: sample.duration });
		};
		const out = await transcode(v, { container, video: { process, forceTranscode: true } }, ctx);
		if (!burned) throw new ToolError(
			phrase('None of the subtitles in “{name}” fall within “{name2}”.', { name: sub.name, name2: v.name }),
			'Check that the times match the video.'
		);
		ctx.log(
			phrase(
				cues.length === 1 ? '{name}: {count} subtitle burned in from {name2}' : '{name}: {count} subtitles burned in from {name2}',
				{ name: v.name, count: cues.length, name2: sub.name }
			)
		);
		const info = CONTAINERS[container];
		results.push(makeFile(renameFile(v.name, { ext: info.ext, suffix: 'subtitled' }), info.mime, u8Part(out.bytes)));
	}
	if (!results.length) throw new ToolError('No video had matching subtitles.', 'Give each video and its subtitle file the same name, or add just one subtitle file.');
	return results;
};
