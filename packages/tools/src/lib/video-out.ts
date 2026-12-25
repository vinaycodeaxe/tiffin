/** Choosing codecs and feeding encoders in the way each supported browser needs. */
import { ToolError } from '@tiffin/core';
import type { AudioCodec, AudioSampleSource, VideoCodec, VideoSampleSource } from 'mediabunny';
import { AUDIO_PREFS, outputFormat, planarSample, VIDEO_PREFS, type Mediabunny } from './media';
import { AUDIO_RATE, type Size } from './video-edit';

export const MAX_AUDIO_START = AUDIO_RATE * 0.03;

// WebKitGTK advertises AAC but can start a track late after encoder priming. Check a silent
// frame before choosing MP4, rather than discovering the bad clock after encoding the video.
export async function aacStartsOnTime(M: Mediabunny, channels: number) {
	const output = new M.Output({ format: outputFormat(M, 'mp4'), target: new M.NullTarget() });
	let first: number | undefined;
	const audio = new M.AudioSampleSource({
		codec: 'aac', quality: new M.Quality('high'),
		onEncodedPacket: (packet) => { first ??= Math.round(packet.timestamp * AUDIO_RATE); }
	});
	output.addAudioTrack(audio);
	const sample = planarSample(M, Array.from({ length: channels }, () => new Float32Array(1024)), AUDIO_RATE, 0);
	try {
		await output.start();
		await audio.add(sample);
		audio.close();
		await output.finalize();
		return first !== undefined && first <= MAX_AUDIO_START;
	} finally {
		sample.close();
		if (output.state !== 'finalized') await output.cancel();
	}
}

export async function chooseCodecs(M: Mediabunny, type: string, size: Size, channels?: number) {
	const choices: ('mp4' | 'webm')[] = type === 'video/webm' ? ['webm', 'mp4'] : ['mp4', 'webm'];
	for (const container of choices) {
		const format = outputFormat(M, container);
		// Keep constant-quality VP9 where available. WebKitGTK's bitrate-only VP9 can
		// ignore the requested rate and distort even solid covers.
		const prefs: VideoCodec[] = container === 'webm' &&
			!(await M.canEncodeVideo('vp9', { ...size, quality: new M.Quality({ quantizer: 32 }) }))
			? ['vp8', 'vp9', 'av1'] : VIDEO_PREFS[container]!;
		const video = await M.getFirstEncodableVideoCodec(prefs.filter((c) => format.getSupportedVideoCodecs().includes(c)), size);
		if (!video) continue;
		const audio = channels ? await M.getFirstEncodableAudioCodec(AUDIO_PREFS[container].filter((c) => format.getSupportedAudioCodecs().includes(c)), {
			numberOfChannels: channels, sampleRate: AUDIO_RATE
		}) : null;
		if (channels && audio === 'aac' && !(await aacStartsOnTime(M, channels))) continue;
		if (!channels || audio) return { container, format, video, audio };
	}
	throw new ToolError('This browser can’t encode a new video with these settings.', 'Try a smaller resolution or a different browser.');
}

export async function writeFrame(M: Mediabunny, target: VideoSampleSource, pixels: ImageData, start: number, end: number, begins = false) {
	const frame = new M.VideoSample(pixels.data, {
		format: 'RGBA', codedWidth: pixels.width, codedHeight: pixels.height, timestamp: start, duration: end - start
	});
	try {
		await target.add(frame, begins ? { keyFrame: true } : undefined);
	} finally {
		frame.close();
	}
}

// WebKitGTK stamps all packets completed by one input with that input's timestamp.
// Feed one packet at a time, accounting for Opus's 312-sample lookahead in the first 20 ms.
export function audioBlock(codec: AudioCodec, first: boolean) {
	return codec === 'opus' ? AUDIO_RATE / 50 - (first ? 312 : 0) : 1024;
}

