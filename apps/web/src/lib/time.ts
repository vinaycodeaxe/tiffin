const rtf =
	typeof Intl !== 'undefined' ? new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' }) : null;

const STEPS: [number, Intl.RelativeTimeFormatUnit][] = [
	[60, 'second'],
	[3600, 'minute'],
	[86_400, 'hour'],
	[86_400 * 7, 'day'],
	[86_400 * 30, 'week'],
	[86_400 * 365, 'month'],
	[Infinity, 'year']
];
const SIZE: Record<string, number> = {
	second: 1,
	minute: 60,
	hour: 3600,
	day: 86_400,
	week: 604_800,
	month: 2_592_000,
	year: 31_536_000
};

/** "3 minutes ago", "in 2 days" — in the visitor's language. */
export function relativeTime(when: Date | number, now = Date.now()): string {
	const s = ((typeof when === 'number' ? when : when.getTime()) - now) / 1000;
	const abs = Math.abs(s);
	const [, unit] = STEPS.find(([limit]) => abs < limit)!;
	const value = Math.round(s / SIZE[unit]!);
	return rtf ? rtf.format(value, unit) : `${value} ${unit}s`;
}
