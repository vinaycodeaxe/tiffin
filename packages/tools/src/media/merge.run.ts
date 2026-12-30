import { phrase, messageDetail, renameFile, ToolError, type RunFn, type TFile } from '@tiffin/core';
import type { AudioSampleSource, CanvasSource, Input, InputAudioTrack, InputVideoTrack } from 'mediabunny';
import { createCanvas, ctx2d } from '../lib/image';
import {
	AUDIO_PREFS,
	CONTAINERS,
	isContainer,
	levelBitrate,
	mediabunny,
	openMedia,
	openOutput,
	outputFormat,
	planarSample,
	sameLook,
	samplePlanes,
	SOUND_RATES,
	trackRates,
	VIDEO_PREFS,
	type Container
} from '../lib/media';
import { mergeSize, Resampler, toChannels } from '../lib/merge';
import { makeFile, num, str, throwIfAborted } from '../lib/util';

const RATE = 48_000;
const CHANNELS = 2;

interface Clip {
	file: TFile;
	input: Input;
	video: InputVideoTrack | null;
	audio: InputAudioTrack | null;
	/** Where the clip's media starts (never before 0) and how long it lasts, in seconds. */
	base: number;
	length: number;
}

async function readClips(files: TFile[]): Promise<Clip[]> {
	const clips: Clip[] = [];
	try {
		for (const file of files) {
			const { input } = await openMedia(file);
			const clip: Clip = { file, input, video: null, audio: null, base: 0, length: 0 };
			clips.push(clip);
			clip.video = await input.getPrimaryVideoTrack();
			clip.audio = await input.getPrimaryAudioTrack();
			if (!clip.video && !clip.audio) throw new ToolError(phrase('“{name}” has no video or sound.', { name: file.name }));
			clip.base = Math.max(0, await input.getFirstTimestamp());
			clip.length = Math.max(0, (await input.computeDuration()) - clip.base);
		}
	} catch (e) {
		for (const c of clips) c.input.dispose();
		throw e;
	}
	return clips;
}

/** Join videos or recordings end to end, re-encoding them to one size, frame and sound format. */
export const run: RunFn = async (files, params, ctx) => {
	if (files.length < 2) throw new ToolError('Add at least two files to join.');
	const clips = await readClips(files);
	let place: Awaited<ReturnType<typeof openOutput>> | undefined;
	try {
		const anyVideo = clips.some((c) => c.video);
		const to = str(params.to, 'auto');
		const container: Container = to === 'auto' || !isContainer(to) ? (anyVideo ? 'mp4' : 'm4a') : to;
		const info = CONTAINERS[container];
		const withVideo = info.video && anyVideo;
		const withAudio = clips.some((c) => c.audio);
		const fit = params.fit === 'cover' ? 'cover' : 'contain';
		// Check every file can be read before spending minutes on the ones before it.
		for (const c of clips) {
			if (withVideo && c.video && !(await c.video.canDecode()))
				throw new ToolError(
					phrase("This browser can't read the video in “{name}”.", { name: c.file.name }),
					'Convert it to MP4 or WebM first, or try Chrome, Edge or Safari.'
				);
			if (withAudio && c.audio && !(await c.audio.canDecode()))
				throw new ToolError(
					phrase("This browser can't read the sound in “{name}”.", { name: c.file.name }),
					'Convert it first, or try Chrome, Edge or Safari.'
				);
		}

		const M = await mediabunny(container);
		const format = outputFormat(M, container);
		const q = str(params.quality, 'high');
		const level = q === 'low' || q === 'medium' ? q : 'high';
		const quality = new M.Quality(level);
		const total = clips.reduce((t, c) => t + c.length, 0) || 1;
		let bitrate = 0;

		let canvas: OffscreenCanvas | null = null;
		let videoSource: CanvasSource | null = null;
		if (withVideo) {
			const first = clips.find((c) => c.video)!.video!;
			const size = mergeSize({ width: first.displayWidth, height: first.displayHeight }, num(params.shortSide, 0));
			const supported = format.getSupportedVideoCodecs();
			const codec = await M.getFirstEncodableVideoCodec((VIDEO_PREFS[container] ?? supported).filter((c) => supported.includes(c)), size);
			if (!codec) {
				throw new ToolError(
					phrase("This browser can't make {label} video.", { label: info.label }),
					container === 'webm' ? 'Try MP4, or another browser.' : 'Try WebM, or Chrome, Edge or Safari.'
				);
			}
			canvas = createCanvas(size.width, size.height);
			const to = { codec, ...size };
			let look = { quality, bitrate: levelBitrate(to, level) };
			if (q === 'source') {
				const sources = [];
				for (const { file, video, audio, length } of clips)
					if (video) sources.push({ codec: video.codec, width: video.displayWidth, height: video.displayHeight, bitrate: (await trackRates(file.blob, audio, length)).picture });
				look = sameLook(M, sources, to);
			}
			videoSource = new M.CanvasSource(canvas, { codec, quality: look.quality });
			bitrate += look.bitrate;
		}
		let audioSource: AudioSampleSource | null = null;
		if (withAudio) {
			const supported = format.getSupportedAudioCodecs();
			const codec = await M.getFirstEncodableAudioCodec(AUDIO_PREFS[container].filter((c) => supported.includes(c)), {
				numberOfChannels: CHANNELS,
				sampleRate: RATE
			});
			if (!codec) throw new ToolError(
				phrase("This browser can't make {label} audio.", { label: info.label }),
				'Try another format, or Chrome, Edge or Safari.'
			);
			audioSource = new M.AudioSampleSource({ codec, ...(codec.startsWith('pcm') ? {} : { quality }) });
			bitrate += codec.startsWith('pcm') ? RATE * CHANNELS * 16 : (SOUND_RATES[codec] ?? 0);
		}

		place = await openOutput(M, container, (bitrate * total) / 8, ctx);
		const output = new M.Output({ format: place.format, target: place.target });
		if (videoSource) output.addVideoTrack(videoSource);
		if (audioSource) output.addAudioTrack(audioSource);
		let offset = 0;
		let videoEnd = 0;
		let written = 0;
		const g = canvas ? ctx2d(canvas) : null;
		if (g && canvas) {
			g.fillStyle = '#000';
			g.fillRect(0, 0, canvas.width, canvas.height);
		}

		/** Pictures for one clip; the last one (or black) is held while its sound plays on. */
		const addVideo = async (c: Clip) => {
			if (!videoSource || !g || !canvas) return;
			const until = offset + c.length;
			if (c.video) {
				for await (const sample of new M.VideoSampleSink(c.video).samples(c.base)) {
					throwIfAborted(ctx.signal);
					const t = offset + Math.max(0, sample.timestamp - c.base);
					const d = sample.duration > 0 ? sample.duration : 1 / 30;
					try {
						if (t > videoEnd + 0.001) await videoSource.add(videoEnd, t - videoEnd);
						g.fillStyle = str(params.background, '#000000');
						g.fillRect(0, 0, canvas.width, canvas.height);
						sample.drawWithFit(g, { fit });
					} finally {
						sample.close();
					}
					await videoSource.add(Math.max(t, videoEnd), d);
					videoEnd = Math.max(t, videoEnd) + d;
					ctx.progress(0.02 + (0.95 * t) / total, phrase('Joining {name}', { name: c.file.name }));
				}
			} else {
				g.fillStyle = '#000';
				g.fillRect(0, 0, canvas.width, canvas.height);
			}
			for (let t = videoEnd; t < until - 0.001; t = videoEnd) {
				const d = Math.min(1, until - t);
				await videoSource.add(t, d);
				videoEnd = t + d;
			}
		};

		const add = async (planes: Float32Array[]) => {
			if (!audioSource || !planes[0]?.length) return;
			const sample = planarSample(M, planes, RATE, written / RATE);
			try {
				await audioSource.add(sample);
			} finally {
				sample.close();
			}
			written += planes[0].length;
		};

		const silenceTo = async (frames: number) => {
			while (audioSource && written < frames) {
				const n = Math.min(RATE, frames - written);
				await add([new Float32Array(n), new Float32Array(n)]);
			}
		};


		/** Sound for one clip at 48 kHz stereo; silence where it has none. */
		const addAudio = async (c: Clip) => {
			if (!audioSource) return;
			if (c.audio) {
				const resampler = new Resampler(c.audio.sampleRate, RATE);
				const first = Math.max(c.base, await c.audio.getFirstTimestamp());
				await silenceTo(Math.round((offset + first - c.base) * RATE));
				for await (const sample of new M.AudioSampleSink(c.audio).samples(c.base)) {
					throwIfAborted(ctx.signal);
					let planes = toChannels(samplePlanes(sample), CHANNELS);
					// Leave out what comes before the clip's start, such as AAC's encoder priming.
					const skip = Math.round((c.base - sample.timestamp) * sample.sampleRate);
					if (skip > 0) planes = planes.map((p) => p.subarray(Math.min(skip, p.length)));
					sample.close();
					await add(resampler.push(planes));
					if (!withVideo) ctx.progress(0.02 + (0.95 * (written / RATE)) / total, phrase('Joining {name}', { name: c.file.name }));
				}
				await add(resampler.flush());
			}
			await silenceTo(Math.round((offset + c.length) * RATE));
		};

		const abort = () => void output.cancel();
		ctx.signal.addEventListener('abort', abort);
		try {
			await output.start();
			for (const c of clips) {
				await Promise.all([addVideo(c), addAudio(c)]);
				offset += c.length;
			}
			await output.finalize();
		} catch (e) {
			throwIfAborted(ctx.signal);
			if (e instanceof ToolError) throw e;
			throw new ToolError(
				phrase('Joining failed: {value}', { value: phrase(messageDetail(e)) }),
				'A file may be damaged, or use a feature this browser can’t process.'
			);
		} finally {
			ctx.signal.removeEventListener('abort', abort);
		}
		const joined = await place.finish();
		ctx.log(
			phrase('{count} files joined: {offset} s of {value}', {
				count: clips.length,
				offset: Math.round(offset * 10) / 10,
				value: withVideo ? phrase('video') : phrase('audio')
			})
		);
		return [makeFile(renameFile(files[0]!.name, { ext: info.ext, suffix: 'joined' }), info.mime, joined)];
	} catch (error) {
		await place?.discard();
		throw error;
	} finally {
		for (const c of clips) c.input.dispose();
	}
};
