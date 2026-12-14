import { renameFile, ToolError, type RunFn } from '@tiffin/core';
import { CONTAINERS, containerFor, formatTime, openMedia, parseTime, transcode, type Container } from '../lib/media';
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
	if (start >= duration) throw new ToolError(`The start (${formatTime(start)}) is after the end of “${f.name}” (${formatTime(duration)}).`);
	if (end - start < 0.1) throw new ToolError('The end must come after the start.', `“${f.name}” is ${formatTime(duration)} long.`);

	const resize = str(params.resize, 'original');
	const rotate = Number(str(params.rotate, '0'));
	const out = await transcode(
		f,
		{
			container,
			video: {
				...(resize !== 'original' ? { shortSide: Number(resize) } : {}),
				...(rotate === 90 || rotate === 180 || rotate === 270 ? { rotate } : {})
			},
			audio: { discard: params.mute === true },
			trim: { start, end },
			fastTrim: params.exact === false,
			stripTags: params.strip !== false
		},
		ctx
	);
	ctx.log(`${f.name}: ${formatTime(start)}–${formatTime(end)} (${formatTime(out.duration)})${out.copied ? ', no re-encoding' : ''}`);
	const info = CONTAINERS[container];
	return [makeFile(renameFile(f.name, { ext: info.ext, suffix: 'trimmed' }), info.mime, u8Part(out.bytes))];
};
