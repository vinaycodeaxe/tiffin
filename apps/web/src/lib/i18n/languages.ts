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

// No lookbehind in these: every page loads them, and on iOS 15 the whole app would stop there.
const NUMBER = String.raw`\p{Nd}+(?:[.,٫:/]\p{Nd}+)*`;
const SIGN = String.raw`(?:[-−+±~≈#][₹$€£¥]?|[₹$€£¥])`;
const UNIT = String.raw`\s?(?:%|(?:[KMGT]i?B|kB|B|px|pt|r?em|[mck]?m[²³]?|in|m?s|min|h|[kMG]?Hz|dB(?:FS)?|[dp]pi|[DP]PI|fps|BPM|[kM]bps|k?g|°C?)(?:\/\w+)?(?!\w))`;
/** A number with something that belongs to it: 20–50 KB, 10%, 7z, 1e-6, -5, ₹500, #00ff00. */
const AMOUNT = String.raw`${SIGN}?${NUMBER}(?:(?:[–-]${NUMBER})?${UNIT}|[A-Za-z](?:[\w.+-]*\w)?)|${SIGN}${NUMBER}`;
/** A value with all that touches it, and its unit: 45%, -3, /24, 7:32, 12 ms, UTC+05:30, BEGIN:VCARD, </p>. */
const VALUE = String.raw`(?:\w[\w:=+/.–-]*|<\/?|[-−+±~≈#@./₹$€£¥]+)?\{\w+\}(?:[\w:=+/.,%×–-]*\{\w+\})*(?:[%‰٪°+>\w]|×(?!\s?[\p{Nd}{])|[.:/–-](?=\w))*(?:${UNIT})?`;
/** Latin words before it read on into it: HTTP 404, GST 18%. */
const WORDS = String.raw`(?:-{0,2}[A-Za-z][\w.+#-]*\s){0,2}`;
const kept = new RegExp(`${WORDS}(?:${VALUE}|${AMOUNT})`, 'gu');
/** Also in sizes and formulas: 1080 × 1920 px, 25 ÷ 200 × 100. */
const part = `${WORDS}(?:${VALUE}|${AMOUNT}|${NUMBER})`;
const chains = new RegExp(`${part}(?:\\s?[×÷]\\s?${part})*`, 'gu');
const LETTERS = /[\u0590-\u065f\u066e-\u06ef\u06fa-\u08ff\ufb1d-\ufdff\ufe70-\ufefc]/;

/**
 * Invisible marks that keep a part of a text together, whatever the text around it does. It runs from right to left if it has
 * letters that do. The first letter doesn't say that: in Urdu, “Compress PDF” begins with “PDF”.
 */
export function isolate(text: string): string {
	// What only joins it to the text before, such as “ · ”, stays there.
	const at = /^(?:[\s·:,،;—–]*\s)?/.exec(text)![0].length;
	const own = text.slice(at);
	const marked = LETTERS.test(own) ? `\u2067${shield(own)}` : `\u2066${own}`;
	return text.slice(0, at) + (own && `${marked}\u2069`);
}

/**
 * For languages that are read from right to left. Without this, browsers show 1080 × 1920 as 1920 × 1080, report-2.pdf as
 * pdf.2-report and 100 KB as KB 100 there, and a name pulls the number after it to its own side.
 */
export const shield: Fill = (text, put = (part) => part) => {
	// An arrow points to where the text goes on, unless it's between Latin words: Copy → Copy as cURL.
	const flow = text.replace(/→/g, (arrow, at: number) =>
		/[A-Za-z]\s?$/.test(text.slice(Math.max(0, at - 2), at)) &&
		/^\s?[A-Za-z]/.test(text.slice(at + 1, at + 3))
			? arrow
			: '←'
	);
	const shielded = flow.replace(chains, (found, at: number) => {
		if (/^[\p{Nd}.,٫:/]+$/u.test(found)) return found;
		const before = text.slice(Math.max(0, at - 3), at);
		// Marked already, or the end of a name such as smime.p7m.
		if (/\u2066$/.test(before) || (/\w$/.test(before) && !found.includes('{'))) return put(found);
		const own = found.slice(joint(before, found).length);
		const start = found.slice(0, -own.length);
		if (own.includes('×') && !/[×÷]\s?$/.test(before)) return start + isolate(put(own));
		// A formula with words in it reads like the rest of the text.
		return start + own.replace(kept, (one) => isolate(put(one)));
	});
	// Only Latin words around it, such as “ISO 8601 ({zone})”, are one text with it.
	const isLatin = !LETTERS.test(text) && /[A-Za-z]{2}/.test(text.replace(kept, ''));
	return isLatin && shielded !== text ? isolate(put(text)) : shielded;
};

/** A hyphen, slash or point that joins a number to the word before it. After the Arabic “and”, it's a sign. */
function joint(before: string, found: string): string {
	if (/[+−-]$/.test(before)) return /^[^\p{Nd}\w{]*/u.exec(found)![0];
	const word = /[\p{L}\p{M}]$/u.test(before) && !/(?:^|\s)و$/.test(before);
	return word ? /^[-–−/.@]*/.exec(found)![0] : '';
}

/** Without invisible marks, for what leaves the page: copies, titles, and names and texts in files. */
export const plain = (text: string) =>
	text.replace(/[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '');
