import { phrase, uiLabel, type UiMessage } from '@tiffin/core';
import type { RunState } from '#lib/engine/run.svelte.js';

const two = (n: number) => String(n).padStart(2, '0');

/** 7:32, or 1:08:20 from an hour on. */
export function clock(ms: number): string {
	const seconds = Math.floor(ms / 1000);
	const [h, m, s] = [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60];
	return h ? `${h}:${two(m)}:${two(s)}` : `${m}:${two(s)}`;
}

/** Whole minutes, or hours from an hour on. */
export function span(minutes: number): UiMessage {
	const [hours, rest] = [Math.floor(minutes / 60), minutes % 60];
	if (!hours || minutes === 60) return phrase('{minutes} min', { minutes });
	return rest
		? phrase('{hours} h {minutes} min', { hours, minutes: rest })
		: phrase('{hours} h', { hours });
}

/** How long the steps at work still take. `minutes`: rounded up, 0 for less than one. */
export const timeLeftText = (minutes: number): UiMessage =>
	minutes
		? phrase('About {time} left', { time: phrase(span(minutes)) })
		: uiLabel('Less than a minute left');

/** How long something took, for a sentence. */
export function took(ms: number): UiMessage {
	const seconds = Math.max(1, Math.round(ms / 1000));
	return seconds < 60 ? phrase('{seconds} s', { seconds }) : span(Math.round(seconds / 60));
}

/** What is going on, and where the work is, if the tool says both: `phrase('{what} · {where}', …)`. */
export function parts(message: UiMessage | undefined): { what?: UiMessage; where?: UiMessage } {
	const { what, where } = (typeof message === 'object' && message.values) || {};
	return what && where
		? { what: phrase(what as UiMessage), where: phrase(where as UiMessage) }
		: { what: message };
}

/** What a run is at, in a few words: how long it still takes, or what it waits for. */
export function headline({ queued, waiting, preparing, message, minutes }: RunState): UiMessage {
	if (waiting) return uiLabel('Review before saving');
	if (queued) return uiLabel('Waiting for another task');
	if (preparing !== null) return parts(message).where ?? uiLabel('Preparing…');
	return minutes === null ? uiLabel('Working…') : timeLeftText(minutes);
}
