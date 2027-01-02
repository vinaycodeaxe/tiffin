import { phrase, ToolError, uiLabel } from '@tiffin/core';
import type { Input, InputTrack, MetadataTags } from 'mediabunny';
import { openMedia, samplePlanes } from '../lib/media';
import { soundLimits, type Recording } from '../lib/sound';

export interface StreamInfo {
	type: string;
	codec: string | null;
	seconds: number | null;
	channels?: number | null;
	rate?: number | null;
	width?: number | null;
	height?: number | null;
}

export interface MediaReport {
	format: string;
	seconds: number | null;
	streams: StreamInfo[];
	tags: [string, string][] | null;
}

// Optional fields fail independently. The report labels null as unavailable, never as zero.
async function available<T>(read: () => Promise<T>): Promise<T | null> {
	try {
		const value = await read();
		return typeof value === 'number' && (!Number.isFinite(value) || value <= 0) ? null : value;
	} catch {
		return null;
	}
}

async function streamInfo(track: InputTrack): Promise<StreamInfo> {
	const info: StreamInfo = {
		type: track.type,
		codec: await available(() => track.getCodec()),
		seconds: await available(async () => (await track.computeDuration()) - Math.max(0, await track.getFirstTimestamp()))
	};
	if (track.isVideoTrack()) {
		info.width = await available(() => track.getDisplayWidth());
		info.height = await available(() => track.getDisplayHeight());
	} else if (track.isAudioTrack()) {
		info.channels = await available(() => track.getNumberOfChannels());
		info.rate = await available(() => track.getSampleRate());
	}
	return info;
}

function textTags(tags: MetadataTags): [string, string][] {
	const result: [string, string][] = [];
	const seen = new Set<string>();
	function add(key: string, value: unknown, raw = false) {
		if (value instanceof Date && Number.isFinite(value.getTime())) value = value.toISOString();
		if (typeof value !== 'string' && typeof value !== 'number') return;
		const text = String(value).trim();
		if (!text || (raw && seen.has(text))) return;
		seen.add(text);
		result.push([key.slice(0, 80), text.length > 512 ? text.slice(0, 512) + '…' : text]);
	}
	for (const [key, value] of Object.entries(tags)) add(key, value);
	if (tags.raw) {
		for (const key in tags.raw) {
			if (result.length >= 40) break;
			const value = tags.raw[key];
			if (Array.isArray(value)) {
				for (const entry of value) {
					if (result.length >= 40) break;
					add(key, entry, true);
				}
			} else add(key, value, true);
		}
	}
	return result;
}

async function report(input: Input): Promise<MediaReport> {
	const tracks = await input.getTracks();
	if (tracks.length > 32) throw new ToolError('The report supports up to 32 streams per file.');
	const streams = await Promise.all(tracks.map(streamInfo));
	const tags = await available(() => input.getMetadataTags());
	return {
		format: (await input.getFormat()).name,
		seconds: await available(async () => (await input.computeDuration()) - Math.max(0, await input.getFirstTimestamp())),
		streams,
		tags: tags && textTags(tags)
	};
}

async function decode({ M, input }: Awaited<ReturnType<typeof openMedia>>, mobile: boolean): Promise<Recording> {
	const track = await input.getPrimaryAudioTrack();
	if (!track) throw new ToolError('No audio stream was found. Choose a recording with sound.');
	if (await input.getPrimaryVideoTrack()) throw new ToolError('Choose an audio file. For video, use Extract audio from video first.');
	const rate = await track.getSampleRate();
	const channels = await track.getNumberOfChannels();
	if (!(channels === 1 || channels === 2) || !Number.isInteger(rate) || rate < 8000 || rate > 96000)
		throw new ToolError('Choose mono or stereo audio with a source rate of 8,000 to 96,000 Hz.');
	const limits = soundLimits(mobile);
	const maxFrames = Math.min(rate * limits.seconds, Math.floor(limits.samples / channels));
	const tooLong = () => new ToolError(
		phrase(
			'Too long for this device at {rate} Hz and {channels} channel(s). Try a clip under {maxFrames} seconds.',
			{ rate, channels, maxFrames: Math.floor(maxFrames / rate) }
		)
	);
	const origin = Math.max(0, await track.getFirstTimestamp());
	const duration = await track.getDurationFromMetadata();
	if (duration !== null && duration - origin > maxFrames / rate + 0.1) throw tooLong();
	const codec = await track.getCodec();
	if (!codec || !(await track.canDecode()))
		throw new ToolError(
			phrase('This browser cannot decode {value} here. Try a PCM WAV file or another browser.', {
				value: codec ?? uiLabel('this audio')
			})
		);
	const parts = Array.from({ length: channels }, (): BlobPart[] => []);
	let frames = 0;
	let packets = 0;
	for await (const sample of new M.AudioSampleSink(track).samples()) {
		try {
			if (sample.numberOfChannels !== channels || sample.sampleRate !== rate)
				throw new ToolError('The decoded channel count or sample rate differs from the source. Try a PCM WAV instead.');
			// Drop negative encoder preroll. Permit millisecond timestamp rounding, not gaps or overlaps.
			const start = Math.round((sample.timestamp - origin) * rate);
			const skip = Math.max(0, -start);
			if (++packets > 100_000 || sample.numberOfFrames > maxFrames + 8192) throw tooLong();
			if (skip >= sample.numberOfFrames) continue;
			if (!Number.isSafeInteger(start) || Math.abs(start + skip - frames) > rate / 1000 + 1)
				throw new ToolError('This audio has discontinuous timing. Try a continuous WAV recording.');
			frames += sample.numberOfFrames - skip;
			if (frames > maxFrames) throw tooLong();
			for (const [c, plane] of samplePlanes(sample).entries()) {
				const data = plane.subarray(skip);
				if (!data.every(Number.isFinite)) throw new ToolError('The recording contains invalid audio samples.');
				parts[c]!.push(data);
			}
		} finally {
			sample.close();
		}
	}
	if (!frames) throw new ToolError('The audio stream contains no playable samples.');
	return { rate, frames, planes: parts.map((p) => new Blob(p)), codec, format: (await input.getFormat()).name };
}

export async function openRecording(blob: Blob, inspect: boolean, mobile: boolean) {
	const limits = soundLimits(mobile);
	const mb = inspect ? limits.mediaMB : limits.audioMB;
	if (!blob.size || blob.size > mb * 1_000_000)
		throw new ToolError(
			phrase('Choose a non-empty {value} up to {mb} MB on this device.', {
				value: inspect ? phrase('media file') : phrase('recording'),
				mb
			})
		);
	const { name = 'recording' } = blob as Partial<File>;
	const media = await openMedia({ name, type: blob.type, blob });
	try {
		if (inspect) return { kind: 'report', report: await report(media.input) } as const;
		return { kind: 'audio', clip: await decode(media, mobile) } as const;
	} finally {
		media.input.dispose();
	}
}
