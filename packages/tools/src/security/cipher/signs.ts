import { DIGITS, LETTERS, MORE_SIGNS, readSignals, SIGNS } from '../../lib/morse';
import { Unreadable } from './bytes';
import { fold } from './fold';

/** Codes that write each letter with other signs, in both directions. */

const signals = [...LETTERS, ...DIGITS, ...SIGNS, ...MORE_SIGNS];
const fromSignal = new Map(signals.map(([character, signal]) => [signal, character]));
const toSignal = new Map(signals);
const words = (text: string) => text.trim().split(/\s+/);

export function fromMorse(text: string): string {
	const read = readSignals(text);
	if (!read.length || /[^\s./|·•∙⋅●*‐-―−_-]/.test(text)) throw new Unreadable();
	return read
		.map((word) =>
			word
				.map((signal) => {
					const character = fromSignal.get(signal);
					if (!character) throw new Unreadable();
					return character;
				})
				.join('')
		)
		.join(' ');
}
export const toMorse = (text: string): string =>
	words(fold(text).toUpperCase())
		.map((word) => Array.from(word, (character) => toSignal.get(character)).filter(Boolean).join(' '))
		.filter(Boolean)
		.join(' / ');

/** Groups are letters with one gap, and words with a slash or a wider gap. Or there's no gap inside a word. */
function groups(text: string, whole: (part: string) => boolean): string[][] {
	const parts = text.trim().split(/\s+/);
	if (parts.every((part) => part === '/' || part === '|' || whole(part)))
		return text
			.trim()
			.split(/\s*[/|\n]\s*|\s{2,}/)
			.map((word) => word.split(' ').filter(Boolean));
	return parts.map((part) => [part]);
}

/** Letters in a square of 5 × 5, where two letters share a field. */
const SQUARE = 'ABCDEFGHIKLMNOPQRSTUVWXYZ';
export function square(key: string): string {
	const letters = fold(key).toUpperCase().replace(/J/g, 'I').replace(/[^A-Z]/g, '');
	return [...new Set(letters + SQUARE)].join('');
}
const inSquare = (text: string) => fold(text).toUpperCase().replace(/J/g, 'I');

export function fromPolybius(text: string, key = ''): string {
	const fields = square(key);
	if (!/^[1-5\s/|]+$/.test(text) || !/[1-5]/.test(text)) throw new Unreadable();
	return groups(text, (part) => part.length === 2)
		.map((word) => {
			const digits = word.join('');
			if (digits.length % 2) throw new Unreadable();
			return digits.replace(/(.)(.)/g, (_, row: string, column: string) => fields[(Number(row) - 1) * 5 + Number(column) - 1]!);
		})
		.join(' ');
}
export function toPolybius(text: string, key = ''): string {
	const fields = square(key);
	return words(inSquare(text).replace(/[^A-Z\s]/g, ''))
		.map((word) => Array.from(word, (letter) => `${Math.floor(fields.indexOf(letter) / 5) + 1}${(fields.indexOf(letter) % 5) + 1}`).join(' '))
		.join(' / ');
}

/** Prisoners' tap code: the same square, but C stands for K, too. */
const TAPS = 'ABCDEFGHIJLMNOPQRSTUVWXYZ';
export function fromTaps(text: string): string {
	const plain = text.replace(/[·•∙⋅●*]/g, '.');
	if (!/^[.\s/|,-]+$/.test(plain) || !plain.includes('.')) throw new Unreadable();
	// Some write both numbers of a letter with a hyphen between them. Any other one is Morse code.
	const pairs = plain.split(/[\s/|,]+/).filter(Boolean);
	if (plain.includes('-') && !pairs.every((pair) => /^\.{1,5}-\.{1,5}$/.test(pair))) throw new Unreadable();
	return plain
		.trim()
		.split(/\s*[/|\n]\s*/)
		.map((word) => {
			const taps = word.match(/\.+/g)?.map((part) => part.length) ?? [];
			if (taps.length % 2 || taps.some((n) => n > 5)) throw new Unreadable();
			return Array.from({ length: taps.length / 2 }, (_, i) => TAPS[(taps[2 * i]! - 1) * 5 + taps[2 * i + 1]! - 1]).join('');
		})
		.filter(Boolean)
		.join(' ');
}
export const toTaps = (text: string): string =>
	words(fold(text).toUpperCase().replace(/K/g, 'C').replace(/[^A-Z\s]/g, ''))
		.map((word) => Array.from(word, (letter) => `${'.'.repeat(Math.floor(TAPS.indexOf(letter) / 5) + 1)} ${'.'.repeat((TAPS.indexOf(letter) % 5) + 1)}`).join('  '))
		.join(' / ');

const RADIO = 'Alfa Bravo Charlie Delta Echo Foxtrot Golf Hotel India Juliett Kilo Lima Mike November Oscar Papa Quebec Romeo Sierra Tango Uniform Victor Whiskey X-ray Yankee Zulu'.split(' ');
const DIGIT_WORDS = 'Zero One Two Three Four Five Six Seven Eight Nine'.split(' ');
const fromSpoken = new Map([
	...RADIO.map((word) => [word.toLowerCase().replace('-', ''), word[0]!] as const),
	...DIGIT_WORDS.map((word, digit) => [word.toLowerCase(), String(digit)] as const),
	...([['alpha', 'A'], ['juliet', 'J'], ['whisky', 'W'], ['niner', '9']] as const)
]);
const toSpoken = new Map([...RADIO.map((word) => [word[0]!, word] as const), ...DIGIT_WORDS.map((word, digit) => [String(digit), word] as const)]);
/** One of these words can stand in any text, but not three in a row. */
export const RADIO_WORDS = new RegExp(`^(?:\\s*(?:x[- ]?ray|${[...fromSpoken.keys()].join('|')})(?![a-z])[\\s,;./|-]*){3,}$`, 'i');
export function fromRadio(text: string): string {
	const read = text
		.replace(/\bx[- ]ray\b/gi, 'xray')
		.trim()
		.split(/\s*[/|\n]\s*|\s{3,}/)
		.map((word) =>
			(word.match(/[^\s,;.-]+/g) ?? [])
				.map((spoken) => {
					const sign = fromSpoken.get(spoken.toLowerCase());
					if (!sign) throw new Unreadable();
					return sign;
				})
				.join('')
		)
		.filter(Boolean)
		.join(' ');
	if (!read) throw new Unreadable();
	return read;
}
export const toRadio = (text: string): string =>
	words(fold(text).toUpperCase())
		.map((word) => Array.from(word, (sign) => toSpoken.get(sign)).filter(Boolean).join(' '))
		.filter(Boolean)
		.join(' / ');

export function fromA1Z26(text: string): string {
	const list = text.trim().replace(/^[[({]|[\])}]$/g, '');
	if (!/^[\d\s,.;:/|_-]+$/.test(list) || !/\d/.test(list)) throw new Unreadable();
	// With a hyphen or a comma between letters, a space is a gap between words.
	const inWords = /\d[-,.;:_]\d/.test(list);
	return list
		.split(inWords ? /[\s/|]+/ : /\s*[/|\n]\s*|\s{2,}/)
		.map((word) =>
			(word.match(/\d+/g) ?? [])
				.map((part) => {
					const place = Number(part);
					if (place < 1 || place > 26) throw new Unreadable();
					return String.fromCharCode(64 + place);
				})
				.join('')
		)
		.filter(Boolean)
		.join(' ');
}
export const toA1Z26 = (text: string): string =>
	words(fold(text).replace(/[^a-z\s]/g, ''))
		.map((word) => Array.from(word, (letter) => letter.charCodeAt(0) - 96).join('-'))
		.join(' ');

/** Bacon's table has 24 letters, as I and J, and U and V, were the same. A later one has all 26. */
export type Bacon = '24' | '26';
const BACON = { 24: 'ABCDEFGHIKLMNOPQRSTUWXYZ', 26: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ' };
export function fromBacon(text: string, table: Bacon, swapped = false): string {
	const two = [...new Set(text.toUpperCase().replace(/[\s/|,.-]/g, ''))].sort();
	if (two.length !== 2) throw new Unreadable();
	const read = (word: string[]) => {
		const signs = word.join('').toUpperCase();
		if (signs.length % 5) throw new Unreadable();
		return signs.replace(/.{5}/g, (five) => {
			const place = Array.from(five).reduce((sum, sign) => sum * 2 + (two.indexOf(sign) ^ (swapped ? 1 : 0)), 0);
			const letter = BACON[table][place];
			if (!letter) throw new Unreadable();
			return letter;
		});
	};
	return groups(text.replace(/[,.-]/g, ' '), (part) => part.length === 5)
		.map(read)
		.join(' ');
}
/** The same hidden in an ordinary text: small letters are A, capitals are B. */
export function fromCases(text: string, table: Bacon, swapped = false): string {
	const letters = text.replace(/[^a-z]/gi, '');
	const signs = letters.slice(0, letters.length - (letters.length % 5)).replace(/./g, (letter) => (letter > 'Z' ? 'A' : 'B'));
	return fromBacon(signs, table, swapped);
}
export const toBacon = (text: string, table: Bacon): string =>
	words(table === '24' ? inSquare(text).replace(/V/g, 'U') : fold(text).toUpperCase())
		.map((word) =>
			Array.from(word.replace(/[^A-Z]/g, ''), (letter) =>
				BACON[table].indexOf(letter).toString(2).padStart(5, '0').replace(/0/g, 'A').replace(/1/g, 'B')
			).join(' ')
		)
		.filter(Boolean)
		.join(' / ');

/** Unified English Braille without contractions. Dots 1 to 6 are the bits of the sign's number. */
const dots = (...list: number[]) => String.fromCharCode(0x2800 + list.reduce((sum, dot) => sum + 2 ** (dot - 1), 0));
const TEN = [[1], [1, 2], [1, 4], [1, 4, 5], [1, 5], [1, 2, 4], [1, 2, 4, 5], [1, 2, 5], [2, 4], [2, 4, 5]];
const BRAILLE = new Map<string, string>([
	...[...'abcdefghij'].map((letter, i) => [letter, dots(...TEN[i]!)] as const),
	...[...'klmnopqrst'].map((letter, i) => [letter, dots(...TEN[i]!, 3)] as const),
	...[...'uvxyz'].map((letter, i) => [letter, dots(...TEN[i]!, 3, 6)] as const),
	['w', dots(2, 4, 5, 6)], [',', dots(2)], [';', dots(2, 3)], [':', dots(2, 5)], ['.', dots(2, 5, 6)], ['!', dots(2, 3, 5)],
	['?', dots(2, 3, 6)], ["'", dots(3)], ['-', dots(3, 6)]
]);
const fromDots = new Map([...BRAILLE].map(([character, sign]) => [sign, character]));
const [CAPITAL, NUMBER, LETTER, QUOTE] = [dots(6), dots(3, 4, 5, 6), dots(5, 6), dots(3, 5, 6)];

export function fromBraille(text: string): string {
	if (!/[\u2801-\u28ff]/.test(text)) throw new Unreadable();
	let out = '';
	let number = false;
	/** One capital, or capitals until the word ends. */
	let capitals = 0;
	for (const sign of text.replace(/\u2800/g, ' ')) {
		if (sign === NUMBER) number = true;
		else if (sign === CAPITAL) capitals++;
		else if (sign === LETTER) number = false;
		else {
			let character = fromDots.get(sign) ?? (sign === QUOTE ? '"' : sign);
			if (/[\u2801-\u28ff]/.test(character)) throw new Unreadable();
			if (character === '?' && !/[\p{L}\d]$/u.test(out)) character = '"';
			if (number && /[a-j]/.test(character)) character = String((character.charCodeAt(0) - 96) % 10);
			else if (!/[,.]/.test(character)) number = false;
			if (capitals) character = character.toUpperCase();
			if (capitals === 1 || /\s/.test(character)) capitals = 0;
			out += character;
		}
	}
	return out;
}
export function toBraille(text: string): string {
	let out = '';
	let number = false;
	const plain = text.replace(/\p{Lu}/gu, (letter) => `\u0001${fold(letter)}`);
	for (const character of fold(plain)) {
		const digit = '1234567890'.indexOf(character);
		if (digit >= 0) {
			out += (number ? '' : NUMBER) + BRAILLE.get('abcdefghij'[digit]!)!;
			number = true;
			continue;
		}
		if (number && /[a-j]/.test(character)) out += LETTER;
		if (!/[,.]/.test(character)) number = false;
		out += character === '\u0001' ? CAPITAL : character === ' ' ? '\u2800' : /\s/.test(character) ? character : (BRAILLE.get(character) ?? '');
	}
	return out;
}
