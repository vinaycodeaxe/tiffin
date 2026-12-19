import { phrase, ToolError, type DeviceInfo } from '@tiffin/core';

export type Size = { width: number; height: number };
export type VideoBox = Size & { left: number; top: number };
export type Span = { start: number; end: number };
export type Cover = Span & { box: VideoBox };
export type Redaction = { mode: 'redact'; covers: Cover[]; mutes: Span[] };
export type VideoEdit =
	| Redaction
	| { mode: 'reframe'; crop: VideoBox; width: number }
	| { mode: 'speed'; rate: number };

/** Times are presentation timestamps in seconds, not an assumed constant frame rate. */
export type ClipInfo = Size & { type: string; audio: boolean; duration: number; times: number[] };

export const MAX_RANGES = 32;
export const MUTE_PAD = 0.06;
export const COVER_PAD = 8;
export const AUDIO_RATE = 48_000;

export const DEMO_NOTIFICATION: Cover = { box: { left: 324, top: 48, width: 296, height: 84 }, start: 0, end: 2.5 };
export const DEMO_CHIME: Span = { start: 1, end: 2 };

/** GitHub Free attachment limit, in decimal bytes. Never decide from rounded display units. */
export function fitsBugReport(bytes: number) {
	return Number.isSafeInteger(bytes) && bytes > 0 && bytes < 10_000_000;
}

/** Include every destination pixel touched by the original box, even after uneven rounding. */
export function scaleCover(box: VideoBox, from: Size, to: Size): VideoBox {
	const left = Math.floor(box.left * to.width / from.width);
	const top = Math.floor(box.top * to.height / from.height);
	return {
		left, top,
		width: Math.ceil((box.left + box.width) * to.width / from.width) - left,
		height: Math.ceil((box.top + box.height) * to.height / from.height) - top
	};
}

export function videoLimits(device: DeviceInfo) {
	const small = device.memoryBudget <= 256 * 1024 * 1024;
	const desktop = device.platform === 'desktop';
	// Room for the decoder queue, upright RGBA frames, encoder, muxer and the reopened output.
	return {
		mb: Math.min(200, Math.floor(device.memoryBudget / 8_000_000)),
		pixels: small ? 1280 * 720 : desktop ? 3840 * 2160 : 1920 * 1080,
		seconds: small ? 60 : desktop ? 300 : 120
	};
}

export function checkFrame({ width, height }: Size, device: DeviceInfo) {
	if (![width, height].every((n) => Number.isInteger(n) && n >= 16 && n <= 4096) || width * height > videoLimits(device).pixels)
		throw new ToolError('That frame size is outside this device’s limits.', 'Use 16–4096 pixels per side and a smaller resolution.');
}

const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object';
const positive = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v > 0;

function inFrame(box: unknown, size: Size): box is VideoBox {
	return object(box) && positive(box.width) && positive(box.height)
		&& typeof box.left === 'number' && Number.isInteger(box.left) && box.left >= 0 && box.left + box.width <= size.width
		&& typeof box.top === 'number' && Number.isInteger(box.top) && box.top >= 0 && box.top + box.height <= size.height;
}

function inClip(span: unknown, duration: number): span is Span {
	return object(span) && typeof span.start === 'number' && typeof span.end === 'number'
		&& span.start >= 0 && span.end > span.start && span.end <= duration;
}

/** Validate the whole edit again in the worker. Never clamp away or skip an invalid cover or mute. */
export function checkEdit(edit: unknown, clip: ClipInfo, device: DeviceInfo): asserts edit is VideoEdit {
	if (!object(edit)) throw new ToolError('Choose the edits to export.');
	if (edit.mode === 'redact') {
		if (!Array.isArray(edit.covers) || !edit.covers.length) throw new ToolError('Add at least one cover before exporting.');
		if (!Array.isArray(edit.mutes) || edit.covers.length > MAX_RANGES || edit.mutes.length > MAX_RANGES)
			throw new ToolError(
				phrase('Use up to {MAX_RANGES} covers and {MAX_RANGES2} mute ranges.', { MAX_RANGES, MAX_RANGES2: MAX_RANGES })
			);
		if (!clip.audio && edit.mutes.length) throw new ToolError('This video has no sound to mute.');
		for (const cover of edit.covers) {
			if (!object(cover) || !inFrame(cover.box, clip)) throw new ToolError('Keep every cover inside the picture. Use whole pixels and a positive width and height.');
		}
		for (const span of [...edit.covers, ...edit.mutes]) {
			if (!inClip(span, clip.duration)) throw new ToolError(
				phrase('Each range must start before it ends, between 0 and {duration} seconds.', {
					duration: clip.duration
				})
			);
		}
	} else if (edit.mode === 'reframe') {
		if (!inFrame(edit.crop, clip)) throw new ToolError('Keep the crop inside the picture. Use whole pixels and a positive width and height.');
		if (!positive(edit.width) || edit.width % 2) throw new ToolError('Use an even output width in pixels.');
		checkFrame(cropSize(edit.crop, edit.width), device);
	} else if (edit.mode === 'speed') {
		if (typeof edit.rate !== 'number' || !(edit.rate >= 0.25 && edit.rate <= 4))
			throw new ToolError('Choose a playback rate from 0.25 to 4.');
		if (clip.duration / edit.rate > videoLimits(device).seconds) throw new ToolError('The slower clip would be too long. Trim it first or use a faster rate.');
	} else throw new ToolError('Unknown video edit. Open the editor again.');
}

export function cropSize(crop: Size, width: number): Size {
	return { width, height: 2 * Math.round((width * crop.height) / crop.width / 2) };
}

export function outputSize(clip: Size, edit: VideoEdit): Size {
	return edit.mode === 'reframe' ? cropSize(edit.crop, edit.width) : { width: clip.width + clip.width % 2, height: clip.height + clip.height % 2 };
}

/** Both containers can represent milliseconds. Round absolute positions, never individual durations. */
export const toMillis = (seconds: number) => Math.round(seconds * 1000) / 1000;

export function frameAt(times: number[], at: number) {
	let lo = 0;
	let hi = times.length;
	while (lo + 1 < hi) {
		const mid = (lo + hi) >>> 1;
		if (times[mid]! <= at) lo = mid;
		else hi = mid;
	}
	return lo;
}

/** A picture can be held well past its packet duration. Protect the entire display interval, including
 * any part gained when the muxer rounds its endpoints. The first picture can be displayed from zero. */
export function coversFrame(span: Span, clip: Pick<ClipInfo, 'times' | 'duration'>, index: number) {
	const start = index ? clip.times[index]! : 0;
	const end = clip.times[index + 1] ?? clip.duration;
	return span.start < Math.max(end, toMillis(end)) && span.end > Math.min(start, toMillis(start));
}

/** A guard band keeps chroma subsampling and ringing at the black edge outside the chosen area. */
export function padded(box: VideoBox, size: Size): VideoBox {
	const left = Math.max(0, box.left - COVER_PAD);
	const top = Math.max(0, box.top - COVER_PAD);
	return {
		left, top,
		width: Math.min(size.width, box.left + box.width + COVER_PAD) - left,
		height: Math.min(size.height, box.top + box.height + COVER_PAD) - top
	};
}

/** Work in samples on the output clock. Pad both ends before lossy audio encoding, not when checking it. */
export function audioOverlap(span: Span, first: number, count: number, pad = 0): [number, number] {
	const from = Math.floor((span.start - pad) * AUDIO_RATE) - first;
	const to = Math.ceil((span.end + pad) * AUDIO_RATE) - first;
	return [Math.max(0, from), Math.min(count, to)];
}

export function silence(planes: Float32Array[], first: number, mutes: Span[]) {
	for (const mute of mutes) {
		const [from, to] = audioOverlap(mute, first, planes[0]!.length, MUTE_PAD);
		if (from < to) for (const plane of planes) plane.fill(0, from, to);
	}
}
