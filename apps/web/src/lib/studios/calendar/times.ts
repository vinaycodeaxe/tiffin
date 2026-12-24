/** Times for a calendar event as people read them. */
import { localZone, timeZones } from '@tiffin/tools/lib/datetime';
import { clockText, currentZone } from '@tiffin/tools/lib/ics';
import { language } from '#lib/i18n/messages.svelte.js';

export const here = currentZone(localZone());
export const zones = (): string[] => [...new Set(timeZones().map(currentZone))].sort();

/**
 * '2026-03-02 09:00', or only a date, in the reader's language. It's what a clock shows, so it's formatted as if it
 * were UTC: no time zone may move it.
 */
export function clockWords(text: string): string {
	const date = new Date(`${text.slice(0, 10)}T${text.slice(11) || '00:00'}Z`);
	if (Number.isNaN(date.getTime())) return text;
	return date.toLocaleString(language.current, {
		weekday: 'short',
		day: 'numeric',
		month: 'short',
		year: 'numeric',
		timeZone: 'UTC',
		...(text.length > 10 ? { hour: 'numeric', minute: '2-digit' } : {})
	});
}

export const localWords = (instant: number): string => clockWords(clockText(instant, here));
