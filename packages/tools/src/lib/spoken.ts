/**
 * The languages that Whisper writes down well enough, by its codes, with its names for them. Each is under the smallest
 * model that gets at least two thirds of the words right in OpenAI's own tests (table 13 in arxiv.org/abs/2212.04356), or
 * under the best one, which gets at least half of them right, and 40% in the last ones. In the 49 others that it knows,
 * most words come out wrong or in the wrong letters.
 */
export const SPOKEN = {
	tiny: { en: 'English', es: 'Spanish', pt: 'Portuguese', de: 'German', it: 'Italian', ru: 'Russian' },
	base: { ja: 'Japanese', tr: 'Turkish', ko: 'Korean', fr: 'French', ca: 'Catalan', pl: 'Polish', nl: 'Dutch', id: 'Indonesian' },
	small: {
		zh: 'Chinese', ar: 'Arabic', sv: 'Swedish', fi: 'Finnish', vi: 'Vietnamese', uk: 'Ukrainian', ms: 'Malay', no: 'Norwegian', th: 'Thai',
		gl: 'Galician', tl: 'Tagalog', hi: 'Hindi', ur: 'Urdu', ta: 'Tamil', mr: 'Marathi', he: 'Hebrew', el: 'Greek', cs: 'Czech', ro: 'Romanian',
		da: 'Danish', hu: 'Hungarian', hr: 'Croatian', bg: 'Bulgarian', sk: 'Slovak', sl: 'Slovenian', sr: 'Serbian', bs: 'Bosnian',
		mk: 'Macedonian', az: 'Azerbaijani', et: 'Estonian', lv: 'Latvian', lt: 'Lithuanian', fa: 'Persian', cy: 'Welsh', mi: 'Maori', af: 'Afrikaans'
	}
};

/** The speech models, from the quickest to the best. */
export type Level = keyof typeof SPOKEN;
export const LEVELS = Object.keys(SPOKEN) as Level[];

export interface Spoken {
	code: string;
	name: string;
	/** The least that writes it well enough. */
	level: Level;
}
/** In alphabetical order. */
export const LANGUAGES: Spoken[] = LEVELS.flatMap((level) => Object.entries(SPOKEN[level]).map(([code, name]) => ({ code, name, level }))).sort((a, b) => (a.name < b.name ? -1 : 1));
