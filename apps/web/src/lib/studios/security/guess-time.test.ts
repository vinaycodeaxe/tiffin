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
	// Exactly one of them: “1 mil años” would be wrong.
	const ones = (locale: string) =>
		[1200, 1.2e6, 1.2e9].map((years) => timeText(years * year, locale).replace(/\s/g, ' '));
	expect(ones('es')).toEqual(['1200 años', '1 millón de años', 'mil millones de años']);
	expect(ones('pt-BR')).toEqual(['1.200 anos', '1 milhão de anos', '1 bilhão de anos']);
	expect(ones('fr')).toEqual(['1 200 ans', '1 million d’ans', '1 milliard d’ans']);
	expect(ones('de')).toEqual(['1.200 Jahre', '1 Million Jahre', '1 Milliarde Jahre']);
	for (const locale of ['fa', 'ar', 'bn']) {
		expect(shown(locale), locale).toMatch(/ 22 .* 45 /);
		expect(shown(locale).replace(/[0-9]/g, ''), locale).not.toMatch(/\p{Nd}/u);
	}
});
