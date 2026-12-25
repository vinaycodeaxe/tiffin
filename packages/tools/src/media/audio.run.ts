import { phrase, renameFile, ToolError, type RunFn } from '@tiffin/core';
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
import { channelModes, linearGain, selectChannels } from '../lib/sound';
import { makeFile, num, str, u8Part } from '../lib/util';

const MP3_KBPS: Record<string, number> = { high: 192, medium: 128, low: 96 };
/** iPhone ringtones may be up to 40 seconds. */
const RINGTONE_MAX = 40;

export const run: RunFn = async (files, params, ctx) => {
	const f = files[0]!;
	const to = str(params.to, 'mp3');
	const ringtone = to === 'm4r';
	const container: Container = ringtone ? 'm4a' : (['mp3', 'm4a', 'wav', 'ogg'] as const).find((c) => c === to) ?? 'mp3';
	const channels = channelModes.find((c) => c.value === str(params.channels, 'keep'))?.value;
	if (!channels) throw new ToolError('Choose a channel option.');
	const db = num(params.gain);
	if (db < -24 || db > 12) throw new ToolError('Choose a gain between -24 and +12 dB.');

	const { M, input } = await openMedia(f);
	let start: number;
	let end: number;
	let gain = 1;
	try {
		const track = await input.getPrimaryAudioTrack();
		if (!track) throw new ToolError(phrase('“{name}” has no sound.', { name: f.name }));
		if (channels !== 'keep' && track.numberOfChannels !== 2 && !(channels === 'mix' && track.numberOfChannels === 1))
			throw new ToolError('Choose a stereo recording for this channel operation.', 'Or choose Keep mono or stereo.');
		const duration = await input.computeDuration();
		start = Math.max(0, Math.min(duration, parseTime(str(params.start)) ?? 0));
		end = Math.min(duration, parseTime(str(params.end)) ?? duration);
		if (end - start < 0.1) throw new ToolError(
			'The end must come after the start.',
			phrase('“{name}” is {duration} long.', { name: f.name, duration: formatTime(duration) })
		);
		if (ringtone && end - start > RINGTONE_MAX) {
			end = start + 30;
			ctx.log(
				phrase('iPhone ringtones can be up to {RINGTONE_MAX} seconds — kept {start}–{end}. Pick another part with Start point and End point.', {
					RINGTONE_MAX,
					start: formatTime(start),
					end: formatTime(end)
				})
			);
		}
		if (params.normalize === true) {
			ctx.progress(0.05, 'Measuring the volume');
			const peak = await measurePeak(M, track, start, end, ctx.signal, channels);
			gain = normalizeGain(peak);
			ctx.log(
				peak
					? phrase('Loudest peak {value} dB → {value2} dB', {
							value: (20 * Math.log10(peak)).toFixed(1),
							value2: (20 * Math.log10(peak * gain)).toFixed(1)
						})
					: 'The clip is silent.'
			);
		}
	} finally {
		input.dispose();
	}

	const fadeIn = Math.max(0, num(params.fadeIn, 0));
	const fadeOut = Math.max(0, num(params.fadeOut, 0));
	const length = end - start;
	let first: number | null = null;
	gain *= linearGain(db);
	let clipped = false;
	const shape = gain !== 1 || fadeIn > 0 || fadeOut > 0 || channels !== 'keep';
	const process = (sample: AudioSample): AudioSample => {
		try {
			first ??= sample.timestamp;
			const t0 = sample.timestamp - first;
			const planes = selectChannels(samplePlanes(sample), channels);
			for (let k = 0; k < sample.numberOfFrames; k++) {
				const g = envelope(t0 + k / sample.sampleRate, length, fadeIn, fadeOut, gain);
				for (const p of planes) {
					const value = p[k]! * g;
					if (Math.abs(value) > 1) clipped = true;
					p[k] = Math.max(-1, Math.min(1, value));
				}
			}
			return planarSample(M, planes, sample.sampleRate, sample.timestamp);
		} finally {
			sample.close();
		}
	};

	const q = str(params.quality, 'high');
	const out = await transcode(
		f,
		{
			container,
			video: { discard: true },
			audio: {
				...(container === 'mp3' ? { bitrate: (MP3_KBPS[q] ?? 192) * 1000 } : { quality: q === 'low' || q === 'medium' ? q : 'high' }),
				...(channels === 'keep' || channels === 'swap' ? {} : { processedChannels: 1 }),
				...(shape ? { process } : {})
			},
			trim: { start, end }
		},
		ctx
	);
	if (clipped) ctx.log('Some peaks clipped. Reduce the gain for a cleaner result.');
	ctx.log(
		phrase('{name}: {duration} as {value}', {
			name: f.name,
			duration: formatTime(out.duration),
			value: ringtone ? phrase('iPhone ringtone') : CONTAINERS[container].label
		})
	);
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
