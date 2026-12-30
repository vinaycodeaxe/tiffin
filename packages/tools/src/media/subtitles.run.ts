import { phrase, renameFile, ToolError, type RunFn, type TFile } from '@tiffin/core';
import type { Input, Rotation, VideoSample } from 'mediabunny';
import { captionPlanes, hasPlanes, withCaption, type CaptionPlanes } from '../lib/caption-planes';
import { captionFonts, drawTurned, textDraws, type CaptionStyle } from '../lib/captions';
import { createCanvas, ctx2d } from '../lib/image';
import { CONTAINERS, containerFor, openMedia, transcode } from '../lib/media';
import { decodeSubtitles } from '../lib/subtitle-edit';
import { smallPicture } from '../lib/preview';
import { cueAt, isSubtitleFile, parseSubtitles, type Cue } from '../lib/subtitles';
import { makeFile, str, throwIfAborted } from '../lib/util';
import { videoPicture } from '../lib/video-picture';

const SIZES: Record<string, number> = { small: 0.042, medium: 0.055, large: 0.07 };

/** Milliseconds from one picture on the screen to the next. */
const LOOKS = 10_000;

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
		let canvas: OffscreenCanvas | null = null;
		const canvasFor = (w: number, h: number, willReadFrequently = false) => {
			if (!canvas || canvas.width !== w || canvas.height !== h) canvas = createCanvas(w, h);
			return ctx2d(canvas, willReadFrequently);
		};
		const undrawn = () => new ToolError('This browser couldn’t draw the subtitles onto the video, so nothing was burned in.', 'Try a recent Chrome, Edge or Safari.');
		let checked = false;
		let burned = 0;
		let last: { of: string; planes: CaptionPlanes } | undefined;
		/** The caption is drawn once and then written into each picture's own pixels. */
		const planesOf = ({ codedWidth: w, codedHeight: h, colorSpace }: VideoSample, turn: Rotation, text: string): CaptionPlanes => {
			const of = [w, h, colorSpace.matrix, colorSpace.fullRange, text].join();
			if (last?.of === of) return last.planes;
			const g = canvasFor(w, h, true);
			g.clearRect(0, 0, w, h);
			const covered = drawTurned(g, text, w, h, turn, style, font);
			// Some letters reach out of their line, such as those of Urdu.
			const more = Math.round((turn % 180 ? w : h) * style.size);
			const even = (from: number, size: number, most: number) => [Math.max(0, from - more) & ~1, Math.min(most, (from + size + more + 1) & ~1)] as const;
			const [x, right] = even(covered.x, covered.w, w);
			const [y, bottom] = even(covered.y, covered.h, h);
			const area = { x, y, w: right - x, h: bottom - y };
			const planes = captionPlanes(area, g.getImageData(x, y, area.w, area.h).data, colorSpace);
			if (planes.stays.every((stay) => stay === 255)) throw undrawn();
			last = { of, planes };
			return planes;
		};
		/** For pictures whose own pixels are out of reach. Then this gets all of them, or the colours would change with each caption. */
		const overCanvas = (sample: VideoSample, turn: Rotation, text: string): VideoSample => {
			sample.setRotation(0);
			const w = sample.displayWidth;
			const h = sample.displayHeight;
			const g = canvasFor(w, h);
			sample.draw(g, 0, 0, w, h);
			const plain = checked || !text ? null : g.getImageData(0, 0, w, h).data;
			const area = text ? drawTurned(g, text, w, h, turn, style, font) : null;
			// The frame is built from the pixels themselves: a canvas snapshot can miss drawing that's still queued.
			const pixels = g.getImageData(0, 0, w, h);
			if (plain && area) {
				const box = (d: Uint8ClampedArray) => {
					const out = new Uint8ClampedArray(area.w * area.h * 4);
					for (let row = 0; row < area.h; row++)
						out.set(d.subarray(((area.y + row) * w + area.x) * 4, ((area.y + row) * w + area.x + area.w) * 4), row * area.w * 4);
					return out;
				};
				// Never hand back a video that looks done but has no subtitles in it.
				if (same(box(plain), box(pixels.data))) throw undrawn();
				checked = true;
			}
			return videoPicture(M, pixels, sample);
		};
		let direct = true;
		/** The picture as it goes into the new video. */
		const captioned = async (sample: VideoSample, turn: Rotation, text: string): Promise<VideoSample> => {
			let picture: VideoSample | null = null;
			direct &&= hasPlanes(sample);
			// Pictures without a caption go through untouched.
			if (direct) picture = text ? await withCaption(M, sample, planesOf(sample, turn, text)) : sample;
			if (picture) return picture;
			direct = false;
			return overCanvas(sample, turn, text);
		};
		let shown = { text: '', at: -Infinity };
		/** Shows how it will look, when there's another subtitle than the last time. Without a picture, the work goes on. */
		const show = async (picture: VideoSample, turn: Rotation, text: string) => {
			if (!ctx.show || !text || text === shown.text || performance.now() - shown.at < LOOKS) return;
			shown = { text, at: performance.now() };
			const small = await smallPicture(picture, turn).catch(() => null);
			if (small) ctx.show({ kind: 'picture', picture: small });
		};
		const outside = () => new ToolError(
			phrase('None of the subtitles in “{name}” fall within “{name2}”.', { name: sub.name, name2: v.name }),
			'Check that the times match the video.'
		);
		/** Shows how it will look before the long part begins, in the middle of a subtitle, as pictures often fade in at its start. */
		const firstLook = async (input: Input, length: number) => {
			const time = cues.map(({ start, end }) => (start + end) / 2).find((middle) => middle < length);
			const track = await input.getPrimaryVideoTrack();
			if (!ctx.show || !track || time === undefined) return;
			const sample = await new M.VideoSampleSink(track).getSample(time);
			if (!sample) return;
			const turn = sample.rotation;
			const text = cueAt(cues, time);
			const picture = await captioned(sample, turn, text);
			await show(picture, turn, text);
			picture.close();
			sample.close();
		};
		const { input } = await openMedia(v);
		let container;
		try {
			container = containerFor(await input.getMimeType(), true);
			const length = await input.computeDuration();
			if (cues.every((cue) => cue.start >= length)) throw outside();
			await firstLook(input, length).catch((error: unknown) => {
				if (error instanceof ToolError) throw error;
			});
		} finally {
			input.dispose();
		}
		throwIfAborted(ctx.signal);
		const process = async (sample: VideoSample, turn: Rotation): Promise<VideoSample> => {
			const text = cueAt(cues, sample.timestamp);
			const picture = await captioned(sample, turn, text);
			if (text) burned++;
			await show(picture, turn, text);
			return picture;
		};
		const out = await transcode(v, { container, video: { process, forceTranscode: true }, what: phrase('Adding the subtitles') }, ctx);
		if (!burned) throw outside();
		ctx.log(
			phrase(
				cues.length === 1 ? '{name}: {count} subtitle burned in from {name2}' : '{name}: {count} subtitles burned in from {name2}',
				{ name: v.name, count: cues.length, name2: sub.name }
			)
		);
		const info = CONTAINERS[container];
		results.push(makeFile(renameFile(v.name, { ext: info.ext, suffix: 'subtitled' }), info.mime, out.blob));
	}
	if (!results.length) throw new ToolError('No video had matching subtitles.', 'Give each video and its subtitle file the same name, or add just one subtitle file.');
	return results;
};
