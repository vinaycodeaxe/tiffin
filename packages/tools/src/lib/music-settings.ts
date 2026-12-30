/** Settings for music in a video. The page uses these too, so nothing here loads the media library. */
import { phrase, ToolError, type DeviceInfo } from '@tiffin/core';
import { formatTime } from './media-time';

export interface MusicSettings {
	/** Drop the video's own sound, or keep it with the music underneath. */
	mode: 'replace' | 'mix';
	/** Volumes in percent of the original. */
	music: number;
	original: number;
	/** Where in the music to begin, and when in the video it comes in (seconds). */
	from: number;
	at: number;
	loop: boolean;
	fadeIn: number;
	fadeOut: number;
}

export const MUSIC_DEFAULTS: MusicSettings = { mode: 'mix', music: 30, original: 100, from: 0, at: 0, loop: true, fadeIn: 1, fadeOut: 2 };
export const MAX_FADE = 15;

/** What a picked file holds, as reported by the worker. */
export interface MediaFacts {
	seconds: number;
	sound: boolean;
	/** The sound can be decoded here. */
	playable: boolean;
	picture: { width: number; height: number; codec: string | null } | null;
}

/** What the worker says about a finished video, next to the video itself. */
export interface MusicReport {
	seconds: number;
	/** The picture is exactly as it was, rather than encoded again. */
	copied: boolean;
}

/** Up to here, the finished file has room in a private window too. */
export function copyLimitMB(device: DeviceInfo): number {
	return Math.min(1000, Math.floor(device.memoryBudget / 2_500_000));
}

const between = (value: unknown, min: number, max: number) => typeof value === 'number' && value >= min && value <= max;

export function checkMusic(settings: unknown, video: { seconds: number }, music: { seconds: number }): MusicSettings {
	const s = settings as MusicSettings;
	if (!s || (s.mode !== 'replace' && s.mode !== 'mix') || typeof s.loop !== 'boolean') throw new ToolError('Choose how to use the music.');
	if (!between(s.music, 0, 200) || !between(s.original, 0, 200)) throw new ToolError('Choose volumes from 0 to 200%.');
	if (!between(s.fadeIn, 0, MAX_FADE) || !between(s.fadeOut, 0, MAX_FADE))
		throw new ToolError(phrase('Choose fades from 0 to {seconds} seconds.', { seconds: MAX_FADE }));
	if (!between(s.from, 0, Math.max(0, music.seconds - 0.1)))
		throw new ToolError(
			phrase('Start the music before it ends. This track is {duration} long.', { duration: formatTime(music.seconds) })
		);
	if (!between(s.at, 0, Math.max(0, video.seconds - 0.1)))
		throw new ToolError(
			phrase('Bring the music in before the video ends. It is {duration} long.', { duration: formatTime(video.seconds) })
		);
	return s;
}

/** Seconds of the video that have music: to the end when it loops, otherwise as long as the track lasts. */
export function audibleMusic(s: MusicSettings, video: number, track: number): number {
	const room = Math.max(0, video - s.at);
	return s.loop ? room : Math.min(room, Math.max(0, track - s.from));
}
