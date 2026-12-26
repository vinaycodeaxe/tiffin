/** What the resume and biodata makers share: paper, colours, languages and links in the text. */
import type { Script } from './fonts';
import type { Span } from './typeset';
import { tidy } from './work-file';
import { graphemes } from './wrap';

export const documentPapers = {
	a4: { label: 'A4', width: 595.28, height: 841.89 },
	letter: { label: 'US Letter', width: 612, height: 792 }
} as const;
export type DocumentPaper = keyof typeof documentPapers;

/** Dark enough to read on white, on a tint of the same colour and in a black-and-white print (document-text.test.ts). */
export const documentColours = [
	{ id: 'black', label: 'Black', value: '#22272e' },
	{ id: 'blue', label: 'Blue', value: '#1f4e86' },
	{ id: 'green', label: 'Green', value: '#1f5f43' },
	{ id: 'red', label: 'Red', value: '#8f2430' },
	{ id: 'purple', label: 'Purple', value: '#56387f' },
	{ id: 'brown', label: 'Brown', value: '#72451c' }
] as const;
export type DocumentColour = (typeof documentColours)[number]['id'];
export const colourIds = documentColours.map((c) => c.id);
export const colourOf = (id: DocumentColour) => documentColours.find((c) => c.id === id)!.value;

export const INK = '#1c2026';
export const SOFT = '#4b525d';

/** A colour mixed with white. 0 is white, 1 is the colour. */
export function tint(colour: string, strength: number): string {
	const n = parseInt(colour.slice(1), 16);
	return `#${[n >> 16, (n >> 8) & 255, n & 255].map((c) => Math.round(255 - (255 - c) * strength).toString(16).padStart(2, '0')).join('')}`;
}

/** The languages a document can be in, by their own names: those whose letters the fonts have. */
export const documentLanguages: Record<string, { name: string; script: Script }> = {
	en: { name: 'English', script: 'latin' },
	hi: { name: 'हिन्दी', script: 'devanagari' },
	es: { name: 'Español', script: 'latin' },
	fr: { name: 'Français', script: 'latin' },
	de: { name: 'Deutsch', script: 'latin' },
	'pt-BR': { name: 'Português (Brasil)', script: 'latin' },
	ru: { name: 'Русский', script: 'latin' },
	te: { name: 'తెలుగు', script: 'telugu' },
	ta: { name: 'தமிழ்', script: 'tamil' },
	pl: { name: 'Polski', script: 'latin' },
	nl: { name: 'Nederlands', script: 'latin' },
	kn: { name: 'ಕನ್ನಡ', script: 'kannada' },
	vi: { name: 'Tiếng Việt', script: 'latin' },
	id: { name: 'Bahasa Indonesia', script: 'latin' },
	bn: { name: 'বাংলা', script: 'bengali' },
	tr: { name: 'Türkçe', script: 'latin' },
	el: { name: 'Ελληνικά', script: 'latin' }
};

/** A language with the region that Word's spelling check goes by: the reader's own where they have one, or the usual one. */
export function withRegion(language: string, own: readonly string[] = []): string {
	if (language.includes('-')) return language;
	const { region } = new Intl.Locale(own.find((tag) => tag.startsWith(`${language}-`)) ?? language).maximize();
	return region ? `${language}-${region}` : language;
}

/** Cleans what was typed: one space between words, and without the characters that can't be printed. */
export function cleaner(lost: ReadonlySet<string> = new Set()) {
	/** What's left of a letter with its marks. An emoji takes its joiners along. */
	const rest = (letter: string) => {
		const kept = [...letter].filter((ch) => !lost.has(ch));
		if (kept.length === [...letter].length) return letter;
		return lost.has([...letter][0]!) ? '' : kept.join('').replace(/[\ufe00-\ufe0f]/g, '');
	};
	const clean = (text: string) => {
		const all = tidy(text);
		return (lost.size ? graphemes(all).map(rest).join('') : all).replace(/ {2,}/g, ' ');
	};
	return {
		/** Text for one line. */
		line: (text: string) => clean(text).replace(/\s*\n\s*/g, ' ').trim(),
		/** Lines with something in them. */
		lines: (text: string) => clean(text).split('\n').map((line) => line.trim()).filter(Boolean)
	};
}
export type Cleaner = ReturnType<typeof cleaner>;

/** Where text leads that is a web or email address or a phone number, and nothing for any other. */
export function linkFor(text: string): string | undefined {
	const word = text.trim();
	if (/^[^\s@<>":/\\]+@[^\s@<>":/\\]+\.[\p{L}\p{M}\p{N}-]{2,}$/u.test(word)) return `mailto:${encodeURI(word)}`;
	if (/^\+?[\d\s().-]{6,24}$/.test(word) && (word.match(/\d/g) ?? []).length >= 6) return `tel:${word.replace(/[^\d+]/g, '')}`;
	return webAddress(word);
}

/** A web address with or without its https://. Other schemes, such as javascript:, stay plain text. */
export function webAddress(text: string): string | undefined {
	const word = text.trim();
	if (/\s/.test(word) || (!/^https?:\/\//i.test(word) && !/^[\p{L}\p{N}-]+(\.[\p{L}\p{N}-]+)*\.\p{L}{2,}(?:[/?#]\S*)?$/u.test(word))) return undefined;
	try {
		const url = new URL(/^https?:/i.test(word) ? word : `https://${word}`);
		return url.hostname.includes('.') && !url.username && !url.password ? url.href : undefined;
	} catch {
		return undefined;
	}
}

/** An address as it's best read in print. */
export const shortAddress = (text: string) => text.trim().replace(/^https?:\/\//i, '').replace(/^www\./i, '').replace(/\/$/, '');

/** Text whose full web and email addresses are links. */
export function linked(text: string): Span[] {
	const out: Span[] = [];
	let at = 0;
	for (const match of text.matchAll(/https?:\/\/\S+|www\.\S+|[^\s@<>"(]+@[^\s@<>"]+\.[^\s@<>"]{2,}/gi)) {
		const word = match[0].replace(/[).,;:!?\]'”’।॥]+$/, '');
		const href = word.includes('@') && !/^https?:|^www\./i.test(word) ? linkFor(word) : webAddress(word);
		if (!href) continue;
		if (match.index > at) out.push({ text: text.slice(at, match.index) });
		out.push({ text: word, href });
		at = match.index + word.length;
	}
	if (at < text.length) out.push({ text: text.slice(at) });
	return out;
}

/** One of a list, with the number it was typed with. */
export interface Point {
	text: string;
	number?: string;
}
/** Text that a list of points or a few paragraphs is made of. */
export type Prose = { kind: 'text'; text: string } | { kind: 'points'; items: Point[] };

const BULLET = /^[-*•‣◦▪–]\s+/;
const NUMBER = /^(\d{1,2})[.)]\s+/;

/** Lines typed with a dash in front, or with numbers that count up, become a list. With `points`, so do several lines without. */
export function prose(lines: string[], points: boolean): Prose[] {
	// A number that doesn't count is part of the text, as in “3. Platz” or “15. August”.
	const numbers = lines.flatMap((line, i) => (NUMBER.test(line) ? [{ i, n: Number(NUMBER.exec(line)![1]) }] : []));
	const counting = new Set(numbers.filter(({ n }, k) => numbers[k - 1]?.n === n - 1 || numbers[k + 1]?.n === n + 1).map(({ i }) => i));
	const marked = counting.size > 0 || lines.some((line) => BULLET.test(line));
	const out: Prose[] = [];
	for (const [i, line] of lines.entries()) {
		const number = counting.has(i) ? NUMBER.exec(line)![0].trim() : undefined;
		if (!number && !(marked ? BULLET.test(line) : points && lines.length > 1)) {
			out.push({ kind: 'text', text: line });
			continue;
		}
		const item: Point = number ? { text: line.replace(NUMBER, ''), number } : { text: line.replace(BULLET, '') };
		const last = out.at(-1);
		if (last?.kind === 'points') last.items.push(item);
		else out.push({ kind: 'points', items: [item] });
	}
	return out;
}
