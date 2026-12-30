import { phrase, renameFile, ToolError, extOf, type RunFn } from '@tiffin/core';
import type { QualityLevel } from 'mediabunny';
import { CONTAINERS, isContainer, transcode, videoOrientation } from '../lib/media';
import { makeFile, str } from '../lib/util';

const MP3_KBPS: Record<string, number> = { high: 192, medium: 128, low: 96 };

/** Convert video & audio, and extract audio (the same engine with the video left out). */
export const run: RunFn = async (files, params, ctx) => {
	const f = files[0]!;
	const to = str(params.to, 'mp4');
	if (!isContainer(to)) throw new ToolError(phrase('Unknown output format “{to}”.', { to }));
	const q = str(params.quality, 'high');
	const quality: QualityLevel = q === 'low' || q === 'medium' ? q : 'high';
	const out = await transcode(
		f,
		{
			container: to,
			video: { ...(q === 'source' ? {} : { quality }), ...videoOrientation(params.rotate, params.flip) },
			audio: to === 'mp3' ? { bitrate: (MP3_KBPS[quality] ?? 192) * 1000 } : { quality },
			// A title and an artist stay either way. Extract audio has no such switch.
			...(params.strip === false ? { stripTags: false } : {})
		},
		ctx
	);
	const info = CONTAINERS[to];
	ctx.log(
		out.copied
			? phrase('{name}: repackaged without re-encoding.', { name: f.name })
			: `${f.name}: ${[out.videoCodec, out.audioCodec].filter(Boolean).join(' + ').toUpperCase()}`
	);
	const same = extOf(f.name).toLowerCase() === info.ext;
	return [makeFile(renameFile(f.name, { ext: info.ext, ...(same ? { suffix: 'converted' } : {}) }), info.mime, out.blob)];
};
