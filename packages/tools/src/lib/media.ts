/** Video & audio engine on Mediabunny (WebCodecs): pure helpers plus one shared conversion path. */
import { phrase, renderMessage, ToolError, uiLabel, type RunContext, type TFile, type UiMessage } from '@tiffin/core';
import type {
	AudioCodec,
	AudioSample,
	InputAudioTrack,
	ConversionAudioOptions,
	ConversionVideoOptions,
	DiscardedTrack,
	Input,
	InputFormat,
	OutputFormat,
	Quality,
	QualityLevel,
	Rotation,
	VideoCodec,
	VideoSample
} from 'mediabunny';
import { formatTime, parseTime, whereIn } from './media-time';
import { fileFor, fromMemory, type Place } from './result-file';
import { selectChannels, type ChannelMode } from './sound';
import { throwIfAborted } from './util';

export type Container = 'mp4' | 'webm' | 'mov' | 'mkv' | 'mp3' | 'm4a' | 'wav' | 'ogg' | 'flac';

export const CONTAINERS: Record<Container, { ext: string; mime: string; video: boolean; label: string }> = {
	mp4: { ext: 'mp4', mime: 'video/mp4', video: true, label: 'MP4' },
	webm: { ext: 'webm', mime: 'video/webm', video: true, label: 'WebM' },
	mov: { ext: 'mov', mime: 'video/quicktime', video: true, label: 'MOV' },
	mkv: { ext: 'mkv', mime: 'video/x-matroska', video: true, label: 'MKV' },
	mp3: { ext: 'mp3', mime: 'audio/mpeg', video: false, label: 'MP3' },
	m4a: { ext: 'm4a', mime: 'audio/mp4', video: false, label: 'M4A (AAC)' },
	wav: { ext: 'wav', mime: 'audio/wav', video: false, label: 'WAV' },
	ogg: { ext: 'ogg', mime: 'audio/ogg', video: false, label: 'OGG (Opus)' },
	flac: { ext: 'flac', mime: 'audio/flac', video: false, label: 'FLAC' }
};

/** Codecs to try for each container, best first (the first one the browser can encode wins). */
export const VIDEO_PREFS: Partial<Record<Container, VideoCodec[]>> = {
	mp4: ['avc', 'vp9', 'av1', 'hevc'],
	mov: ['avc', 'hevc', 'vp9', 'av1'],
	mkv: ['avc', 'vp9', 'av1', 'vp8'],
	webm: ['vp9', 'vp8', 'av1']
};
export const AUDIO_PREFS: Record<Container, AudioCodec[]> = {
	mp4: ['aac', 'opus'],
	mov: ['aac', 'opus'],
	mkv: ['aac', 'opus', 'flac'],
	webm: ['opus', 'vorbis'],
	mp3: ['mp3'],
	m4a: ['aac'],
	wav: ['pcm-s16'],
	ogg: ['opus', 'vorbis'],
	flac: ['flac']
};

export function isContainer(v: unknown): v is Container {
	return typeof v === 'string' && v in CONTAINERS;
}

export { formatTime, parseTime };

/** Bits per second the whole file may use to land under `targetBytes`, leaving 4% for the container. */
export function budgetBitrate(targetBytes: number, seconds: number): number {
	return Math.floor((targetBytes * 8 * 0.96) / Math.max(0.1, seconds));
}

/** Audio gets a sensible slice of a tight budget; the rest goes to video. */
export function splitBudget(totalBps: number, hasAudio: boolean): { video: number; audio: number } {
	const audio = !hasAudio ? 0 : totalBps > 1_500_000 ? 128_000 : totalBps > 600_000 ? 96_000 : 64_000;
	return { video: Math.max(0, totalBps - audio), audio };
}

const SHORT_SIDES = [1080, 720, 540, 480, 360, 240];

/**
 * The largest standard resolution (by its short side) that a video bitrate can carry well, never above the
 * source. About 0.07 bits per pixel per frame keeps H.264 clean at 30 fps.
 */
export function autoShortSide(videoBps: number, sourceShort: number, fps = 30): number {
	for (const side of SHORT_SIDES) {
		if (side > sourceShort) continue;
		const pixels = side * side * (16 / 9);
		if (videoBps >= pixels * fps * 0.07) return side;
	}
	return Math.min(sourceShort, SHORT_SIDES.at(-1)!);
}

export interface SizeAttempt {
	/** Video bitrate to ask the encoder for, bits/s. */
	video: number;
	/** Audio bitrate, bits/s. */
	audio: number;
	/** Short side of the frame, px. */
	short: number;
	/** Frames per second. */
	fps: number;
}

const MIN_SHORT = 144;
const MIN_FPS = 12;

/** True when the encoder made noticeably more video than it was asked for. */
export function overshot(asked: number, actual: number | null): boolean {
	return actual !== null && actual > asked * 1.3;
}

/**
 * The next try at fitting `target` bytes after an attempt came out at `size`. When the encoder kept to the
 * bitrate, ask for proportionally less. When it didn't — some hardware (Android) and GStreamer (Linux) encoders
 * overshoot low bitrates or ignore them — fewer pixels and frames are the levers left. Null: nothing left to shrink.
 */
export function nextSizeAttempt(prev: SizeAttempt, size: number, target: number, actualVideoBps: number | null): SizeAttempt | null {
	const k = (target / size) * 0.93;
	const video = Math.floor(prev.video * k);
	const audio = Math.max(32_000, Math.floor(prev.audio * Math.min(1, k + 0.15)));
	if (!overshot(prev.video, actualVideoBps)) return { ...prev, video, audio };
	const short = Math.max(MIN_SHORT, Math.min(prev.short, Math.floor((prev.short * Math.sqrt(k)) / 2) * 2));
	// Whatever the smaller frame doesn't save comes out of the frame rate.
	const left = k * (prev.short / short) ** 2;
	const fps = left < 1 ? Math.max(MIN_FPS, Math.floor(prev.fps * left)) : prev.fps;
	if (short === prev.short && fps === prev.fps) return null;
	return { video, audio, short, fps };
}

/** What each video codec needs for the same picture, next to H.264. */
const NEEDS: Partial<Record<VideoCodec, number>> = { avc: 1, hevc: 0.6, vp9: 0.6, av1: 0.4, vp8: 1.2 };
const LEVELS: Record<QualityLevel, number> = { 'very-low': 0, low: 0.25, medium: 0.5, high: 0.75, 'very-high': 1 };

interface Picture {
	codec: VideoCodec;
	width: number;
	height: number;
}

/** Bits per second that Mediabunny asks an encoder for at a quality level, where it can't ask for constant quality instead. */
export function levelBitrate({ codec, width, height }: Picture, level: QualityLevel): number {
	const pixels = (width * height) / (1920 * 1080);
	return 3_000_000 * pixels ** 0.95 * (NEEDS[codec] ?? 1) * 0.3 * Math.exp(2.5538 * LEVELS[level]);
}

/** Its bitrate is 0 when that isn't known. */
type Source = Omit<Picture, 'codec'> & { codec: VideoCodec | null; bitrate: number };

/**
 * Bits per second for a picture that should look like its source: half as much again, as it's encoded a second time.
 * "High" is the most, whatever the source has. "Low" is the least, because at very low rates browsers' encoders can't
 * match the ones that made such files.
 */
export function likeSource(source: Source, to: Picture): number {
	if (!source.bitrate) return Math.round(levelBitrate(to, 'high'));
	const smaller = Math.min(1, (to.width * to.height) / (source.width * source.height)) ** 0.75;
	const wanted = 1.5 * source.bitrate * ((NEEDS[to.codec] ?? 1) / ((source.codec && NEEDS[source.codec]) ?? 1)) * smaller;
	return Math.round(Math.min(levelBitrate(to, 'high'), Math.max(levelBitrate(to, 'low'), wanted)));
}

/** The setting for a picture like its source, or like the most demanding of several, and about what rate comes of it. */
export function sameLook(M: Mediabunny, sources: Source[], to: Picture): { quality: Quality; bitrate: number } {
	const high = Math.round(levelBitrate(to, 'high'));
	const bitrate = Math.max(...sources.map((source) => likeSource(source, to)));
	return { quality: new M.Quality(bitrate < high ? { bitrate, bitrateMode: 'variable' } : 'high'), bitrate };
}

const finite = (n: number | undefined) => (n !== undefined && Number.isFinite(n) ? n : 0);

/** About how many bits per second a file's sound and picture take. The picture gets what's left, so its index needn't be read. */
export async function trackRates(blob: Blob, sound: InputAudioTrack | null, seconds: number): Promise<{ sound: number; picture: number }> {
	const rate = finite((await sound?.computePacketStats(500).catch(() => undefined))?.averageBitrate);
	return { sound: rate, picture: Math.max(0, finite((blob.size * 8) / seconds) - rate) };
}

/** Average bitrate of the video in an encoded file, or null when it can't be measured. */
export async function videoBitrate(file: Blob): Promise<number | null> {
	const M = await import('mediabunny');
	const input = new M.Input({ source: new M.BlobSource(file), formats: M.ALL_FORMATS });
	try {
		const track = await input.getPrimaryVideoTrack();
		return (await track?.computePacketStats())?.averageBitrate ?? null;
	} catch {
		return null;
	} finally {
		input.dispose();
	}
}

/** Output size with the short side at `short` (never upscaled), both sides even as encoders require. */
export function scaleToShortSide(width: number, height: number, short: number): { width: number; height: number } {
	const k = Math.min(1, short / Math.min(width, height));
	const even = (v: number) => Math.max(2, Math.round((v * k) / 2) * 2);
	return { width: even(width), height: even(height) };
}

/** Mediabunny mirrors horizontally after rotation. A vertical mirror adds a half turn first. */
export function videoOrientation(turn: unknown, mirror: unknown): { rotate: 0 | 90 | 180 | 270; flip: boolean } {
	const angle = (Number(turn ?? 0) + (mirror === 'vertical' ? 180 : 0)) % 360;
	if (angle !== 0 && angle !== 90 && angle !== 180 && angle !== 270) throw new ToolError('Use a rotation in quarter turns.');
	return { rotate: angle, flip: mirror === 'horizontal' || mirror === 'vertical' };
}

/** Explain why a conversion can't run, in words people can act on. */
export interface DiscardInfo {
	reason: DiscardedTrack['reason'];
	type: string;
	codec: string | null;
}

export function explainDiscard(tracks: DiscardInfo[], target: Container): string {
	return renderMessage(discardReason(tracks, target));
}

export function discardReason(tracks: DiscardInfo[], target: Container) {
	const t = tracks[0];
	if (!t) return uiLabel('This file has nothing that can be converted.');
	const kind = phrase(t.type === 'video' ? 'video' : 'audio');
	switch (t.reason) {
		case 'undecodable_source_codec':
			return phrase("This browser can't read the {kind} in this file{codec}.", {
				kind,
				codec: t.codec ? ` (${t.codec.toUpperCase()})` : ''
			});
		case 'unknown_source_codec':
			return phrase("The {kind} in this file uses a format this app doesn't know.", { kind });
		case 'no_encodable_target_codec':
			return phrase("This browser can't make {format} {kind}.", { format: CONTAINERS[target].label, kind });
		default:
			return phrase("The {kind} couldn't be converted.", { kind });
	}
}

export interface TranscodeOptions {
	container: Container;
	video?: {
		discard?: boolean;
		/** Short side in pixels (never upscaled). */
		shortSide?: number;
		bitrate?: number;
		/** Without a bitrate or a quality, the picture gets what it takes to look like its source. */
		quality?: QualityLevel;
		/** Constant bitrate, for predictable sizes. */
		constant?: boolean;
		rotate?: 0 | 90 | 180 | 270;
		flip?: boolean;
		/** Frame-rate cap (frames per second); only applied when re-encoding. */
		fps?: number;
		forceTranscode?: boolean;
		/** Draw over or replace each frame; return a canvas (snapshotted immediately) or a sample. The video turns it clockwise to show it. */
		process?: (sample: VideoSample, turn: Rotation) => CanvasImageSource | VideoSample | null | Promise<CanvasImageSource | VideoSample | null>;
	};
	audio?: {
		discard?: boolean;
		bitrate?: number;
		quality?: QualityLevel;
		channels?: number;
		/** When process selects a channel, keep both inputs until the callback has run. */
		processedChannels?: number;
		/** Output sample rate (resampled when it differs). */
		sampleRate?: number;
		forceTranscode?: boolean;
		/** Change the decoded audio (fades, gain, noise removal); return the new sample. */
		process?: (sample: AudioSample) => AudioSample | null | Promise<AudioSample | null>;
	};
	trim?: { start?: number; end?: number };
	/** Snap cuts to key frames so nothing is re-encoded (fast, lossless, slightly imprecise). */
	fastTrim?: boolean;
	/** Whether title, location, device and other descriptive tags go or stay. Without it, only a title, artist and the like stay. */
	stripTags?: boolean;
	/** Progress span this conversion reports within, and what it calls itself (a phrase). */
	progress?: [number, number];
	what?: UiMessage;
	/** Where this goes, when it's one of several files that the job makes (placeFor). */
	place?: Place;
}

export interface Transcoded {
	blob: TFile['blob'];
	/** Seconds of media in the output. */
	duration: number;
	copied: boolean;
	videoCodec: string | null;
	audioCodec: string | null;
}

export type Mediabunny = typeof import('mediabunny');

let lameReady = false;

/** Mediabunny, with the MP3 encoder registered when `container` needs it. */
export async function mediabunny(container: Container): Promise<Mediabunny> {
	const M = await import('mediabunny');
	if (container === 'mp3' && !lameReady) {
		// Always LAME (WebAssembly), even where the browser has its own MP3 encoder: WebKitGTK's drops the
		// last frames when flushed, and one encoder everywhere means the same file in every browser.
		const { registerMp3Encoder } = await import('@mediabunny/mp3-encoder');
		registerMp3Encoder();
		lameReady = true;
	}
	return M;
}

export function outputFormat(M: Mediabunny, c: Container, { fastStart = true, bytes = 0 } = {}): OutputFormat {
	switch (c) {
		case 'mp4':
		case 'm4a':
			return new M.Mp4OutputFormat({ fastStart: fastStart && 'in-memory' });
		case 'mov':
			return new M.MovOutputFormat({ fastStart: fastStart && 'in-memory' });
		case 'webm':
			return new M.WebMOutputFormat();
		case 'mkv':
			return new M.MkvOutputFormat();
		case 'mp3':
			return new M.Mp3OutputFormat();
		case 'wav':
			// A plain WAV ends at 4 GB. Fewer programs open the larger kind.
			return new M.WavOutputFormat({ large: bytes > 4.2e9 });
		case 'ogg':
			return new M.OggOutputFormat();
		case 'flac':
			return new M.FlacOutputFormat();
	}
}

/** Where a tool writes video or sound of about `bytes`: to memory, or to a file when it's large. */
export async function openOutput(M: Mediabunny, c: Container, bytes: number, ctx: RunContext, place?: Place) {
	const { ext, mime } = CONTAINERS[c];
	const file = await fileFor(bytes, ext, ctx, place);
	const target = file
		? new M.StreamTarget(new WritableStream({ write: ({ data, position }) => file.write(data, position) }), { chunked: true, chunkSize: 2 ** 23 })
		: new M.BufferTarget();
	return {
		target,
		// An index at the start of an MP4 keeps everything else waiting in memory until the end.
		format: outputFormat(M, c, { fastStart: !file, bytes }),
		/** The result, once the output is finalized. */
		async finish(): Promise<TFile['blob']> {
			if (file) return file.finish(mime);
			const { buffer } = target as InstanceType<Mediabunny['BufferTarget']>;
			if (!buffer) throw new ToolError('The converter produced no output.');
			return fromMemory(new Uint8Array(buffer), mime, ctx);
		},
		/** Leaves nothing behind when it didn't work out. */
		discard: async () => file?.discard()
	};
}

/** Open a file for reading, with a clear error when it isn't media this app can read. */
export async function openMedia(file: TFile, formats?: (M: Mediabunny) => InputFormat[]): Promise<{ M: Mediabunny; input: Input }> {
	const M = await import('mediabunny');
	const input = new M.Input({ source: new M.BlobSource(file.blob), formats: formats ? formats(M) : M.ALL_FORMATS });
	try {
		// A file that was cut off can lack the list of its tracks.
		await input.getTracks();
	} catch (cause) {
		input.dispose();
		// It was moved, or the page goes. Those who know about that have their own words.
		if (/^Not(Readable|Found)Error$/.test((cause as Error).name)) throw cause;
		throw new ToolError(
			phrase("Couldn't read “{name}” as video or audio.", { name: file.name }),
			'The format may not be supported, or the file is damaged.',
			{ cause }
		);
	}
	return { M, input };
}

/** The most that sound takes at "high", in bits per second. */
export const SOUND_RATES: Partial<Record<AudioCodec, number>> = { aac: 192_000, opus: 131_000, vorbis: 131_000, mp3: 320_000 };

/** What a conversion does with each track, and about how many bytes come of it. */
async function plan(M: Mediabunny, input: Input, file: TFile, o: TranscodeOptions) {
	const format = outputFormat(M, o.container);
	const videoTrack = await input.getPrimaryVideoTrack();
	const audioTrack = await input.getPrimaryAudioTrack();
	const wantsVideo = CONTAINERS[o.container].video && !o.video?.discard && !!videoTrack;
	const wantsAudio = !o.audio?.discard && !!audioTrack;
	if (!wantsVideo && !wantsAudio) {
		throw new ToolError(
			phrase(
				CONTAINERS[o.container].video ? '“{name}” has no video or sound to convert.' : '“{name}” has no sound to extract.',
				{ name: file.name }
			)
		);
	}
	const total = await input.computeDuration();
	const source = await trackRates(file.blob, audioTrack, total);
	let bitrate = 0;
	let turn: Rotation = 0;

	let video: ConversionVideoOptions = { discard: true };
	if (wantsVideo && videoTrack) {
		const v = o.video ?? {};
		// Bake mirrors into the picture: not every player honours a reflection matrix.
		video = { allowTransformationMetadata: !v.process && !v.flip };
		// Mediabunny redraws a turned video upright for `process`. Turned back here, it has no reason to, and the new video gets the same mark.
		if (v.process && !v.rotate && format.supportsVideoTransformationMetadata && !(await videoTrack.getFlip())) turn = await videoTrack.getRotation();
		if (turn) video.rotate = (360 - turn) as Rotation;
		const supported = format.getSupportedVideoCodecs();
		const swap = (v.rotate || turn) % 180 !== 0;
		const width = swap ? videoTrack.displayHeight : videoTrack.displayWidth;
		const height = swap ? videoTrack.displayWidth : videoTrack.displayHeight;
		const resize = v.shortSide ? scaleToShortSide(width, height, v.shortSide) : null;
		if (resize && (resize.width !== width || resize.height !== height)) {
			video.width = resize.width;
			video.height = resize.height;
			video.fit = 'fill';
		}
		if (v.rotate) video.rotate = v.rotate;
		if (v.flip) video.flip = true;
		if (v.fps) video.frameRate = v.fps;
		if (v.process) video.process = ((sample) => v.process!(sample, turn)) as ConversionVideoOptions['process'];
		const transcodeNeeded =
			v.forceTranscode || v.flip || !!v.fps || !!v.process || !!video.width || !videoTrack.codec || !supported.includes(videoTrack.codec);
		if (transcodeNeeded) {
			const prefs = (VIDEO_PREFS[o.container] ?? supported).filter((c) => supported.includes(c));
			const size = { width: video.width ?? width, height: video.height ?? height };
			const codec = await M.getFirstEncodableVideoCodec(prefs, { ...size, ...(v.bitrate ? { bitrate: v.bitrate } : {}) });
			if (!codec) {
				throw new ToolError(
					phrase("This browser can't make {value} video.", { value: CONTAINERS[o.container].label }),
					o.container === 'webm' ? 'Try MP4, or another browser.' : 'Try WebM, or Chrome, Edge or Safari.'
				);
			}
			video.codec = codec;
			video.forceTranscode = true;
			const to = { codec, ...size };
			const chosen = v.bitrate
				? { quality: new M.Quality({ bitrate: v.bitrate, bitrateMode: v.constant ? 'constant' : 'variable' }), bitrate: v.bitrate }
				: v.quality
					? { quality: new M.Quality(v.quality), bitrate: levelBitrate(to, v.quality) }
					: sameLook(M, [{ codec: videoTrack.codec, width, height, bitrate: source.picture }], to);
			video.quality = chosen.quality;
			bitrate += chosen.bitrate;
		} else bitrate += source.picture;
	}

	let audio: ConversionAudioOptions = { discard: true };
	if (wantsAudio && audioTrack) {
		const a = o.audio ?? {};
		audio = {};
		const supported = format.getSupportedAudioCodecs();
		// Sound-only formats are named for their codec (M4A is AAC, OGG is Opus): copy only that, never e.g. PCM into an .m4a.
		const copyable = CONTAINERS[o.container].video ? supported : AUDIO_PREFS[o.container].filter((c) => supported.includes(c));
		const channels = a.channels ? Math.min(a.channels, audioTrack.numberOfChannels) : Math.min(2, audioTrack.numberOfChannels);
		const transcodeNeeded =
			a.forceTranscode ||
			!!a.bitrate ||
			!!a.process ||
			(!!a.sampleRate && a.sampleRate !== audioTrack.sampleRate) ||
			channels !== audioTrack.numberOfChannels ||
			!audioTrack.codec ||
			!copyable.includes(audioTrack.codec);
		if (transcodeNeeded) {
			const prefs = AUDIO_PREFS[o.container].filter((c) => supported.includes(c));
			// AAC and Opus encoders want 44.1 or 48 kHz.
			const wanted = a.sampleRate ?? audioTrack.sampleRate;
			const sampleRate = [44100, 48000].includes(wanted) || !prefs.some((c) => c === 'aac' || c === 'opus') ? wanted : 48000;
			const codec = await M.getFirstEncodableAudioCodec(prefs, { numberOfChannels: a.processedChannels ?? channels, sampleRate, ...(a.bitrate ? { bitrate: a.bitrate } : {}) });
			if (!codec) {
				throw new ToolError(
					phrase("This browser can't make {value} audio.", { value: CONTAINERS[o.container].label }),
					'Try another format, or Chrome, Edge or Safari.'
				);
			}
			const lossless = codec.startsWith('pcm') || codec === 'flac';
			audio = {
				codec,
				numberOfChannels: channels,
				...(a.processedChannels ? { processedNumberOfChannels: a.processedChannels } : {}),
				sampleRate,
				forceTranscode: true,
				...(a.process ? { process: a.process } : {}),
				...(lossless ? {} : { quality: a.bitrate ? new M.Quality({ bitrate: a.bitrate }) : new M.Quality(a.quality ?? 'high') })
			};
			bitrate += lossless ? sampleRate * (a.processedChannels ?? channels) * 16 : (a.bitrate ?? SOUND_RATES[codec] ?? 0);
		} else bitrate += source.sound;
	}

	const trim = o.trim && (o.trim.start !== undefined || o.trim.end !== undefined) ? { ...o.trim } : undefined;
	const duration = Math.max(0, (trim?.end ?? total) - (trim?.start ?? 0));
	const bytes = finite((bitrate * Math.min(duration, total)) / 8);
	return { videoTrack, audioTrack, wantsVideo, wantsAudio, video, turn, audio, trim, duration, bytes };
}

/** About how large a conversion's result will be, in bytes. */
export async function expectedSize(file: TFile, o: TranscodeOptions): Promise<number> {
	const M = await mediabunny(o.container);
	const { input } = await openMedia(file);
	try {
		return (await plan(M, input, file, o)).bytes;
	} finally {
		input.dispose();
	}
}

/** About how large a new video of this one will be, such as with subtitles. Null when none can be made of it. */
export async function newVideoSize(file: TFile): Promise<{ ext: string; bytes: number } | null> {
	try {
		// Not expectedSize(), which would bring the MP3 encoder into one more worker.
		const { M, input } = await openMedia(file);
		try {
			const container = containerFor(await input.getMimeType(), true);
			const { bytes } = await plan(M, input, file, { container, video: { forceTranscode: true } });
			return { ext: CONTAINERS[container].ext, bytes };
		} finally {
			input.dispose();
		}
	} catch {
		return null;
	}
}

/** Convert, trim, resize or re-compress one file. Copies tracks untouched whenever it can. */
export async function transcode(file: TFile, o: TranscodeOptions, ctx: RunContext): Promise<Transcoded> {
	const M = await mediabunny(o.container);
	const { input } = await openMedia(file);
	let place: Awaited<ReturnType<typeof openOutput>> | undefined;
	try {
		const { videoTrack, audioTrack, wantsVideo, wantsAudio, video, turn, audio, trim, duration, bytes } = await plan(M, input, file, o);
		place = await openOutput(M, o.container, bytes, ctx, o.place);
		const output = new M.Output({ format: place.format, target: place.target });
		if (turn) {
			const add = output.addVideoTrack.bind(output);
			output.addVideoTrack = (source, about) => add(source, { ...about, rotation: turn });
		}
		const conversion = await M.Conversion.init({
			input,
			output,
			tracks: 'primary',
			video,
			audio,
			...(trim ? { trim } : {}),
			// Exact cuts re-encode when a cut falls between key frames. Otherwise copy whatever can be copied, shifting
			// a track that starts before zero (AAC's encoder priming) instead of re-encoding it — re-encoding would
			// need codecs the browser may not have (no AAC encoder on Linux) and lose quality for nothing.
			copy: trim && !o.fastTrim ? { boundaryTolerance: 0 } : { boundaryPolicy: 'expand', shiftTolerance: Infinity },
			// The tags as they are in the file (raw) are the ones that can say where it was recorded, and with what.
			...(o.stripTags === undefined ? { tags: ({ raw: _, ...known }) => known } : o.stripTags ? { tags: {} } : {}),
			showWarnings: false
		});
		const lost = conversion.discardedTracks.filter((d) => d.reason !== 'discarded_by_user' && d.reason !== 'max_track_count_reached' && d.reason !== 'max_track_count_of_type_reached');
		const lostMain = lost.filter((d) => (d.track.type === 'video' && wantsVideo) || (d.track.type === 'audio' && wantsAudio && d.track === audioTrack));
		if (!conversion.isValid || lostMain.length) {
			const detail: DiscardInfo[] = lostMain.map((d) => ({ reason: d.reason, type: d.track.type, codec: d.track.codec }));
			throw new ToolError(discardReason(detail, o.container), 'Try another output format, or a recent Chrome, Edge or Safari.');
		}

		const [from, to] = o.progress ?? [0.05, 0.98];
		conversion.onProgress = (p) => ctx.progress(from + (to - from) * p, whereIn(o.what ?? phrase('Converting'), p * duration, duration));
		const abort = () => void conversion.cancel();
		ctx.signal.addEventListener('abort', abort);
		try {
			await conversion.execute();
		} catch (e) {
			throwIfAborted(ctx.signal);
			if (e instanceof ToolError) throw e;
			throw new ToolError(
				phrase('Converting “{name}” failed.', { name: file.name }),
				'The file may be damaged, or use a feature this browser can’t process.',
				{ cause: e }
			);
		} finally {
			ctx.signal.removeEventListener('abort', abort);
		}
		const copied = conversion.utilizedTracks.length > 0 && !video.forceTranscode && !audio.forceTranscode;
		return {
			blob: await place.finish(),
			duration,
			copied,
			videoCodec: wantsVideo ? (video.codec ?? videoTrack?.codec ?? null) : null,
			audioCodec: wantsAudio ? (audio.codec ?? audioTrack?.codec ?? null) : null
		};
	} catch (error) {
		await place?.discard();
		throw error;
	} finally {
		input.dispose();
	}
}

export const MAX_FRAMES = 300;

/** When to take stills: every `every` seconds, at listed times, or `count` evenly spread (contact sheet). */
export function frameTimes(
	mode: 'interval' | 'times' | 'sheet',
	duration: number,
	o: { every?: number; times?: string; count?: number }
): number[] {
	const end = Math.max(0, duration - 0.001);
	let list: number[];
	if (mode === 'interval') {
		const step = Math.max(0.1, o.every ?? 5);
		list = [];
		for (let t = 0; t <= end && list.length < MAX_FRAMES; t += step) list.push(Math.round(t * 1000) / 1000);
	} else if (mode === 'times') {
		list = (o.times ?? '')
			.split(/[,;\s]+/)
			.filter(Boolean)
			.map((s) => parseTime(s) ?? 0)
			.filter((t) => t <= end)
			.sort((a, b) => a - b)
			.filter((t, i, a) => i === 0 || t - a[i - 1]! > 0.0005);
	} else {
		const n = Math.min(MAX_FRAMES, Math.max(1, Math.round(o.count ?? 12)));
		list = Array.from({ length: n }, (_, i) => Math.round(((i + 0.5) * duration * 1000) / n) / 1000);
	}
	return list.slice(0, MAX_FRAMES);
}


/** Each channel of a sample as its own float array. */
export function samplePlanes(sample: AudioSample): Float32Array<ArrayBuffer>[] {
	return Array.from({ length: sample.numberOfChannels }, (_, c) => {
		const plane = new Float32Array(sample.numberOfFrames);
		sample.copyTo(plane, { planeIndex: c, format: 'f32-planar' });
		return plane;
	});
}

/** A new audio sample from per-channel float arrays. */
export function planarSample(M: Mediabunny, planes: Float32Array[], sampleRate: number, timestamp: number): AudioSample {
	const n = planes[0]?.length ?? 0;
	const data = new Float32Array(n * planes.length);
	planes.forEach((p, c) => data.set(p, c * n));
	return new M.AudioSample({ data, format: 'f32-planar', numberOfChannels: planes.length, sampleRate, timestamp });
}

/** Gain at `t` seconds into a clip of `length` seconds: an overall gain shaped by linear fades. */
export function envelope(t: number, length: number, fadeIn: number, fadeOut: number, gain = 1): number {
	let g = gain;
	if (fadeIn > 0 && t < fadeIn) g *= Math.max(0, t / fadeIn);
	if (fadeOut > 0 && t > length - fadeOut) g *= Math.max(0, (length - t) / fadeOut);
	return g;
}

/** Gain that brings the loudest peak to -1 dBFS, capped at +20 dB so near-silence isn't blown up. */
export function normalizeGain(peak: number): number {
	return peak > 0 ? Math.min(10, 0.891 / peak) : 1;
}

/** Loudest sample (0–1) between two times. */
export async function measurePeak(M: Mediabunny, track: InputAudioTrack, start: number, end: number, signal: AbortSignal, channels: ChannelMode = 'keep'): Promise<number> {
	const sink = new M.AudioSampleSink(track);
	let peak = 0;
	for await (const sample of sink.samples(start, end)) {
		try {
			throwIfAborted(signal);
			for (const plane of selectChannels(samplePlanes(sample), channels)) for (const v of plane) if (Math.abs(v) > peak) peak = Math.abs(v);
		} finally {
			sample.close();
		}
	}
	return peak;
}

/** Keep the input's own format when it can be written; otherwise MP4 (video) or M4A (audio). */
const BY_MIME: Record<string, Container> = {
	'video/mp4': 'mp4',
	'video/quicktime': 'mov',
	'video/webm': 'webm',
	'video/x-matroska': 'mkv',
	'audio/mpeg': 'mp3',
	'audio/wav': 'wav',
	'audio/x-wav': 'wav',
	'audio/ogg': 'ogg',
	'audio/flac': 'flac',
	'audio/mp4': 'm4a',
	'audio/aac': 'm4a',
	'audio/webm': 'webm'
};

/** The input's own format when it can be written, otherwise MP4 (video) or M4A (audio). */
export function containerFor(mime: string, hasVideo: boolean): Container {
	const c = BY_MIME[mime.split(';')[0]!.trim()] ?? (hasVideo ? 'mp4' : 'm4a');
	return !hasVideo && CONTAINERS[c].video && c !== 'webm' ? 'm4a' : c;
}
