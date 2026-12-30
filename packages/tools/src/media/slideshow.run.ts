import { messageDescription, phrase, messageDetail, ToolError, type RunContext, type RunFn, type TFile, type UiMessage } from '@tiffin/core';
import type { VideoSample } from 'mediabunny';
import { captionFonts, textDraws } from '../lib/captions';
import { createCanvas, ctx2d, decodeImage, resizeTo } from '../lib/image';
import { CONTAINERS, levelBitrate, openMedia, openOutput } from '../lib/media';
import { soundtrack, SoundWriter } from '../lib/music-mix';
import { copyLimitMB } from '../lib/music-settings';
import { drawScene, drawSlide, sceneAt, SHOW_FPS, showFades, showPlan, type ShowSettings, type Slide } from '../lib/slideshow';
import { makeFile, throwIfAborted } from '../lib/util';
import { AUDIO_RATE } from '../lib/video-edit';
import { audioBlock, chooseCodecs } from '../lib/video-out';

/** What the worker reports about each picked photo. Good ones come with a small copy for the page. */
export type PhotoReport = { width: number; height: number } | { error: UiMessage };
export interface ShowRequest {
	slides: Slide[];
	settings: ShowSettings;
	/** The last file is music, at this volume (percent). */
	music: { volume: number; loop: boolean } | null;
}

const THUMB = 720;

async function openPhotos(files: TFile[], ctx: RunContext): Promise<TFile[]> {
	const reports: PhotoReport[] = [];
	const thumbs: TFile[] = [];
	for (const [i, file] of files.entries()) {
		throwIfAborted(ctx.signal);
		ctx.progress(i / files.length, phrase('Opening photo {index} of {count}', { index: i + 1, count: files.length }));
		try {
			const photo = await decodeImage(file, ctx.device);
			const { width, height } = photo;
			const scale = Math.min(1, THUMB / Math.max(width, height));
			const small = resizeTo(photo, Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale)));
			photo.close();
			// JPEG has no transparency, which shows the background through.
			const type = /png|webp|avif/.test(file.type) ? 'image/png' : 'image/jpeg';
			thumbs.push(makeFile(file.name, type, await small.convertToBlob({ type, quality: 0.85 })));
			reports.push({ width, height });
		} catch (error) {
			reports.push({ error: messageDescription(error) });
		}
	}
	return [makeFile('photos.json', 'application/json', JSON.stringify(reports)), ...thumbs];
}

async function make(files: TFile[], { slides, settings, music }: ShowRequest, ctx: RunContext): Promise<TFile> {
	const plan = showPlan(slides, settings, ctx.device);
	if (files.length !== slides.length + (music ? 1 : 0)) throw new ToolError('Choose the photos again.');
	if (music && !(music.volume >= 0 && music.volume <= 200)) throw new ToolError('Choose volumes from 0 to 200%.');
	const { width, height } = plan;
	const text = slides.map((s) => s.caption).join(' ');
	const font = text.trim() ? await captionFonts(text, ctx) : 'sans-serif';
	if (text.trim() && !textDraws(font)) throw new ToolError('This browser couldn’t draw the captions.', 'Remove them, or try a recent Chrome, Edge or Safari.');

	const song = music ? await openMedia(files.at(-1)!) : null;
	const M = await import('mediabunny');
	const canvas = createCanvas(width, height);
	const g = ctx2d(canvas);
	const frames = new Map<number, OffscreenCanvas>();
	let place: Awaited<ReturnType<typeof openOutput>> | undefined;
	try {
		const track = song ? await song.input.getPrimaryAudioTrack() : null;
		if (song && !track) throw new ToolError(phrase('“{name}” has no sound.', { name: files.at(-1)!.name }), 'Choose another music file.');
		if (track && !(await track.canDecode()))
			throw new ToolError(phrase("This browser can't read the sound in “{name}”.", { name: files.at(-1)!.name }), 'Convert it to MP3 or WAV first.');
		const chosen = await chooseCodecs(M, 'video/mp4', { width, height }, track ? 2 : undefined);
		const bitrate = levelBitrate({ codec: chosen.video, width, height }, 'high') + (track ? 192_000 : 0);
		place = await openOutput(M, chosen.container, (bitrate * plan.duration) / 8, ctx);
		const output = new M.Output({ format: place.format, target: place.target });
		const video = new M.VideoSampleSource({ codec: chosen.video, quality: new M.Quality('high'), keyFrameInterval: 2 });
		output.addVideoTrack(video, { frameRate: SHOW_FPS });
		const audio = chosen.audio ? new M.AudioSampleSource({ codec: chosen.audio, quality: new M.Quality('high') }) : null;
		if (audio) output.addAudioTrack(audio);
		const cancel = () => void output.cancel();
		ctx.signal.addEventListener('abort', cancel);

		const load = async (index: number) => {
			if (frames.has(index)) return;
			const photo = await decodeImage(files[index]!, ctx.device);
			try {
				const frame = createCanvas(width, height);
				drawSlide(ctx2d(frame), photo, width, height, settings, slides[index]!.caption, font);
				frames.set(index, frame);
			} finally {
				photo.close();
			}
		};
		const pictures = async () => {
			let held: VideoSample | null = null;
			let shown = -1;
			try {
				for (let k = 0; k < plan.frames; k++) {
					throwIfAborted(ctx.signal);
					const scene = sceneAt(plan, k / SHOW_FPS);
					const moving = scene.mix < 1;
					if (moving || shown !== scene.slide) {
						await load(scene.slide);
						if (moving) await load(scene.slide - 1);
						for (const [index, old] of frames) {
							if (index >= scene.slide - 1) continue;
							old.width = old.height = 0;
							frames.delete(index);
						}
						drawScene(g, scene, settings.transition, (i) => frames.get(i)!, width, height);
						held?.close();
						// The pixels themselves: a canvas snapshot can miss drawing that is still queued (WebKit).
						const pixels = g.getImageData(0, 0, width, height);
						held = new M.VideoSample(pixels.data, { format: 'RGBA', codedWidth: width, codedHeight: height, timestamp: 0, duration: 1 / SHOW_FPS });
						shown = moving ? -1 : scene.slide;
					}
					const frame = held!.clone();
					frame.setTimestamp(k / SHOW_FPS);
					try {
						await video.add(frame);
					} finally {
						frame.close();
					}
					ctx.progress(0.02 + (0.95 * k) / plan.frames, phrase('Photo {index} of {count}', { index: scene.slide + 1, count: slides.length }));
				}
				video.close();
			} finally {
				held?.close();
			}
		};
		const sound = async () => {
			if (!track || !audio || !music) return;
			const start = Math.max(0, await track.getFirstTimestamp());
			const seconds = (await track.computeDuration()) - start;
			const writer = new SoundWriter(M, audio, AUDIO_RATE, (first) => audioBlock(chosen.audio!, first));
			const mix = { mode: 'replace', music: music.volume, original: 0, from: 0, at: 0, loop: music.loop, ...showFades(plan.duration) } as const;
			for await (const planes of soundtrack(M, { music: { track, start, seconds }, settings: mix, duration: plan.frames / SHOW_FPS, rate: AUDIO_RATE, signal: ctx.signal }))
				await writer.write(planes);
			await writer.finish();
		};
		try {
			await output.start();
			await Promise.all([pictures(), sound()]);
			await output.finalize();
		} catch (error) {
			throwIfAborted(ctx.signal);
			if (error instanceof ToolError) throw error;
			throw new ToolError(phrase('Making the slideshow failed: {value}', { value: phrase(messageDetail(error)) }), 'Try the smaller size, fewer photos or another browser.');
		} finally {
			ctx.signal.removeEventListener('abort', cancel);
			if (output.state !== 'finalized') await output.cancel();
		}
		const { ext, mime } = CONTAINERS[chosen.container];
		const file = makeFile(`photo-slideshow.${ext}`, mime, await place.finish());
		const { input } = await openMedia(file);
		try {
			const made = await input.getPrimaryVideoTrack();
			if (!made || made.displayWidth !== width || made.displayHeight !== height || !!(await input.getPrimaryAudioTrack()) !== !!track || Math.abs((await made.computeDuration()) - plan.frames / SHOW_FPS) > 0.1)
				throw new ToolError('The slideshow didn’t come out right, so nothing was saved.', 'Try the smaller size or another browser.');
		} finally {
			input.dispose();
		}
		return file;
	} catch (error) {
		await place?.discard();
		throw error;
	} finally {
		song?.input.dispose();
		canvas.width = canvas.height = 0;
		for (const frame of frames.values()) frame.width = frame.height = 0;
	}
}

/** Four original drawings: a hill at different times of day. */
async function samplePhotos(): Promise<TFile[]> {
	const looks = [
		['#ffb36b', '#ffe3b8', '#fff4c9', '#48635b', '#2f4640'],
		['#4f9ddb', '#cdeaff', '#fff7d1', '#4f8f57', '#356b43'],
		['#d8587a', '#ffc07a', '#ffd9a0', '#5b4a6e', '#3d3353'],
		['#141b3c', '#38457c', '#eef1ff', '#22304f', '#141d35']
	] as const;
	const [width, height] = [1200, 900];
	return Promise.all(
		looks.map(async ([top, low, light, hill, near], n) => {
			const canvas = createCanvas(width, height);
			const g = ctx2d(canvas);
			const sky = g.createLinearGradient(0, 0, 0, height);
			sky.addColorStop(0, top);
			sky.addColorStop(1, low);
			g.fillStyle = sky;
			g.fillRect(0, 0, width, height);
			g.fillStyle = light;
			g.beginPath();
			g.arc(260 + 230 * n, [480, 210, 440, 220][n]!, n === 3 ? 64 : 92, 0, 2 * Math.PI);
			g.fill();
			for (const [colour, base, swell, shift] of [[hill, 610, 110, 0.4], [near, 750, 80, 2.6]] as const) {
				g.fillStyle = colour;
				g.beginPath();
				g.moveTo(0, height);
				for (let x = 0; x <= width; x += 20) g.lineTo(x, base - swell * Math.sin(x / 210 + shift));
				g.lineTo(width, height);
				g.fill();
			}
			return makeFile(`sample-photo-${n + 1}.jpg`, 'image/jpeg', await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.9 }));
		})
	);
}

export const run: RunFn = async (files, params, ctx) => {
	if (params.action === 'sample') return samplePhotos();
	const limit = copyLimitMB(ctx.device);
	if (files.reduce((n, f) => n + f.blob.size, 0) > limit * 1e6) throw new ToolError(phrase('Keep the photos and music under {limit} MB in total on this device.', { limit }));
	if (params.action === 'open') return openPhotos(files, ctx);
	return [await make(files, params.show as unknown as ShowRequest, ctx)];
};
