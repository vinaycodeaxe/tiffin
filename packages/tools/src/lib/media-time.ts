/**
 * Times in media, read and written the way people type them. No Mediabunny here: pages import this (the trim
 * range assist, the recorder), and Mediabunny stays in the workers that convert media.
 */
import { phrase, ToolError, type UiMessage } from '@tiffin/core';

/** "1:23", "01:02:03.5", "83.2" or "90s" → seconds; empty → null. Throws on nonsense. */
export function parseTime(text: string): number | null {
	const s = text.trim().toLowerCase().replace(/s$/, '');
	if (!s) return null;
	if (!/^\d+(:\d{1,2}){0,2}(\.\d+)?$/.test(s)) throw new ToolError(
		phrase("“{text}” isn't a time.", { text }),
		'Use seconds (90) or minutes:seconds (1:30).'
	);
	return s.split(':').reduce((acc, part) => acc * 60 + Number(part), 0);
}

/** Seconds → "m:ss" or "h:mm:ss" (tenths when not whole). */
export function formatTime(seconds: number): string {
	const t = Math.max(0, Math.round(seconds * 10) / 10);
	const h = Math.floor(t / 3600);
	const m = Math.floor((t % 3600) / 60);
	const sec = t % 60;
	const ss = (sec < 10 ? '0' : '') + (Number.isInteger(sec) ? sec.toFixed(0) : sec.toFixed(1));
	return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}

/** What a tool is doing, and how far it is in a recording: `what` is a phrase. */
export const whereIn = (what: UiMessage, at: number, length: number): UiMessage =>
	phrase('{what} · {where}', { what, where: phrase('{count} of {total}', { count: formatTime(Math.round(at)), total: formatTime(Math.round(length)) }) });
