export const languages = {
	en: 'English',
	'zh-CN': '简体中文',
	ja: '日本語',
	es: 'Español',
	fr: 'Français',
	de: 'Deutsch',
	hi: 'हिन्दी',
	'pt-BR': 'Português (Brasil)',
	ru: 'Русский',
	te: 'తెలుగు',
	ta: 'தமிழ்',
	pl: 'Polski',
	nl: 'Nederlands',
	kn: 'ಕನ್ನಡ',
	vi: 'Tiếng Việt',
	id: 'Bahasa Indonesia',
	ur: 'اردو',
	ko: '한국어',
	bn: 'বাংলা',
	tr: 'Türkçe',
	el: 'Ελληνικά',
	ar: 'العربية',
	fa: 'فارسی'
} as const;

export type Locale = keyof typeof languages;

export function isLocale(value: unknown): value is Locale {
	return typeof value === 'string' && Object.hasOwn(languages, value);
}

export const locales = Object.keys(languages).filter(isLocale);
export const direction = (lang: Locale) =>
	lang === 'ar' || lang === 'fa' || lang === 'ur' ? 'rtl' : 'ltr';

/** Keeps what it's around from left to right, whatever the text around it does. */
export const isolate = (text: string) => `\u2066${text}\u2069`;

const CHAIN = /\p{Nd}+(?:[.,٫]\p{Nd}+)*(?:\s?[×÷]\s?\p{Nd}+(?:[.,٫]\p{Nd}+)*)+/gu;

/** For languages that are read from right to left, where browsers would put the height of 1080 × 1920 first. */
export const keepSizes = (text: string) =>
	text.replace(CHAIN, (chain, at: number) =>
		// A formula that also has words in it reads like the rest of the text.
		chain.includes('×') && !/[×÷]\s?$/.test(text.slice(0, at)) ? isolate(chain) : chain
	);
