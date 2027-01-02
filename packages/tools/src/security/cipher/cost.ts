import { fold } from './fold';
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
/** The marked letters of the four languages. Others are rare in them. */
const MARKED = /[àâäáçéèêëíîïñóôöúùûüßœæ]/i;

/** Without a model, all letters are equally likely, as in a random text. */
export function textBits(text: string, model?: Model): number {
	let bits = 0;
	let before: Kind = 'start';
	let group = 0;
	let letters = 0;
	let script: RegExp | undefined;
	let capital = false;
	/** The word so far, and what its letters cost. A common word is cheaper as a whole. */
	let word = '';
	let spelled = 0;
	const endWord = () => {
		const whole = model?.words.get(word);
		if (whole !== undefined && whole < spelled) bits -= spelled - whole;
		word = '';
		spelled = 0;
	};
	const mixed = /\p{Lu}/u.test(text) && /\p{Ll}/u.test(text);
	const letter = (code: number) => {
		const price = !model ? RANDOM : letters > 2 ? model.four[group * 26 + code]! : [model.one, model.two, model.three][letters]![group * 26 + code]!;
		bits += price;
		spelled += price;
		word += String.fromCharCode(97 + code);
		letters++;
		group = (letters > 3 ? (group % 676) * 26 : group * 26) + code;
	};
	for (const sign of text.replace(/\r\n/g, '\n')) {
		const ascii = sign.charCodeAt(0);
		const latin = (ascii > 64 && ascii < 91) || (ascii > 96 && ascii < 123);
		const plain = latin ? '' : ascii > 127 ? fold(sign) : '';
		if (latin || (plain && /^[a-z]+$/.test(plain))) {
			bits += AFTER[before].letter;
			if (latin) letter((ascii | 32) - 97);
			else {
				bits += MARKED.test(sign) ? 2 : 10;
				for (const part of plain) letter(part.charCodeAt(0) - 97);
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
	return bits;
}

const ALPHABETS = (
	[[/^[01]+$/, 2], [/^[.-]+$/, 2], [/^[1-5]+$/, 5], [/^[0-7]+$/, 8], [/^\d+$/, 10], [/^[\da-f]+$|^[\dA-F]+$/, 16], [/^[A-Z2-7=]+$/, 32], [/^[\da-z]+$|^[\dA-Z]+$/, 36], [/^[\w+/=-]+$/, 64], [/^[!-~]+$/, 94]] as const
).map(([test, size]) => [test, Math.log2(size)] as const);

/** Bits for a text that's nothing but random characters of the kinds in it. Spaces cost the same as in a readable text. */
export function randomBits(text: string): number {
	const signs = text.replace(/\s+/g, '');
	const gaps = text.trim().match(/\s+/g)?.length ?? 0;
	const alphabet = ALPHABETS.find(([test]) => test.test(signs));
	return Math.min(textBits(text), (alphabet?.[1] ?? 8) * signs.length + gaps * 2.6);
}
