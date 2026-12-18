import { phrase, renameFile, ToolError, type RunFn } from '@tiffin/core';
import { CONTAINERS, containerFor, formatTime, openMedia, parseTime, transcode, videoOrientation, type Container } from '../lib/media';
import { makeFile, str, u8Part } from '../lib/util';

export const run: RunFn = async (files, params, ctx) => {
	const f = files[0]!;
	const { input } = await openMedia(f);
	let duration: number;
	let container: Container;
	let hasVideo: boolean;
	try {
		duration = await input.computeDuration();
		hasVideo = !!(await input.getPrimaryVideoTrack());
		container = containerFor(await input.getMimeType(), hasVideo);
	} finally {
		input.dispose();
	}
	const start = Math.max(0, parseTime(str(params.start)) ?? 0);
	const end = Math.min(duration, parseTime(str(params.end)) ?? duration);
	if (start >= duration) throw new ToolError(
		phrase('The start ({start}) is after the end of “{name}” ({duration}).', {
			start: formatTime(start),
			name: f.name,
			duration: formatTime(duration)
		})
	);
	if (end - start < 0.1) throw new ToolError(
		'The end must come after the start.',
		phrase('“{name}” is {duration} long.', { name: f.name, duration: formatTime(duration) })
	);

	const resize = str(params.resize, 'original');
	const out = await transcode(
		f,
		{
			container,
			video: {
				...(resize !== 'original' ? { shortSide: Number(resize) } : {}),
				...videoOrientation(params.rotate, params.flip)
			},
			audio: { discard: params.mute === true },
			trim: { start, end },
			fastTrim: params.exact === false,
			stripTags: params.strip !== false
		},
		ctx
	);
	ctx.log(
		phrase('{name}: {start}–{end} ({duration}){value}', {
			name: f.name,
			start: formatTime(start),
			end: formatTime(end),
			duration: formatTime(out.duration),
			value: out.copied ? phrase(', no re-encoding') : ''
		})
	);
	const info = CONTAINERS[container];
	return [makeFile(renameFile(f.name, { ext: info.ext, suffix: 'trimmed' }), info.mime, u8Part(out.bytes))];
};
