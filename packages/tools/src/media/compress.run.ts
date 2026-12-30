import { phrase, renameFile, ToolError, type RunFn, type UiMessage } from '@tiffin/core';
import {
	autoShortSide,
	budgetBitrate,
	formatTime,
	nextSizeAttempt,
	openMedia,
	overshot,
	splitBudget,
	transcode,
	videoBitrate,
	type SizeAttempt
} from '../lib/media';
import { dropResult } from '../lib/result-file';
import { makeFile, num, str } from '../lib/util';

/** Common upload limits, in MB. */
export const TARGET_MB: Record<string, number> = { whatsapp: 16, email: 20, discord: 10 };

export const run: RunFn = async (files, params, ctx) => {
	const f = files[0]!;
	const mode = str(params.target, 'whatsapp');
	const strip = params.strip !== false;
	const resolution = str(params.resolution, 'auto');

	const { input } = await openMedia(f);
	let duration: number;
	let shortSide: number;
	let hasAudio: boolean;
	let fps = 30;
	try {
		const video = await input.getPrimaryVideoTrack();
		if (!video) throw new ToolError(
			phrase('“{name}” has no video.', { name: f.name }),
			'To shrink audio, use “Extract audio from video” or “Convert video & audio”.'
		);
		duration = await input.computeDuration();
		shortSide = Math.min(video.displayWidth, video.displayHeight);
		hasAudio = !!(await input.getPrimaryAudioTrack());
		const stats = await video.computePacketStats(120).catch(() => null);
		if (stats?.averagePacketRate) fps = Math.min(60, Math.max(10, stats.averagePacketRate));
	} finally {
		input.dispose();
	}
	const named = (blob: Blob) => [makeFile(renameFile(f.name, { ext: 'mp4', suffix: 'compressed' }), 'video/mp4', blob)];
	const short = (videoBps?: number) =>
		resolution === 'auto' ? (videoBps ? autoShortSide(videoBps, shortSide, fps) : Math.min(1080, shortSide)) : Number(resolution);

	if (mode === 'quality') {
		const quality = str(params.quality, 'medium') === 'high' ? 'high' : str(params.quality) === 'low' ? 'low' : 'medium';
		const out = await transcode(f, { container: 'mp4', video: { shortSide: short(), quality, forceTranscode: true }, audio: { quality: 'medium' }, stripTags: strip }, ctx);
		ctx.log(
			phrase('{value} MB → {value2} MB', { value: (f.blob.size / 1e6).toFixed(1), value2: (out.blob.size / 1e6).toFixed(1) })
		);
		return named(out.blob);
	}

	const targetMB = mode === 'custom' ? Math.max(0.05, num(params.targetMB, 16)) : (TARGET_MB[mode] ?? 16);
	const target = targetMB * 1_000_000;
	if (f.blob.size <= target) {
		// Already small enough: repackage as MP4 without re-encoding, so it plays everywhere.
		const out = await transcode(f, { container: 'mp4', stripTags: strip }, ctx);
		if (out.blob.size <= target) {
			ctx.log(phrase('Already under {targetMB} MB — packaged as MP4 without re-encoding.', { targetMB }));
			return named(out.blob);
		}
		await dropResult(out.blob, ctx);
	}
	const budget = splitBudget(budgetBitrate(target, duration), hasAudio);
	if (budget.video < 80_000) {
		throw new ToolError(
			phrase('At {duration}, this video is too long to fit in {targetMB} MB.', { duration: formatTime(duration), targetMB }),
			'Trim it first, or choose a larger size.'
		);
	}
	const sourceFps = Math.round(fps);
	const mb = (bytes: number) => `${(bytes / 1e6).toFixed(1)} MB`;
	const frame = (a: SizeAttempt) => `${a.short}p${a.fps < sourceFps ? ` at ${a.fps} fps` : ''}`;
	let plan: SizeAttempt = { ...budget, short: Math.min(shortSide, short(budget.video)), fps: sourceFps };
	let stubborn = false;
	// Mostly the first attempt does it. Nobody knows how many more it takes, so each gets half of what is left.
	let progress: [number, number] = [0.02, 0.8];
	let what: UiMessage | undefined;
	for (let attempt = 0; attempt < 4; attempt++) {
		const out = await transcode(
			f,
			{
				container: 'mp4',
				video: {
					shortSide: plan.short,
					bitrate: plan.video,
					constant: true,
					forceTranscode: true,
					...(plan.fps < sourceFps ? { fps: plan.fps } : {})
				},
				audio: hasAudio ? { bitrate: plan.audio, channels: 2 } : { discard: true },
				stripTags: strip,
				progress,
				what
			},
			ctx
		);
		const { size } = out.blob;
		if (size <= target) {
			ctx.log(`${mb(f.blob.size)} → ${mb(size)} (${out.videoCodec?.toUpperCase() ?? 'video'}, ${frame(plan)})`);
			return named(out.blob);
		}
		const actual = await videoBitrate(out.blob);
		await dropResult(out.blob, ctx);
		const ignored = overshot(plan.video, actual);
		stubborn ||= ignored || overshot(plan.video + (hasAudio ? plan.audio : 0), (size * 8) / duration);
		const next = nextSizeAttempt(plan, size, target, actual);
		if (!next) break;
		// An encoder that keeps to the bitrate gets the sharpest frame size for it, never larger than the last try.
		if (!ignored && resolution === 'auto') next.short = Math.min(next.short, short(next.video));
		what = phrase('{value} is still over {targetMB} MB — trying {value2}.', { value: mb(size), targetMB, value2: frame(next) });
		progress = [progress[1], (1 + progress[1]) / 2];
		plan = next;
	}
	throw new ToolError(
		phrase("Couldn't get “{name}” under {targetMB} MB.", { name: f.name, targetMB }),
		stubborn
			? 'This browser’s video encoder doesn’t keep to the size it’s asked for. Try Chrome, Edge or Safari, or a larger size.'
			: 'Trim it, or choose a lower resolution.'
	);
};
