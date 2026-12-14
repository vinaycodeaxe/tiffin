import { renameFile, ToolError, type RunFn } from '@tiffin/core';
import type { AudioSample } from 'mediabunny';
import {
	CONTAINERS,
	envelope,
	formatTime,
	measurePeak,
	normalizeGain,
	openMedia,
	parseTime,
	planarSample,
	samplePlanes,
	transcode,
	type Container
} from '../lib/media';
import { makeFile, num, str, u8Part } from '../lib/util';

const MP3_KBPS: Record<string, number> = { high: 192, medium: 128, low: 96 };
/** iPhone ringtones may be up to 40 seconds. */
const RINGTONE_MAX = 40;

export const run: RunFn = async (files, params, ctx) => {
	const f = files[0]!;
	const to = str(params.to, 'mp3');
	const ringtone = to === 'm4r';
	const container: Container = ringtone ? 'm4a' : (['mp3', 'm4a', 'wav', 'ogg'] as const).find((c) => c === to) ?? 'mp3';

	const { M, input } = await openMedia(f);
	let start: number;
	let end: number;
	let gain = 1;
	try {
		const track = await input.getPrimaryAudioTrack();
		if (!track) throw new ToolError(`“${f.name}” has no sound.`);
		const duration = await input.computeDuration();
		start = Math.max(0, Math.min(duration, parseTime(str(params.start)) ?? 0));
		end = Math.min(duration, parseTime(str(params.end)) ?? duration);
		if (end - start < 0.1) throw new ToolError('The end must come after the start.', `“${f.name}” is ${formatTime(duration)} long.`);
		if (ringtone && end - start > RINGTONE_MAX) {
			end = start + 30;
			ctx.log(`iPhone ringtones can be up to ${RINGTONE_MAX} seconds — kept ${formatTime(start)}–${formatTime(end)}. Pick another part with Start and End.`);
		}
		if (params.normalize === true) {
			ctx.progress(0.05, 'Measuring the volume');
			const peak = await measurePeak(M, track, start, end, ctx.signal);
			gain = normalizeGain(peak);
			ctx.log(peak ? `Loudest peak ${(20 * Math.log10(peak)).toFixed(1)} dB → ${(20 * Math.log10(peak * gain)).toFixed(1)} dB` : 'The clip is silent.');
		}
	} finally {
		input.dispose();
	}

	const fadeIn = Math.max(0, num(params.fadeIn, 0));
	const fadeOut = Math.max(0, num(params.fadeOut, 0));
	const length = end - start;
	let first: number | null = null;
	const shape = gain !== 1 || fadeIn > 0 || fadeOut > 0;
	const process = (sample: AudioSample): AudioSample => {
		first ??= sample.timestamp;
		const t0 = sample.timestamp - first;
		const planes = samplePlanes(sample);
		for (let k = 0; k < sample.numberOfFrames; k++) {
			const g = envelope(t0 + k / sample.sampleRate, length, fadeIn, fadeOut, gain);
			for (const p of planes) p[k] = Math.max(-1, Math.min(1, p[k]! * g));
		}
		const out = planarSample(M, planes, sample.sampleRate, sample.timestamp);
		sample.close();
		return out;
	};

	const q = str(params.quality, 'high');
	const out = await transcode(
		f,
		{
			container,
			video: { discard: true },
			audio: {
				...(container === 'mp3' ? { bitrate: (MP3_KBPS[q] ?? 192) * 1000 } : { quality: q === 'low' || q === 'medium' ? q : 'high' }),
				...(shape ? { process } : {})
			},
			trim: { start, end }
		},
		ctx
	);
	ctx.log(`${f.name}: ${formatTime(out.duration)} as ${ringtone ? 'iPhone ringtone' : CONTAINERS[container].label}`);
	const info = CONTAINERS[container];
	const same = !ringtone && f.name.toLowerCase().endsWith(`.${info.ext}`);
	return [
		makeFile(
			renameFile(f.name, { ext: ringtone ? 'm4r' : info.ext, ...(same ? { suffix: 'edited' } : {}) }),
			ringtone ? 'audio/mp4' : info.mime,
			u8Part(out.bytes)
		)
	];
};
