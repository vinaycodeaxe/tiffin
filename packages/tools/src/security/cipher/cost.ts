import { fold, turkish } from './fold';
import { RANDOM, type Model } from './language';

/**
 * How many bits it takes to write a text down, for somebody who knows a language. Text that people write is cheap, and
 * nonsense is dear. So the shortest way to describe what somebody pasted, as a readable text plus the steps and keys that
 * hid it, is most likely the true one. The numbers for spaces, signs and capitals are rough averages.
 */
type Kind = 'start' | 'letter' | 'space' | 'digit' | 'sign' | 'other';
const AFTER: Record<Kind, Record<Exclude<Kind, 'start'>, number>> = {
	start: { letter: 0.3, space: 6, digit: 4, sign: 5, other: 4 },
	letter: { letter: 0.35, space: 2.4, digit: 7, sign: 4.2, other: 9 },
	space: { letter: 0.2, space: 4, digit: 4, sign: 4.5, other: 8 },
	digit: { letter: 4, space: 1.8, digit: 0.9, sign: 2.5, other: 8 },
	sign: { letter: 1.2, space: 0.8, digit: 4, sign: 3, other: 8 },
	other: { letter: 5, space: 2.5, digit: 5, sign: 4, other: 0.4 }
};
const SCRIPTS = ['Latin', 'Devanagari', 'Arabic', 'Cyrillic', 'Greek', 'Hebrew', 'Han', 'Hiragana', 'Katakana', 'Hangul', 'Bengali', 'Tamil', 'Telugu', 'Gujarati', 'Gurmukhi', 'Kannada', 'Malayalam', 'Thai', 'Braille'].map(
	(name) => [new RegExp(`\\p{Script=${name}}`, 'u'), name === 'Han' ? 10 : 5.2] as const
);
/** What no text contains: control characters, and what's left of broken ones. */
const JUNK = 24;
/** The marked letters of the ten languages. Others are rare in them. */
const MARKED = /[àâäáãąăçćéèêëęğíîïĩıłñńóôöõơśşúùûüũưýźżßœæđ\u1ea0-\u1ef9]/i;

/** A text in parts: its letters, and what everything else in it costs. That's the same in every language. */
export interface Parsed {
	bits: number;
	letters: number[];
	/** The words, and where each of them ends. */
	words: string[];
	ends: number[];
}
export function parse(text: string): Parsed {
	let bits = 0;
	let before: Kind = 'start';
	let script: RegExp | undefined;
	let capital = false;
	const letters: number[] = [];
	const words: string[] = [];
	const ends: number[] = [];
	const endWord = () => {
		const from = ends.at(-1) ?? 0;
		if (letters.length === from) return;
		words.push(String.fromCharCode(...letters.slice(from, from + 40).map((letter) => 97 + letter)));
		ends.push(letters.length);
	};
	const mixed = /\p{Lu}/u.test(text) && /\p{Ll}/u.test(text);
	const short = turkish(text);
	for (const sign of text.replace(/\r\n/g, '\n')) {
		const ascii = sign.charCodeAt(0);
		const latin = (ascii > 64 && ascii < 91) || (ascii > 96 && ascii < 123);
		const plain = latin ? '' : ascii > 127 ? fold(sign, short) : '';
		if (latin || (plain && /^[a-z]+$/.test(plain))) {
			bits += AFTER[before].letter;
			if (latin) letters.push((ascii | 32) - 97);
			else {
				bits += MARKED.test(sign) ? 2 : 10;
				for (const part of plain) letters.push(part.charCodeAt(0) - 97);
			}
			if (mixed) {
				const upper = latin ? ascii < 91 : sign !== sign.toLowerCase();
				if (before !== 'letter') bits += upper ? 2.2 : 0.35;
				else if (upper) bits += capital ? 1.5 : 6;
				else bits += capital ? 0.5 : 0.03;
				capital = upper;
			}
			before = 'letter';
			continue;
		}
		endWord();
		let kind: Exclude<Kind, 'start'> = 'other';
		if (/\s/.test(sign)) {
			kind = 'space';
			bits += sign === ' ' ? 0 : sign === '\n' ? 2 : sign === '\t' ? 6 : 12;
		} else if (ascii > 47 && ascii < 58) {
			kind = 'digit';
			bits += Math.log2(10);
		} else if (ascii > 32 && ascii < 127) {
			kind = 'sign';
			bits += /[.,'"?!:;()-]/.test(sign) ? 3 : 6;
		} else if (/[‘’“”–—…«»¿¡।]/.test(sign)) {
			kind = 'sign';
			bits += 5;
		} else {
			const known = script?.test(sign) ? SCRIPTS.find(([test]) => test === script) : SCRIPTS.find(([test]) => test.test(sign));
			if (known) {
				bits += known[1] + (script === known[0] ? 0 : 8);
				script = known[0];
			} else bits += /\p{M}|\u200c|\u200d/u.test(sign) && script ? 4 : /\p{Extended_Pictographic}|\p{Sc}|\p{Sm}|[°§]/u.test(sign) ? 12 : JUNK;
		}
		bits += AFTER[before][kind];
		before = kind;
	}
	endWord();
	return { bits, letters, words, ends };
}
/** Without a model, all letters are equally likely, as in a random text. A common word is cheaper as a whole. */
export function price({ bits, letters, words, ends }: Parsed, model?: Model): number {
	if (!model) return bits + RANDOM * letters.length;
	const { one, two, three, four } = model;
	let group = 0;
	let at = 0;
	for (const [i, end] of ends.entries()) {
		let spelled = 0;
		for (; at < end; at++) {
			const next = group * 26 + letters[at]!;
			spelled += at > 2 ? four[next]! : (at > 1 ? three : at ? two : one)[next]!;
			group = at > 2 ? next % 17576 : next;
		}
		const whole = model.words.get(words[i]!);
		bits += whole !== undefined && whole < spelled ? whole : spelled;
	}
	return bits;
}
export const textBits = (text: string, model?: Model): number => price(parse(text), model);

const ALPHABETS = (
	[[/^[01]+$/, 2], [/^[.-]+$/, 2], [/^[1-5]+$/, 5], [/^[0-7]+$/, 8], [/^\d+$/, 10], [/^[\da-f]+$|^[\dA-F]+$/, 16], [/^[A-Z2-7=]+$/, 32], [/^[\da-z]+$|^[\dA-Z]+$/, 36], [/^[\w+/=-]+$/, 64], [/^[!-~]+$/, 94]] as const
).map(([test, size]) => [test, Math.log2(size)] as const);

/** Bits for a text that's nothing but random characters of the kinds in it. Spaces cost the same as in a readable text. */
export function randomBits(text: string, plain = textBits(text)): number {
	const signs = text.replace(/\s+/g, '');
	const gaps = text.trim().match(/\s+/g)?.length ?? 0;
	const alphabet = ALPHABETS.find(([test]) => test.test(signs));
	// Each number in a list can be anything up to the largest. So small ones are no sign of a code yet.
	const numbers = /^\s*\d+(?:[\s,;:|/.-]+\d+){2,}\s*$/.test(text) ? text.match(/\d+/g)!.map(Number) : undefined;
	const listed = numbers ? numbers.length * Math.log2(Math.max(...numbers) + 1) + 8 : Infinity;
	return Math.min(plain, listed, (alphabet?.[1] ?? 8) * signs.length + gaps * 2.6);
}
