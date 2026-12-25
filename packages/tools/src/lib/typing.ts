/**
 * Typing test scoring. Typed words are matched to the passage in order, allowing for missed and extra ones, and each
 * pair is then compared by the letters a reader sees: in Hindi, क्षि is one letter, however many keys it took.
 */
import { PASSAGES, type PassageLanguage } from './typing-passages';
import { graphemes } from './wrap';

export const MAX_PASSAGE = 10_000;
/** Key presses in a standard word, for words per minute. */
export const STANDARD_WORD = 5;

/** What a keyboard can produce for the same text: straight quotes, plain dashes, single spaces, no invisible joiners. */
export function typeable(text: string): string {
	return text
		.normalize('NFC')
		.replace(/[\u200b-\u200d\u2060\ufeff\u00ad]/g, '')
		.replace(/[\u2018\u2019\u201b\u2032]/g, "'")
		.replace(/[\u201c\u201d\u201f\u2033]/g, '"')
		.replace(/[\u2010-\u2015\u2212]/g, '-')
		.replace(/\u2026/g, '...')
		.replace(/\s+/g, ' ')
		.trim();
}

/**
 * The visible letters of a word. The dot under क ख ग ज फ is often left out in print and on keyboards, so it's
 * optional; ड़ and ढ़ are letters of their own.
 */
const letters = (word: string) => graphemes(word.replace(/([कखगजफ])\u093c/g, '$1'));

export const passageWords = (text: string) => typeable(text).split(' ').filter(Boolean);

function distance(a: string[], b: string[]): number {
	let row = Array.from({ length: b.length + 1 }, (_, j) => j);
	for (let i = 1; i <= a.length; i++) {
		const next = [i];
		for (let j = 1; j <= b.length; j++)
			next[j] = Math.min(row[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1), row[j]! + 1, next[j - 1]! + 1);
		row = next;
	}
	return row[b.length]!;
}

export type Slip = { kind: 'changed' | 'missed' | 'extra'; expected: string; typed: string };

export interface Reading {
	/** The passage words reached so far. */
	marks: ('right' | 'wrong' | 'missed')[];
	/** Index of the passage word being typed. It stays put until a space moves on from it. */
	at: number;
	/** The word being typed has a letter out of place. */
	astray: boolean;
	slips: Slip[];
	/** Matching visible letters, out of all those compared. */
	right: number;
	compared: number;
	/** Characters typed, including one space between words. */
	presses: number;
	/** The passage has been typed to the end. A slip in its last word can still be corrected. */
	complete: boolean;
}

// Skipping or adding a word costs slightly more than typing the wrong one, so a slip on the first letter of a word
// doesn't move the place to a later word that happens to start with it.
const FULL = 100;
const SKIP = 110;

interface Typed {
	word: string;
	letters: string[];
}

/** Follows one attempt at a passage. Earlier words are kept, so each key only re-reads the word being typed. */
export class TypingMatch {
	private readonly target: string[][];
	private typed: Typed[] = [];
	/** rows[i][j]: the cost of matching the first i typed words to the first j passage words. */
	private rows: Uint32Array[];

	constructor(readonly words: string[]) {
		this.target = words.map(letters);
		this.rows = [Uint32Array.from({ length: words.length + 1 }, (_, j) => j * SKIP)];
	}

	private cost({ word, letters: typed }: Typed, j: number, open: boolean): number {
		const all = this.target[j]!;
		// A word still being typed is only compared as far as it goes. In Hindi that can be part of a letter.
		if (open && this.words[j]!.startsWith(word)) return 0;
		const target = open && typed.length < all.length ? all.slice(0, typed.length) : all;
		if (typed.length === target.length && typed.every((ch, k) => ch === target[k])) return 0;
		return Math.max(1, Math.round((FULL * distance(typed, target)) / Math.max(typed.length, target.length)));
	}

	private next(row: Uint32Array, typed: Typed, open: boolean): Uint32Array {
		const out = new Uint32Array(row.length);
		out[0] = row[0]! + SKIP;
		for (let j = 1; j < row.length; j++)
			out[j] = Math.min(row[j - 1]! + this.cost(typed, j - 1, open), row[j]! + SKIP, out[j - 1]! + SKIP);
		return out;
	}

	read(text: string): Reading {
		const body = typeable(text);
		const list = body ? body.split(' ') : [];
		const spaced = /\s$/.test(text) && list.length > 0;
		const open = !spaced && list.length > 0;
		const done = open ? list.slice(0, -1) : list;

		let same = 0;
		while (same < done.length && same < this.typed.length && this.typed[same]!.word === done[same]) same++;
		this.typed.length = same;
		this.rows.length = same + 1;
		for (const word of done.slice(same)) {
			const typed = { word, letters: letters(word) };
			this.rows.push(this.next(this.rows.at(-1)!, typed, false));
			this.typed.push(typed);
		}
		const current = open ? { word: list.at(-1)!, letters: letters(list.at(-1)!) } : null;
		const typed = current ? [...this.typed, current] : this.typed;
		const rows = current ? [...this.rows, this.next(this.rows.at(-1)!, current, true)] : this.rows;

		// The rest of the passage hasn't been reached yet, so it isn't counted as missed.
		const last = rows.at(-1)!;
		let j = 0;
		for (let k = 1; k < last.length; k++) if (last[k]! <= last[j]!) j = k;
		const reached = j;

		const marks: Reading['marks'] = [];
		const slips: Slip[] = [];
		let right = 0;
		let compared = 0;
		let unfinished = false;
		let onWord = false;
		let astray = false;
		for (let i = typed.length; i || j;) {
			const word = typed[i - 1];
			const isOpen = !!current && i === typed.length;
			const here = rows[i]![j]!;
			if (i && j && here === rows[i - 1]![j - 1]! + this.cost(word!, j - 1, isOpen)) {
				const all = this.target[j - 1]!;
				const short = isOpen && word!.letters.length < all.length;
				const target = short ? all.slice(0, word!.letters.length) : all;
				let wrong = distance(word!.letters, target);
				let size = Math.max(word!.letters.length, target.length);
				// Its last letter can be half typed, like क on the way to क्षि. That's neither right nor wrong yet.
				const half = isOpen && wrong > 0 && this.words[j - 1]!.startsWith(word!.word);
				if (half) {
					wrong = 0;
					size--;
				}
				right += size - wrong;
				compared += size;
				if (isOpen) {
					onWord = true;
					astray = wrong > 0;
				}
				// The word cut off by the end of the time isn't a mistake; what was typed of it still counts.
				if (short || half) unfinished = true;
				else {
					marks.unshift(wrong ? 'wrong' : 'right');
					if (wrong) slips.unshift({ kind: 'changed', expected: this.words[j - 1]!, typed: word!.word });
				}
				i--;
				j--;
			} else if (j && here === rows[i]![j - 1]! + SKIP) {
				marks.unshift('missed');
				slips.unshift({ kind: 'missed', expected: this.words[j - 1]!, typed: '' });
				compared += this.target[j - 1]!.length;
				j--;
			} else {
				slips.unshift({ kind: 'extra', expected: '', typed: word!.word });
				compared += word!.letters.length;
				i--;
			}
		}
		return {
			marks, slips, right, compared, astray,
			at: onWord ? reached - 1 : reached,
			presses: [...body].length + (spaced ? 1 : 0),
			complete: reached === this.words.length && reached > 0 && !unfinished && !astray
		};
	}
}

export interface TypingResult {
	minutes: number;
	/** Words per minute. */
	gross: number;
	net: number;
	/** Percent of visible letters; null when nothing was typed. */
	accuracy: number | null;
	/** Key presses per hour. */
	hourly: number;
}

/** Speed for a stretch of time in milliseconds. A wrong, missed or extra word each takes off one word. */
export function typingResult(reading: Reading, elapsed: number): TypingResult {
	const minutes = Math.max(1000, elapsed) / 60_000;
	const gross = reading.presses / STANDARD_WORD / minutes;
	return {
		minutes, gross,
		net: Math.max(0, gross - reading.slips.length / minutes),
		accuracy: reading.compared ? (100 * reading.right) / reading.compared : null,
		hourly: (reading.presses / minutes) * 60
	};
}

/** The chosen passage, followed by others in the same language until there's enough to type for the time. */
export function practiceText(language: PassageLanguage, first: number, minutes: number): string {
	const list = PASSAGES[language];
	const parts: string[] = [];
	let words = 0;
	for (let i = 0; i < list.length && (!i || words < minutes * 90); i++) {
		const { text } = list[(first + i) % list.length]!;
		parts.push(text);
		words += text.split(' ').length;
	}
	return parts.join(' ');
}
