import { renameFile, ToolError, type RunFn, type TFile } from '@tiffin/core';
import type { VideoSample } from 'mediabunny';
import { createCanvas, ctx2d } from '../lib/image';
import { CONTAINERS, containerFor, openMedia, transcode } from '../lib/media';
import { cueAt, isSubtitleFile, parseSubtitles, wrapText, type Cue } from '../lib/subtitles';
import { makeFile, str, u8Part } from '../lib/util';

const SIZES: Record<string, number> = { small: 0.042, medium: 0.055, large: 0.07 };

interface Style {
	size: number;
	color: string;
	box: boolean;
	top: boolean;
}

function drawCaption(g: OffscreenCanvasRenderingContext2D, text: string, w: number, h: number, s: Style) {
	const px = Math.max(12, Math.round(h * s.size));
	g.font = `600 ${px}px system-ui, -apple-system, 'Segoe UI', Roboto, 'Noto Sans', sans-serif`;
	g.textAlign = 'center';
	g.textBaseline = 'middle';
	const lines = wrapText(text, w * 0.88, (t) => g.measureText(t).width);
	const lh = px * 1.3;
	const margin = h * 0.06;
	const top = s.top ? margin : h - margin - lines.length * lh;
	lines.forEach((line, i) => {
		const y = top + lh * (i + 0.5);
		if (s.box) {
			const tw = g.measureText(line).width;
			g.fillStyle = 'rgba(0, 0, 0, 0.62)';
			g.fillRect(w / 2 - tw / 2 - px * 0.35, y - lh / 2, tw + px * 0.7, lh);
		} else {
			g.lineJoin = 'round';
			g.lineWidth = Math.max(2, px * 0.16);
			g.strokeStyle = 'rgba(0, 0, 0, 0.9)';
			g.strokeText(line, w / 2, y);
		}
		g.fillStyle = s.color;
		g.fillText(line, w / 2, y);
	});
}

const stem = (name: string) => name.replace(/\.[^.]+$/, '').toLowerCase();

export const run: RunFn = async (files, params, ctx) => {
	const subs = files.filter(isSubtitleFile);
	const videos = files.filter((f) => !isSubtitleFile(f) && f.type.startsWith('video/'));
	if (!videos.length) throw new ToolError('Add the video too.', 'Drop the video together with its .srt or .vtt subtitles.');
	if (!subs.length) throw new ToolError('Add the subtitles too (.srt or .vtt).', 'Make them with “Transcribe audio & video”, or drop your own file.');
	const style: Style = {
		size: SIZES[str(params.size, 'medium')] ?? SIZES.medium!,
		color: str(params.color, '#ffffff'),
		box: str(params.style, 'box') === 'box',
		top: str(params.position, 'bottom') === 'top'
	};
	const results: TFile[] = [];
	for (const [i, v] of videos.entries()) {
		// Pair by name (clip.mp4 + clip.srt); a single subtitle file goes with every video.
		const sub = subs.find((s) => stem(s.name) === stem(v.name)) ?? (subs.length === 1 ? subs[0] : subs[i]);
		if (!sub) {
			ctx.log(`No subtitles for “${v.name}” — skipped.`);
			continue;
		}
		const cues: Cue[] = parseSubtitles(await sub.blob.text());
		if (!cues.length) throw new ToolError(`No subtitles found in “${sub.name}”.`, 'Use an .srt or .vtt file with timed lines.');
		const { input } = await openMedia(v);
		let container;
		try {
			container = containerFor(await input.getMimeType(), true);
		} finally {
			input.dispose();
		}
		let canvas: OffscreenCanvas | null = null;
		const process = (sample: VideoSample): OffscreenCanvas => {
			const w = sample.displayWidth;
			const h = sample.displayHeight;
			if (!canvas || canvas.width !== w || canvas.height !== h) canvas = createCanvas(w, h);
			const g = ctx2d(canvas);
			sample.draw(g, 0, 0, w, h);
			const text = cueAt(cues, sample.timestamp);
			if (text) drawCaption(g, text, w, h, style);
			return canvas;
		};
		const out = await transcode(v, { container, video: { process, forceTranscode: true } }, ctx);
		ctx.log(`${v.name}: ${cues.length} subtitle${cues.length === 1 ? '' : 's'} burned in from ${sub.name}`);
		const info = CONTAINERS[container];
		results.push(makeFile(renameFile(v.name, { ext: info.ext, suffix: 'subtitled' }), info.mime, u8Part(out.bytes)));
	}
	if (!results.length) throw new ToolError('No video had matching subtitles.', 'Give each video and its subtitle file the same name, or add just one subtitle file.');
	return results;
};
