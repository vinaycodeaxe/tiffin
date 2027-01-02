import { language } from '#lib/i18n/messages.svelte.js';

const shown = (options: Intl.DateTimeFormatOptions) => (ms: number) =>
	Number.isFinite(ms) ? new Intl.DateTimeFormat(language.current, options).format(ms) : '–';

/** In the visitor's language and time zone. */
export const day = shown({ dateStyle: 'medium' });
export const moment = shown({ dateStyle: 'medium', timeStyle: 'medium' });
export const clock = shown({ timeStyle: 'medium' });
/** To the millisecond, for comparing with a log. */
export const exact = shown({
	year: 'numeric',
	month: 'short',
	day: 'numeric',
	hour: 'numeric',
	minute: '2-digit',
	second: '2-digit',
	fractionalSecondDigits: 3,
	timeZoneName: 'short'
});
/** The same as others can read it anywhere. */
export const utc = (ms: number): string =>
	Number.isFinite(ms) ? new Date(ms).toISOString().replace('T', ' ').replace('Z', ' UTC') : '–';
