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
