import { phrase, renameFile, ToolError, type RunContext, type RunFn, type TFile } from '@tiffin/core';
import type { VideoSample } from 'mediabunny';
import { loadFonts, scriptsIn, type Script } from '../lib/fonts';
import { createCanvas, ctx2d } from '../lib/image';
import { CONTAINERS, containerFor, openMedia, transcode } from '../lib/media';
import { cueAt, isSubtitleFile, parseSubtitles, wrapText, type Cue } from '../lib/subtitles';
import { makeFile, str, u8Part } from '../lib/util';

const SIZES: Record<string, number> = { small: 0.042, medium: 0.055, large: 0.07 };
const SYSTEM = "system-ui, -apple-system, 'Segoe UI', Roboto, 'Noto Sans', sans-serif";

interface Style {
	size: number;
	color: string;
	box: boolean;
	top: boolean;
}

interface Rect {
	x: number;
	y: number;
	w: number;
	h: number;
}

type Canvas2D = ReturnType<typeof ctx2d>;

/**
 * Bundled fonts for the cues' scripts (Arimo, and Noto for Indian scripts), installed where this runs, so
 * subtitles look the same everywhere and Hindi or Tamil never come out as boxes. The device's own fonts are
 * the fallback where fonts can't be installed.
 */
async function captionFonts(text: string, ctx: RunContext): Promise<string> {
	const set = (globalThis as { fonts?: FontFaceSet }).fonts ?? (typeof document === 'undefined' ? undefined : document.fonts);
	if (typeof FontFace === 'undefined' || !set) return SYSTEM;
	const scripts = new Set<Script>(['latin', ...scriptsIn(text)]);
	const loaded = await loadFonts(scripts, ctx, { bold: true });
	const families: string[] = [];
	for (const script of scripts) {
		const bytes = loaded.bold.get(script) ?? loaded.regular.get(script);
		if (!bytes) continue;
		const family = `Tiffin Captions ${script}`;
		try {
			const face = new FontFace(family, bytes.slice(), { weight: '700' });
			await face.load();
			set.add(face);
			families.push(`'${family}'`);
		} catch {
			// This font can't be used here; the next family (or the device's fonts) takes over.
		}
	}
	return [...families, SYSTEM].join(', ');
}

/** Whether text in this font actually draws here: some environments (no fonts in a worker) draw nothing. */
function textDraws(font: string): boolean {
	const g = ctx2d(createCanvas(96, 48));
	g.font = `bold 32px ${font}`;
	g.fillStyle = '#fff';
	g.fillText('Hg', 8, 36);
	const px = g.getImageData(0, 0, 96, 48).data;
	for (let i = 3; i < px.length; i += 4) if (px[i]! > 0) return true;
	return false;
}

/** Draw one caption; returns the area it covers. */
function drawCaption(g: Canvas2D, text: string, w: number, h: number, s: Style, font: string): Rect {
	const px = Math.max(12, Math.round(h * s.size));
	g.font = `bold ${px}px ${font}`;
	g.textAlign = 'center';
	g.textBaseline = 'middle';
	const lines = wrapText(text, w * 0.88, (t) => g.measureText(t).width);
	const lh = px * 1.3;
	const margin = h * 0.06;
	const top = s.top ? margin : h - margin - lines.length * lh;
	let widest = 0;
	lines.forEach((line, i) => {
		const y = top + lh * (i + 0.5);
		const tw = g.measureText(line).width;
		widest = Math.max(widest, tw);
		if (s.box) {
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
	const x = Math.max(0, Math.floor(w / 2 - widest / 2 - px));
	const y = Math.max(0, Math.floor(top - px * 0.2));
	return { x, y, w: Math.min(w - x, Math.ceil(widest + px * 2)), h: Math.min(h - y, Math.ceil(lines.length * lh + px * 0.4)) };
}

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
	const style: Style = {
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
		const cues: Cue[] = parseSubtitles(await sub.blob.text());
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
