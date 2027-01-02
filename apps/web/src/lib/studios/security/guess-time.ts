import { tr } from '#lib/i18n/messages.svelte.js';

/** A time in the largest unit that fits at least twice, as the texts have no singular: 30 hours rather than "1 days". */
export function timeText(sec: number): string {
	const Y = 31_557_600;
	if (sec < 1) return tr('instantly');
	if (sec < 90) return tr('seconds');
	if (sec < 5400) return tr('{sec} minutes', { sec: Math.round(sec / 60) });
	if (sec < 129_600) return tr('{sec} hours', { sec: Math.round(sec / 3600) });
	if (sec < Y * 1.5) return tr('{sec} days', { sec: Math.round(sec / 86_400) });
	if (sec < Y * 1000) return tr('{sec} years', { sec: Math.round(sec / Y) });
	if (sec < Y * 1e6) return tr('{sec} thousand years', { sec: Math.round(sec / Y / 1000) });
	if (sec < Y * 1e9) return tr('{sec} million years', { sec: Math.round(sec / Y / 1e6) });
	if (sec < Y * 1.38e10) return tr('{sec} billion years', { sec: Math.round(sec / Y / 1e9) });
	return tr('longer than the age of the universe');
}
