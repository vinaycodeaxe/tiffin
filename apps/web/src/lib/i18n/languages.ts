import type { Fill } from '@tiffin/core';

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

/**
 * For Intl: numbers and dates as the page's language writes them, in the reader's region if the browser names one. The digits
 * are always 0 to 9, as in everything else on the page. Persian, Bengali and some regions have their own.
 */
export function intlLocale(lang: Locale, own: readonly string[] = []): string {
	const tag = own.find((tag) => new RegExp(`^${lang}(-\\w+)*$`).test(tag)) ?? lang;
	const calendar = lang === 'fa' ? 'persian' : 'gregory';
	return new Intl.Locale(tag, { calendar, numberingSystem: 'latn' }).toString();
}

const NUMBER = String.raw`\p{Nd}+(?:[.,٫]\p{Nd}+)*`;
/** A value with all that touches it: 45%, -3, /24, ₹500, 7:32, UTC+05:30, BEGIN:VCARD, </p>. */
const VALUE = String.raw`(?:\w[\w:=+/.–-]*|<\/?|[-−+±~≈#@./₹$€£¥]+)?\{\w+\}(?:[\w:=+/.,%×–-]*\{\w+\})*(?:[%‰٪°+>\w]|×(?!\s?[\p{Nd}{])|[.:/–-](?=\w))*`;
// No lookbehind in these: every page loads them, and on iOS 15 the whole app would stop there.
const values = new RegExp(VALUE, 'gu');
const chains = (part: string) => new RegExp(`(?:${part})(?:\\s?[×÷]\\s?(?:${part}))*`, 'gu');
const numbers = chains(NUMBER);
const parts = chains(`${VALUE}|${NUMBER}`);
const LETTERS = /[\u0590-\u065f\u066e-\u06ef\u06fa-\u08ff\ufb1d-\ufdff\ufe70-\ufefc]/;

/**
 * Invisible marks that keep a part of a text together, whatever the text around it does. It runs from right to left if it has
 * letters that do. The first letter doesn't say that: in Urdu, “Compress PDF” begins with “PDF”.
 */
function isolate(text: string): string {
	// What only joins it to the text before, such as “ · ”, stays there.
	const at = /^(?:[\s·:,،;—–]*\s)?/.exec(text)![0].length;
	const own = text.slice(at);
	const marked = LETTERS.test(own) ? `\u2067${shield(own)}` : `\u2066${own}`;
	return text.slice(0, at) + (own && `${marked}\u2069`);
}

/**
 * For languages that are read from right to left. Without this, browsers show 1080 × 1920 as 1920 × 1080 and report-2.pdf as
 * pdf.2-report there, and a name pulls the number after it to its own side.
 */
export const shield: Fill = (text, put) =>
	text.replace(put ? parts : numbers, (found, at: number) => {
		const before = text.slice(0, at);
		// Right after a word, a hyphen or a slash belongs to that word.
		const joint = LETTERS.test(before.slice(-1)) ? /^[^\p{Nd}\w{]*/u.exec(found)![0] : '';
		const part = found.slice(joint.length);
		const sizes = part.includes('×') && !/[×÷]\s?$/.test(before);
		if (sizes) return joint + isolate(put?.(part) ?? part);
		// A formula with words in it reads like the rest of the text, and so does a number.
		return put ? joint + part.replace(values, (value) => isolate(put(value))) : found;
	});

/** Without invisible marks, for what leaves the page: copies, titles, and names and texts in files. */
export const plain = (text: string) =>
	text.replace(/[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '');
