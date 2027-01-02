import { language, tr } from '#lib/i18n/messages.svelte.js';

/** What stands between millions and years in some languages, which the browser leaves out. */
const OF: Record<string, string> = { es: 'de ', fr: 'd’', 'pt-BR': 'de ' };

/** A time in the largest unit that fits at least twice. The browser writes it, as it knows every language's plurals. */
export function timeText(sec: number, locale: string = language.current): string {
	const [minute, hour, day, year] = [60, 3600, 86_400, 31_557_600];
	if (sec < 1) return tr('instantly');
	if (sec < 1.5 * minute) return tr('a few seconds');
	if (sec >= 1.38e10 * year) return tr('longer than the age of the universe');
	const [unit, length] =
		sec < 1.5 * hour
			? ['minute', minute]
			: sec < 1.5 * day
				? ['hour', hour]
				: sec < 1.5 * year
					? ['day', day]
					: ['year', year];
	const count = sec / length;
	return (
		new Intl.NumberFormat(locale, {
			style: 'unit',
			unit,
			unitDisplay: 'long',
			// Like all other numbers on the site.
			numberingSystem: 'latn',
			maximumFractionDigits: 0,
			// Not before 1,500: “1 thousand years” is wrong in many languages.
			...(unit === 'year' && count >= 1500 && { notation: 'compact', compactDisplay: 'long' })
		})
			.formatToParts(count)
			.map(({ type, value }) =>
				type === 'unit' && count >= 999_500 ? (OF[locale] ?? '') + value : value
			)
			.join('')
			// A billion is “mil millones” in Spanish, not “1 mil millones”.
			.replace(/^1\s(?=mil\s)/, '')
	);
}
