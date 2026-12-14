import { renameFile, ToolError, type RunFn } from '@tiffin/core';
import { autoShortSide, budgetBitrate, formatTime, openMedia, splitBudget, transcode } from '../lib/media';
import { makeFile, num, str, u8Part } from '../lib/util';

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
		if (!video) throw new ToolError(`“${f.name}” has no video.`, 'To shrink audio, use Extract audio or Convert video & audio.');
		duration = await input.computeDuration();
		shortSide = Math.min(video.displayWidth, video.displayHeight);
		hasAudio = !!(await input.getPrimaryAudioTrack());
		const stats = await video.computePacketStats(120).catch(() => null);
		if (stats?.averagePacketRate) fps = Math.min(60, Math.max(10, stats.averagePacketRate));
	} finally {
		input.dispose();
	}
	const named = (bytes: Uint8Array<ArrayBuffer>) => [makeFile(renameFile(f.name, { ext: 'mp4', suffix: 'compressed' }), 'video/mp4', u8Part(bytes))];
	const short = (videoBps?: number) =>
		resolution === 'auto' ? (videoBps ? autoShortSide(videoBps, shortSide, fps) : Math.min(1080, shortSide)) : Number(resolution);

	if (mode === 'quality') {
		const quality = str(params.quality, 'medium') === 'high' ? 'high' : str(params.quality) === 'low' ? 'low' : 'medium';
		const out = await transcode(f, { container: 'mp4', video: { shortSide: short(), quality, forceTranscode: true }, audio: { quality: 'medium' }, stripTags: strip }, ctx);
		ctx.log(`${(f.blob.size / 1e6).toFixed(1)} MB → ${(out.bytes.length / 1e6).toFixed(1)} MB`);
		return named(out.bytes);
	}

	const targetMB = mode === 'custom' ? Math.max(0.05, num(params.targetMB, 16)) : (TARGET_MB[mode] ?? 16);
	const target = targetMB * 1_000_000;
	if (f.blob.size <= target) {
		// Already small enough: repackage as MP4 without re-encoding, so it plays everywhere.
		const out = await transcode(f, { container: 'mp4', stripTags: strip }, ctx);
		if (out.bytes.length <= target) {
			ctx.log(`Already under ${targetMB} MB — packaged as MP4 without re-encoding.`);
			return named(out.bytes);
		}
	}
	let { video, audio } = splitBudget(budgetBitrate(target, duration), hasAudio);
	if (video < 80_000) {
		throw new ToolError(`At ${formatTime(duration)}, this video is too long to fit in ${targetMB} MB.`, 'Trim it first, or choose a larger size.');
	}
	for (let attempt = 0; attempt < 3; attempt++) {
		const out = await transcode(
			f,
			{
				container: 'mp4',
				video: { shortSide: short(video), bitrate: video, constant: true, forceTranscode: true },
				audio: hasAudio ? { bitrate: audio, channels: 2 } : { discard: true },
				stripTags: strip
			},
			ctx
		);
		if (out.bytes.length <= target) {
			ctx.log(`${(f.blob.size / 1e6).toFixed(1)} MB → ${(out.bytes.length / 1e6).toFixed(1)} MB (${out.videoCodec?.toUpperCase() ?? 'video'}, ${short(video)}p)`);
			return named(out.bytes);
		}
		ctx.log(`${(out.bytes.length / 1e6).toFixed(1)} MB is still over ${targetMB} MB — trying a little smaller.`);
		const k = (target / out.bytes.length) * 0.93;
		video = Math.floor(video * k);
		audio = Math.max(48_000, Math.floor(audio * Math.min(1, k + 0.15)));
	}
	throw new ToolError(`Couldn't get “${f.name}” under ${targetMB} MB.`, 'Trim it, or choose a lower resolution.');
};
