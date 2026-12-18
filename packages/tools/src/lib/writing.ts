import { ToolError, uiLabel } from '@tiffin/core';
import { findPii } from './pii';
import { segmenter, splitWords } from './text';

export const writingBytes = 64_000;

function graphemes() {
	const seg = segmenter('grapheme');
	if (!seg) throw new ToolError('This browser cannot identify joined characters. Try a newer browser.');
	return seg;
}

interface Repetition {
	phrase: string;
	count: number;
	examples: { before: string; match: string; after: string }[];
}

/** Use original offsets for context, normalising only the comparison keys. */
export function repetitions(text: string, size: number, minimum: number, matchCase: boolean): Repetition[] {
	if (!Number.isInteger(size) || size < 1 || size > 6) throw new ToolError('Choose between one and six words.');
	if (!Number.isInteger(minimum) || minimum < 1 || minimum > 100) throw new ToolError('Use a whole minimum length from 1 to 100.');
	const word = segmenter('word');
	if (!word) throw new ToolError('This browser cannot identify word boundaries. Try a newer browser.');
	const characters = graphemes();
	const words = [];
	for (const part of word.segment(text)) {
		if (!part.isWordLike) continue;
		const { segment, index } = part;
		const key = (matchCase ? segment : segment.toLowerCase()).normalize('NFC');
		let length = 0;
		for (const _ of characters.segment(segment)) length++;
		words.push({ start: index, end: index + segment.length, key, length });
	}
	const found = new Map<string, Repetition>();
	let run = 0;
	for (const [i, last] of words.entries()) {
		if (i && /[^\p{Zs}\t]/u.test(text.slice(words[i - 1]!.end, last.start))) run = 0;
		if (++run < size) continue;
		const from = i + 1 - size;
		const parts = words.slice(from, i + 1);
		if (parts.reduce((n, p) => n + p.length, 0) < minimum) continue;
		const key = parts.map((p) => p.key).join(' ');
		const start = words[from]!.start;
		const match = text.slice(start, last.end);
		let entry = found.get(key);
		if (!entry) {
			entry = { phrase: match, count: 0, examples: [] };
			found.set(key, entry);
		}
		entry.count++;
		if (entry.examples.length < 3) {
			entry.examples.push({
				before: text.slice(words[Math.max(0, from - 4)]!.start, start),
				match,
				after: text.slice(last.end, words[Math.min(words.length - 1, i + 4)]!.end)
			});
		}
	}
	return [...found.values()].filter((entry) => entry.count > 1).sort((a, b) => b.count - a.count);
}

const plain = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
const range = (base: number, count: number) => Array.from({ length: count }, (_, i) => String.fromCodePoint(base + i)).join('');
const math = (letters: number, digits: number) => range(letters, 52) + range(digits, 10);
const alphabets = {
	Bold: math(0x1d400, 0x1d7ce),
	'Sans bold': math(0x1d5d4, 0x1d7ec),
	Monospace: math(0x1d670, 0x1d7f6),
	Circled: range(0x24b6, 52) + '⓪' + range(0x2460, 9),
	Fullwidth: range(0xff21, 26) + range(0xff41, 26) + range(0xff10, 10),
	'Plain text': plain
};
export type Alphabet = keyof typeof alphabets;
export const alphabetNames = Object.keys(alphabets) as Alphabet[];
const letterIndex = new Map<string, number>();
for (const letters of Object.values(alphabets))
	[...letters].forEach((ch, i) => letterIndex.set(ch, i));

/** Only reverse these alphabets. Whole-string NFKC would also change unrelated symbols and ligatures. */
export function styleText(text: string, style: Alphabet) {
	const target = [...alphabets[style]];
	let out = '';
	for (const { segment } of graphemes().segment(text)) {
		const index = letterIndex.get(segment);
		out += index === undefined ? segment : target[index]!;
	}
	return out;
}

export type Spacing = 'keep' | 'compact' | 'spaced';

export function formatCaption(text: string, spacing: Spacing, readable: boolean, dedupe: boolean) {
	const seen = new Set<string>();
	const lines: string[] = [];
	let removed = 0;
	for (const line of text.split(/\r\n?|\n/)) {
		// A tag must start a word, not a URL fragment, colour in a path or a part of an email.
		const next = line.replace(/(?<!\S)#[\p{L}\p{N}][\p{L}\p{M}\p{N}_]*/gu, (tag) => {
			const styled = readable
				? '#' + splitWords(tag).map((part) => part.replace(/^\p{Ll}/u, (c) => c.toUpperCase())).join('')
				: tag;
			const key = styled.normalize('NFC').toLowerCase();
			if (dedupe && seen.has(key)) {
				removed++;
				return '';
			}
			seen.add(key);
			return styled;
		}).trim().replace(/[ \t]+/g, ' ');
		if (next || (spacing === 'keep' && !line.trim())) lines.push(next);
	}
	return { text: lines.join(spacing === 'spaced' ? '\n\n' : '\n').trim(), removed };
}

const sentences = [
	'The river bends around a row of painted houses.',
	'A green door opens onto a quiet courtyard.',
	'Someone has left a basket of oranges by the steps.',
	'Under the fig tree a cat stretches in the sun.',
	'A blue bicycle rings its bell at the corner.',
	'Two sparrows inspect the crumbs on a windowsill.',
	'The breeze carries a faint scent of fresh bread.',
	'Beyond the bridge a little ferry waits for passengers.',
	'Paper boats turn gently in the shallows.',
	'Long shadows draw stripes across the market square.'
].map((sentence) => ({ sentence, length: sentence.split(' ').length }));

const endings = [
	'', 'Listen.', 'Music drifts.', 'The lamps glow.', 'A train passes nearby.',
	'Clouds gather over the hills.', 'The streets fill with soft light.',
	'A small boat returns to the harbour.', 'The bakery closes just as the rain starts.',
	'At the pier a lantern sways in the breeze.'
];

/** Distribute the total evenly and finish each paragraph with a whole sentence. */
export function placeholderCopy(words: number, paragraphs: number) {
	if (!Number.isInteger(words) || words < 1 || words > 3000) throw new ToolError('Choose a whole word count from 1 to 3,000.');
	if (!Number.isInteger(paragraphs) || paragraphs < 1 || paragraphs > 50 || paragraphs > words)
		throw new ToolError('Choose 1 to 50 whole paragraphs, with at least one word each.');
	let index = 0;
	return Array.from({ length: paragraphs }, (_, i) => {
		let left = Math.floor(words / paragraphs) + Number(i < words % paragraphs);
		const lines = [];
		while (left >= endings.length) {
			const { sentence, length } = sentences[index++ % sentences.length]!;
			lines.push(sentence);
			left -= length;
		}
		if (left) lines.push(endings[left]!);
		return lines.join(' ');
	}).join('\n\n');
}

export const noteCategories = [uiLabel('Hashtags'), 'Email addresses', uiLabel('Web links'), 'ISO dates'] as const;
export type NoteCategory = (typeof noteCategories)[number];

function linkKey(value: string) {
	if (!/^https?:\/\/[^/]/i.test(value) || /[@?#\\\p{C}]/u.test(value)) return;
	try {
		const url = new URL(value);
		if (!url.username && !url.password) return url.href;
	} catch (e) {
		if (!(e instanceof TypeError)) throw e;
	}
}

/** Match complete note items only. In particular, never treat URL user info as an email address. */
export function noteList(text: string, categories: NoteCategory[]) {
	const unique = new Map<string, string>();
	let duplicates = 0;
	for (const token of text.matchAll(/\S+/gu)) {
		if (token[0].length > 2048) continue;
		const value = token[0].replace(/^[(<["']+|[)>\].,;:!"']+$/g, '');
		let key: string | undefined;
		if (/^#[\p{L}\p{N}][\p{L}\p{M}\p{N}_]*$/u.test(value) && categories.includes(uiLabel('Hashtags'))) {
			key = value.normalize('NFC').toLowerCase();
		} else if (value.includes('://')) {
			if (categories.includes(uiLabel('Web links'))) key = linkKey(value);
		} else if (value.includes('@') && categories.includes('Email addresses')) {
			if (findPii(value, { emails: true })[0]?.text === value) key = value.toLowerCase();
		} else if (/^\d{4}-\d{2}-\d{2}$/.test(value) && categories.includes('ISO dates')) {
			const date = new Date(value);
			if (Number.isFinite(date.getTime()) && date.toISOString().startsWith(value)) key = value;
		}
		if (!key) continue;
		if (unique.has(key)) duplicates++;
		else unique.set(key, value);
	}
	return { items: [...unique.values()], duplicates };
}
