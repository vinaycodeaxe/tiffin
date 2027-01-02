import { expect, it } from 'vitest';
import { timeText } from './guess-time';

it('writes times with the plurals of each language, and always with the same digits', () => {
	const year = 31_557_600;
	const shown = (locale: string) =>
		[120, 5 * 3600, 22 * 86_400, 45 * year, 23_000 * year, 4.2e6 * year]
			.map((sec) => timeText(sec, locale).replace(/\s/g, ' '))
			.join(', ');
	expect(shown('en')).toBe(
		'2 minutes, 5 hours, 22 days, 45 years, 23 thousand years, 4 million years'
	);
	expect(shown('pl')).toBe('2 minuty, 5 godzin, 22 dni, 45 lat, 23 tysiące lat, 4 miliony lat');
	expect(shown('es')).toBe('2 minutos, 5 horas, 22 días, 45 años, 23 mil años, 4 millones de años');
	expect(shown('fr')).toMatch(/23 mille ans, 4 millions d’ans$/);
	for (const locale of ['fa', 'ar', 'bn']) {
		expect(shown(locale), locale).toMatch(/ 22 .* 45 /);
		expect(shown(locale).replace(/[0-9]/g, ''), locale).not.toMatch(/\p{Nd}/u);
	}
});
