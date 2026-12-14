/** Video & audio engine on Mediabunny (WebCodecs): pure helpers plus one shared conversion path. */
import { ToolError, type RunContext, type TFile } from '@tiffin/core';
import type {
	AudioCodec,
	ConversionAudioOptions,
	ConversionVideoOptions,
	DiscardedTrack,
	Input,
	OutputFormat,
	QualityLevel,
	VideoCodec
} from 'mediabunny';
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

/** "1:23", "01:02:03.5", "83.2" or "90s" → seconds; empty → null. Throws on nonsense. */
export function parseTime(text: string): number | null {
	const s = text.trim().toLowerCase().replace(/s$/, '');
	if (!s) return null;
	if (!/^\d+(:\d{1,2}){0,2}(\.\d+)?$/.test(s)) throw new ToolError(`“${text}” isn't a time.`, 'Use seconds (90) or minutes:seconds (1:30).');
	return s.split(':').reduce((acc, part) => acc * 60 + Number(part), 0);
}

/** Seconds → "m:ss" or "h:mm:ss" (tenths when not whole). */
export function formatTime(seconds: number): string {
	const t = Math.max(0, Math.round(seconds * 10) / 10);
	const h = Math.floor(t / 3600);
	const m = Math.floor((t % 3600) / 60);
	const sec = t % 60;
	const ss = (sec < 10 ? '0' : '') + (Number.isInteger(sec) ? sec.toFixed(0) : sec.toFixed(1));
	return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}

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

/** Average bitrate of the video in an encoded file, or null when it can't be measured. */
export async function videoBitrate(bytes: Uint8Array<ArrayBuffer>): Promise<number | null> {
	const M = await import('mediabunny');
	const input = new M.Input({ source: new M.BufferSource(bytes), formats: M.ALL_FORMATS });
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

/** Explain why a conversion can't run, in words people can act on. */
export interface DiscardInfo {
	reason: DiscardedTrack['reason'];
	type: string;
	codec: string | null;
}

export function explainDiscard(tracks: DiscardInfo[], target: Container): string {
	const t = tracks[0];
	if (!t) return 'This file has nothing that can be converted.';
	const kind = t.type === 'video' ? 'video' : 'audio';
	switch (t.reason) {
		case 'undecodable_source_codec':
			return `This browser can't read the ${kind} in this file${t.codec ? ` (${t.codec.toUpperCase()})` : ''}.`;
		case 'unknown_source_codec':
			return `The ${kind} in this file uses a format this app doesn't know.`;
		case 'no_encodable_target_codec':
			return `This browser can't make ${CONTAINERS[target].label} ${kind}.`;
		default:
			return `The ${kind} couldn't be converted.`;
	}
}

export interface TranscodeOptions {
	container: Container;
	video?: {
		discard?: boolean;
		/** Short side in pixels (never upscaled). */
		shortSide?: number;
		bitrate?: number;
		quality?: QualityLevel;
		/** Constant bitrate, for predictable sizes. */
		constant?: boolean;
		rotate?: 0 | 90 | 180 | 270;
		/** Frame-rate cap (frames per second); only applied when re-encoding. */
		fps?: number;
		forceTranscode?: boolean;
	};
	audio?: {
		discard?: boolean;
		bitrate?: number;
		quality?: QualityLevel;
		channels?: number;
		forceTranscode?: boolean;
	};
	trim?: { start?: number; end?: number };
	/** Snap cuts to key frames so nothing is re-encoded (fast, lossless, slightly imprecise). */
	fastTrim?: boolean;
	/** Drop title, location, device and other descriptive tags. */
	stripTags?: boolean;
	/** Progress span this conversion reports within. */
	progress?: [number, number];
}

export interface Transcoded {
	bytes: Uint8Array<ArrayBuffer>;
	/** Seconds of media in the output. */
	duration: number;
	copied: boolean;
	videoCodec: string | null;
	audioCodec: string | null;
}

type Mediabunny = typeof import('mediabunny');

let lameReady = false;

async function mediabunny(container: Container): Promise<Mediabunny> {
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

function outputFormat(M: Mediabunny, c: Container): OutputFormat {
	switch (c) {
		case 'mp4':
		case 'm4a':
			return new M.Mp4OutputFormat({ fastStart: 'in-memory' });
		case 'mov':
			return new M.MovOutputFormat({ fastStart: 'in-memory' });
		case 'webm':
			return new M.WebMOutputFormat();
		case 'mkv':
			return new M.MkvOutputFormat();
		case 'mp3':
			return new M.Mp3OutputFormat();
		case 'wav':
			return new M.WavOutputFormat();
		case 'ogg':
			return new M.OggOutputFormat();
		case 'flac':
			return new M.FlacOutputFormat();
	}
}

/** Open a file for reading, with a clear error when it isn't media this app can read. */
export async function openMedia(file: TFile): Promise<{ M: Mediabunny; input: Input }> {
	const M = await import('mediabunny');
	const input = new M.Input({ source: new M.BlobSource(file.blob), formats: M.ALL_FORMATS });
	try {
		await input.getFormat();
	} catch {
		input.dispose();
		throw new ToolError(`Couldn't read “${file.name}” as video or audio.`, 'The format may not be supported, or the file is damaged.');
	}
	return { M, input };
}

/** Convert, trim, resize or re-compress one file. Copies tracks untouched whenever it can. */
export async function transcode(file: TFile, o: TranscodeOptions, ctx: RunContext): Promise<Transcoded> {
	const M = await mediabunny(o.container);
	const { input } = await openMedia(file);
	try {
		const format = outputFormat(M, o.container);
		const output = new M.Output({ format, target: new M.BufferTarget() });
		const videoTrack = await input.getPrimaryVideoTrack();
		const audioTrack = await input.getPrimaryAudioTrack();
		const wantsVideo = CONTAINERS[o.container].video && !o.video?.discard && !!videoTrack;
		const wantsAudio = !o.audio?.discard && !!audioTrack;
		if (!wantsVideo && !wantsAudio) {
			throw new ToolError(
				CONTAINERS[o.container].video ? `“${file.name}” has no video or sound to convert.` : `“${file.name}” has no sound to extract.`
			);
		}

		let video: ConversionVideoOptions = { discard: true };
		if (wantsVideo && videoTrack) {
			const v = o.video ?? {};
			video = { allowTransformationMetadata: true };
			const supported = format.getSupportedVideoCodecs();
			const resize = v.shortSide ? scaleToShortSide(videoTrack.displayWidth, videoTrack.displayHeight, v.shortSide) : null;
			if (resize && (resize.width !== videoTrack.displayWidth || resize.height !== videoTrack.displayHeight)) {
				video.width = resize.width;
				video.height = resize.height;
				video.fit = 'fill';
			}
			if (v.rotate) video.rotate = v.rotate;
			if (v.fps) video.frameRate = v.fps;
			const transcodeNeeded = v.forceTranscode || !!v.fps || !!video.width || !videoTrack.codec || !supported.includes(videoTrack.codec);
			if (transcodeNeeded) {
				const prefs = (VIDEO_PREFS[o.container] ?? supported).filter((c) => supported.includes(c));
				const codec = await M.getFirstEncodableVideoCodec(prefs, {
					width: video.width ?? videoTrack.displayWidth,
					height: video.height ?? videoTrack.displayHeight,
					...(v.bitrate ? { bitrate: v.bitrate } : {})
				});
				if (!codec) {
					throw new ToolError(
						`This browser can't make ${CONTAINERS[o.container].label} video.`,
						o.container === 'webm' ? 'Try MP4, or another browser.' : 'Try WebM, or Chrome, Edge or Safari.'
					);
				}
				video.codec = codec;
				video.forceTranscode = true;
				if (v.bitrate) video.quality = new M.Quality({ bitrate: v.bitrate, bitrateMode: v.constant ? 'constant' : 'variable' });
				else video.quality = new M.Quality(v.quality ?? 'high');
			}
		}

		let audio: ConversionAudioOptions = { discard: true };
		if (wantsAudio && audioTrack) {
			const a = o.audio ?? {};
			audio = {};
			const supported = format.getSupportedAudioCodecs();
			const channels = a.channels ? Math.min(a.channels, audioTrack.numberOfChannels) : Math.min(2, audioTrack.numberOfChannels);
			const transcodeNeeded =
				a.forceTranscode || !!a.bitrate || channels !== audioTrack.numberOfChannels || !audioTrack.codec || !supported.includes(audioTrack.codec);
			if (transcodeNeeded) {
				const prefs = AUDIO_PREFS[o.container].filter((c) => supported.includes(c));
				// AAC and Opus encoders want 44.1 or 48 kHz.
				const sampleRate = [44100, 48000].includes(audioTrack.sampleRate) || !prefs.some((c) => c === 'aac' || c === 'opus') ? audioTrack.sampleRate : 48000;
				const codec = await M.getFirstEncodableAudioCodec(prefs, { numberOfChannels: channels, sampleRate, ...(a.bitrate ? { bitrate: a.bitrate } : {}) });
				if (!codec) {
					throw new ToolError(`This browser can't make ${CONTAINERS[o.container].label} audio.`, 'Try another format, or Chrome, Edge or Safari.');
				}
				audio = {
					codec,
					numberOfChannels: channels,
					sampleRate,
					forceTranscode: true,
					...(codec.startsWith('pcm') || codec === 'flac'
						? {}
						: { quality: a.bitrate ? new M.Quality({ bitrate: a.bitrate }) : new M.Quality(a.quality ?? 'high') })
				};
			}
		}

		const trim = o.trim && (o.trim.start !== undefined || o.trim.end !== undefined) ? { ...o.trim } : undefined;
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
			...(o.stripTags ? { tags: {} } : {}),
			showWarnings: false
		});
		const lost = conversion.discardedTracks.filter((d) => d.reason !== 'discarded_by_user' && d.reason !== 'max_track_count_reached' && d.reason !== 'max_track_count_of_type_reached');
		const lostMain = lost.filter((d) => (d.track.type === 'video' && wantsVideo) || (d.track.type === 'audio' && wantsAudio && d.track === audioTrack));
		if (!conversion.isValid || lostMain.length) {
			const detail: DiscardInfo[] = lostMain.map((d) => ({ reason: d.reason, type: d.track.type, codec: d.track.codec }));
			throw new ToolError(explainDiscard(detail, o.container), 'Try another output format, or a recent Chrome, Edge or Safari.');
		}

		const [from, to] = o.progress ?? [0.05, 0.98];
		conversion.onProgress = (p) => ctx.progress(from + (to - from) * p, 'Converting');
		const abort = () => void conversion.cancel();
		ctx.signal.addEventListener('abort', abort);
		try {
			await conversion.execute();
		} catch (e) {
			throwIfAborted(ctx.signal);
			throw new ToolError(`Converting “${file.name}” failed: ${(e as Error).message}`, 'The file may be damaged, or use a feature this browser can’t process.');
		} finally {
			ctx.signal.removeEventListener('abort', abort);
		}
		const buffer = (output.target as InstanceType<Mediabunny['BufferTarget']>).buffer;
		if (!buffer) throw new ToolError('The converter produced no output.');
		const copied = conversion.utilizedTracks.length > 0 && !video.forceTranscode && !audio.forceTranscode;
		const start = trim?.start ?? 0;
		const end = trim?.end ?? (await input.computeDuration());
		return {
			bytes: new Uint8Array(buffer),
			duration: Math.max(0, end - start),
			copied,
			videoCodec: wantsVideo ? (video.codec ?? videoTrack?.codec ?? null) : null,
			audioCodec: wantsAudio ? (audio.codec ?? audioTrack?.codec ?? null) : null
		};
	} finally {
		input.dispose();
	}
}
