import { uiLabel } from '@tiffin/core';
import { htmlDecode } from '../../lib/codec';
import * as code from './bytes';
import * as classic from './classic';
import * as signs from './signs';

/** Every way to hide or write a text that the cipher decoder knows, in both directions. */
export type Value = string | Uint8Array;
export type Settings = Record<string, string | number | boolean>;
export interface Step {
	id: string;
	settings: Settings;
}

/** What a setting is called: a text in the visitor's language, or a letter in a formula. */
/** `way` is there when only one direction needs it. */
export type Setting = { id: string; way?: 'encode' | 'decode' } & ({ label: string; name?: undefined } | { name: string; label?: undefined }) & (
	| { kind: 'number'; start: number; min: number; max: number }
	| { kind: 'key'; start: string }
	| { kind: 'switch'; start: boolean }
	/** An option is a text in the visitor's language (`label`), or a name that's the same everywhere. */
	| { kind: 'choice'; start: string; options: { value: string; name?: string; label?: string }[] }
	/** What stands for each letter from A to Z. */
	| { kind: 'alphabet'; start: string }
);

export interface Method {
	id: string;
	/** Translated, or a name that's the same in every language. */
	title?: string;
	name?: string;
	group: 'cipher' | 'code' | 'base';
	/** How it works, for somebody who has never heard of it. */
	body: string;
	settings?: Setting[];
	decode: (value: Value, settings: Settings) => Value;
	encode: (value: Value, settings: Settings) => Value;
}

const strict = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
/** Bytes as text, or null if they aren't any. */
export function readable(value: Value): string | null {
	if (typeof value === 'string') return value;
	try {
		const text = strict.decode(value);
		return /[\0-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(text) ? null : text;
	} catch {
		return null;
	}
}
export const asText = (value: Value): string => (typeof value === 'string' ? value : (readable(value) ?? new TextDecoder('latin1').decode(value)));
export const asBytes = (value: Value): Uint8Array => (typeof value === 'string' ? new TextEncoder().encode(value) : value);

const str = (settings: Settings, id: string) => String(settings[id] ?? '');
const num = (settings: Settings, id: string) => Math.trunc(Number(settings[id]) || 0);

type TextWay = (text: string, settings: Settings) => Value;
/** A method between texts, and one between a text and bytes. */
const texts = (decode: TextWay, encode: TextWay): Pick<Method, 'decode' | 'encode'> => ({
	decode: (value, settings) => decode(asText(value), settings),
	encode: (value, settings) => encode(asText(value), settings)
});
const bytes = (decode: TextWay, encode: (bytes: Uint8Array, settings: Settings) => string): Pick<Method, 'decode' | 'encode'> => ({
	decode: (value, settings) => decode(asText(value), settings),
	encode: (value, settings) => encode(asBytes(value), settings)
});
/** Ciphers for letters change those with marks first, or they'd stay readable. */
const letters = (decode: TextWay, encode: TextWay) => texts(decode, (text, settings) => encode(classic.plainLetters(text), settings));

const key: Setting = { id: 'key', label: uiLabel('Cipher key'), kind: 'key', start: 'TEA' };
const whole: Setting = { id: 'whole', label: uiLabel('Spaces and signs move, too'), kind: 'switch', start: true };
const NUMBERS = uiLabel('A computer keeps each character as a number: a capital A is 65. Here the numbers are only written down in another way.');
const BASES = uiLabel('It writes any data with a few ordinary characters, so that it fits into an email or a web address. There’s no key, so it hides nothing.');
const ESCAPES = uiLabel('Characters that could cause trouble in a web address, a page or an email are written with harmless ones. There’s no key, so it hides nothing.');

function xorKey(settings: Settings): Uint8Array {
	const text = str(settings, 'key');
	const key = settings.hex ? code.fromNumbers(text, 16) : asBytes(text);
	return asBytes(key);
}

const numbers = (id: string, title: string, base: 2 | 8 | 10 | 16): Method => ({
	id,
	title,
	group: 'base',
	body: NUMBERS,
	...bytes(
		(text) => code.fromNumbers(text, base),
		(data) => code.toNumbers(data, base)
	)
});
const based = (id: string, name: string, decode: (text: string) => Uint8Array, encode: (bytes: Uint8Array) => string): Method => ({
	id,
	name,
	group: 'base',
	body: BASES,
	...bytes(decode, encode)
});

export const methods: Method[] = [
	{
		id: 'caesar',
		title: uiLabel('Caesar cipher'),
		group: 'cipher',
		body: uiLabel('Every letter moves the same number of places along the alphabet: with 3 places, A becomes D. There are only 25 ways to do that, so you can try them all. With 13 places it’s called ROT13, and doing it twice gives the text back.'),
		settings: [{ id: 'places', label: uiLabel('Places to shift'), kind: 'number', start: 3, min: 1, max: 25 }],
		...letters(
			(text, s) => classic.caesar(text, -num(s, 'places')),
			(text, s) => classic.caesar(text, num(s, 'places'))
		)
	},
	{
		id: 'rot47',
		name: 'ROT47',
		group: 'cipher',
		body: uiLabel('Like ROT13, but digits and signs take part, too: each of the 94 visible ASCII characters moves 47 places. Doing it twice gives the text back.'),
		...texts(classic.rot47, classic.rot47)
	},
	{
		id: 'atbash',
		name: 'Atbash',
		group: 'cipher',
		body: uiLabel('The alphabet is turned around: A becomes Z, and B becomes Y. There’s no key, so everybody who knows the method can read it.'),
		...letters(classic.atbash, classic.atbash)
	},
	{
		id: 'affine',
		title: uiLabel('Affine cipher'),
		group: 'cipher',
		body: uiLabel('Each letter is a number from 0 to 25. It’s multiplied by a, then b is added, and after 25 it begins at 0 again. That makes 312 keys.'),
		settings: [
			{ id: 'a', name: 'a', kind: 'choice', start: '5', options: classic.FACTORS.map((a) => ({ value: String(a), name: String(a) })) },
			{ id: 'b', name: 'b', kind: 'number', start: 8, min: 0, max: 25 }
		],
		...letters(
			(text, s) => classic.fromAffine(text, num(s, 'a'), num(s, 'b')),
			(text, s) => classic.toAffine(text, num(s, 'a'), num(s, 'b'))
		)
	},
	{
		id: 'substitution',
		title: uiLabel('Simple substitution'),
		group: 'cipher',
		body: uiLabel('Every letter stands for another one, in no order. There are more keys than anybody could try. But the most common letters of a language stay the most common ones, and from about 100 letters on that’s usually enough to find the key.'),
		settings: [{ id: 'alphabet', label: uiLabel('Cipher key'), kind: 'alphabet', start: 'QWERTYUIOPASDFGHJKLZXCVBNM' }],
		...letters(
			(text, s) => classic.fromSubstitution(text, str(s, 'alphabet')),
			(text, s) => classic.toSubstitution(text, str(s, 'alphabet'))
		)
	},
	{
		id: 'vigenere',
		title: uiLabel('Vigenère cipher'),
		group: 'cipher',
		body: uiLabel('Each letter of a key word says how many places one letter of the text moves. Then the key word begins again. So the same letter becomes different ones. In a long text, patterns repeat at the length of the key word, and that helps to find it.'),
		settings: [key],
		...letters(
			(text, s) => classic.fromVigenere(text, str(s, 'key')),
			(text, s) => classic.toVigenere(text, str(s, 'key'))
		)
	},
	{
		id: 'beaufort',
		title: uiLabel('Beaufort cipher'),
		group: 'cipher',
		body: uiLabel('Like the Vigenère cipher, but the letter of the text is taken away from the letter of the key. The same step hides the text and reads it.'),
		settings: [key],
		...letters(
			(text, s) => classic.beaufort(text, str(s, 'key')),
			(text, s) => classic.beaufort(text, str(s, 'key'))
		)
	},
	{
		id: 'autokey',
		title: uiLabel('Autokey cipher'),
		group: 'cipher',
		body: uiLabel('It begins like the Vigenère cipher. When the key word ends, the text itself goes on as the key, so nothing repeats.'),
		settings: [key],
		...letters(
			(text, s) => classic.fromAutokey(text, str(s, 'key')),
			(text, s) => classic.toAutokey(text, str(s, 'key'))
		)
	},
	{
		id: 'rails',
		title: uiLabel('Rail fence cipher'),
		group: 'cipher',
		body: uiLabel('The text goes up and down in a zigzag over a few lines. Then it’s read line by line. The letters stay the same, and only their order changes.'),
		settings: [
			{ id: 'rails', label: uiLabel('Lines of the zigzag'), kind: 'number', start: 3, min: 2, max: 60 },
			{ id: 'start', label: uiLabel('Start at step'), kind: 'number', start: 0, min: 0, max: 118 },
			whole
		],
		...letters(
			(text, s) => classic.fromRails(text, Math.max(2, num(s, 'rails')), Math.max(0, num(s, 'start')), !!s.whole),
			(text, s) => classic.toRails(text, Math.max(2, num(s, 'rails')), Math.max(0, num(s, 'start')), !!s.whole)
		)
	},
	{
		id: 'columns',
		title: uiLabel('Columnar transposition'),
		group: 'cipher',
		body: uiLabel('The text is written in rows below a key word. Then it’s read column by column, in the alphabetical order of the key’s letters. The letters stay the same, and only their order changes.'),
		settings: [{ id: 'key', label: uiLabel('Key word or order of the columns'), kind: 'key', start: 'KETTLE' }, whole],
		...letters(
			(text, s) => classic.fromColumns(text, str(s, 'key'), !!s.whole),
			(text, s) => classic.toColumns(text, str(s, 'key'), !!s.whole)
		)
	},
	{
		id: 'playfair',
		title: uiLabel('Playfair cipher'),
		group: 'cipher',
		body: uiLabel('Letters change in pairs, in a square of 5 × 5 letters that begins with the key word. I and J share a field. Between two equal letters, and after a single last one, there’s an X. This tool needs the key word to read it.'),
		settings: [key],
		...texts(
			(text, s) => classic.fromPlayfair(text, str(s, 'key')),
			(text, s) => classic.toPlayfair(text, str(s, 'key'))
		)
	},
	{
		id: 'xor',
		name: 'XOR',
		group: 'cipher',
		body: uiLabel('Each byte of the text is combined with a byte of the key, and the same step gives it back. The result is seldom readable, so it’s mostly written as hexadecimal or Base64. With a key of one byte there are only 255 ways to try.'),
		settings: [
			{ id: 'key', label: uiLabel('Cipher key'), kind: 'key', start: 'tea' },
			{ id: 'hex', label: uiLabel('The key is hexadecimal'), kind: 'switch', start: false }
		],
		decode: (value, s) => code.xor(asBytes(value), xorKey(s)),
		encode: (value, s) => code.xor(asBytes(value), xorKey(s))
	},
	{
		id: 'reverse',
		title: uiLabel('Reversed text'),
		group: 'cipher',
		body: uiLabel('The text is written from its end to its start.'),
		...texts(
			(text) => Array.from(text).reverse().join(''),
			(text) => Array.from(text).reverse().join('')
		)
	},
	{
		id: 'morse',
		title: uiLabel('Morse code'),
		group: 'code',
		body: uiLabel('Each character is a group of short and long signals. It was made to send text over a wire or by light, not to hide it.'),
		...texts(signs.fromMorse, signs.toMorse)
	},
	{
		id: 'braille',
		title: uiLabel('Braille'),
		group: 'code',
		body: uiLabel('Each character is a pattern of up to six raised dots, so that fingers can read it. This is the English table without short forms.'),
		...texts(signs.fromBraille, signs.toBraille)
	},
	{
		id: 'bacon',
		title: uiLabel('Bacon’s cipher'),
		group: 'code',
		body: uiLabel('Each letter becomes five signs of only two kinds, such as AABBA. The two kinds can also be small and capital letters, so that the message hides in an ordinary text.'),
		settings: [
			{
				id: 'table',
				label: uiLabel('Letter table'),
				kind: 'choice',
				start: '24',
				options: [
					{ value: '24', label: uiLabel('24 letters: I = J, U = V') },
					{ value: '26', label: uiLabel('26 letters') }
				]
			},
			{ id: 'swapped', way: 'decode', label: uiLabel('Swap the two kinds'), kind: 'switch', start: false },
			{ id: 'cases', way: 'decode', label: uiLabel('Read small and capital letters'), kind: 'switch', start: false }
		],
		...texts(
			(text, s) => (s.cases ? signs.fromCases : signs.fromBacon)(text, str(s, 'table') as signs.Bacon, !!s.swapped),
			(text, s) => signs.toBacon(text, str(s, 'table') as signs.Bacon)
		)
	},
	{
		id: 'polybius',
		title: uiLabel('Polybius square'),
		group: 'code',
		body: uiLabel('The alphabet stands in a square of 5 × 5 fields. Two digits give the row and the column of a letter. I and J share a field. With a key word, the square begins with its letters.'),
		settings: [{ ...key, start: '' }],
		...texts(
			(text, s) => signs.fromPolybius(text, str(s, 'key')),
			(text, s) => signs.toPolybius(text, str(s, 'key'))
		)
	},
	{
		id: 'taps',
		title: uiLabel('Tap code'),
		group: 'code',
		body: uiLabel('Prisoners used it to talk through walls: first they tap the row, then the column in a square of 5 × 5 letters. C stands for K, too.'),
		...texts(signs.fromTaps, signs.toTaps)
	},
	{
		id: 'radio',
		title: uiLabel('Radio alphabet (Alfa, Bravo)'),
		group: 'code',
		body: uiLabel('Each letter becomes a word that’s easy to understand over a bad line: A is Alfa, and B is Bravo. Pilots and radio operators all over the world use it.'),
		...texts(signs.fromRadio, signs.toRadio)
	},
	{
		id: 'a1z26',
		title: uiLabel('Numbers for letters (A1Z26)'),
		group: 'code',
		body: uiLabel('Each letter becomes its place in the alphabet: A is 1, and Z is 26.'),
		...texts(signs.fromA1Z26, signs.toA1Z26)
	},
	numbers('binary', uiLabel('Binary'), 2),
	numbers('octal', uiLabel('Octal'), 8),
	numbers('decimal', uiLabel('Decimal'), 10),
	numbers('hex', uiLabel('Hexadecimal'), 16),
	based('base32', 'Base32', code.fromBase32, code.toBase32),
	based('base45', 'Base45', code.fromBase45, code.toBase45),
	based('base58', 'Base58', (text) => code.fromLarge(text, code.BASE58), (data) => code.toLarge(data, code.BASE58)),
	based('base62', 'Base62', (text) => code.fromLarge(text, code.BASE62), (data) => code.toLarge(data, code.BASE62)),
	{ ...based('base64', 'Base64', code.fromBase64, code.toBase64), ...bytes(code.fromBase64, (data, s) => code.toBase64(data, !!s.links)), settings: [{ id: 'links', way: 'encode', label: uiLabel('For web addresses, with - and _'), kind: 'switch', start: false }] },
	{
		id: 'base85',
		name: 'Base85',
		group: 'base',
		body: BASES,
		settings: [{ id: 'kind', label: uiLabel('Characters'), kind: 'choice', start: 'Ascii85', options: Object.keys(code.BASE85).map((name) => ({ value: name, name })) }],
		...bytes(
			(text, s) => code.fromBase85(text, str(s, 'kind') as code.Base85),
			(data, s) => code.toBase85(data, str(s, 'kind') as code.Base85)
		)
	},
	based('base91', 'Base91', code.fromBase91, code.toBase91),
	{ id: 'url', title: uiLabel('URL encoding'), group: 'base', body: ESCAPES, ...bytes(code.fromPercent, code.toPercent) },
	{
		id: 'html',
		title: uiLabel('HTML entities'),
		group: 'base',
		body: ESCAPES,
		...texts(
			(text) => {
				const plain = htmlDecode(text);
				if (plain === text) throw new code.Unreadable();
				return plain;
			},
			(text) => Array.from(text, (sign) => `&#${sign.codePointAt(0)};`).join('')
		)
	},
	{ id: 'quoted', name: 'Quoted-printable', group: 'base', body: ESCAPES, ...bytes(code.fromQuoted, code.toQuoted) },
	{ id: 'uu', name: 'UUencode', group: 'base', body: BASES, ...bytes(code.fromUu, code.toUu) },
	{
		id: 'packed',
		title: uiLabel('Compression (gzip, zlib)'),
		group: 'base',
		body: uiLabel('Programs pack data to make it smaller. The first bytes show how: 1f 8b for gzip, and mostly 78 for zlib. There’s no key, so it hides nothing. This page unpacks up to 1 MB.'),
		settings: [{ id: 'kind', way: 'encode', label: uiLabel('Format'), kind: 'choice', start: 'gzip', options: [{ value: 'gzip', name: 'gzip' }, { value: 'zlib', name: 'zlib' }] }],
		decode: (value) => code.unpack(asBytes(value)),
		encode: (value, s) => code.pack(asBytes(value), str(s, 'kind'))
	},
	{ id: 'punycode', name: 'Punycode', group: 'base', body: ESCAPES, ...texts(code.fromPunycode, code.toPunycode) }
];
export const methodFor = (id: string): Method => methods.find((method) => method.id === id)!;
export const startSettings = (method: Method): Settings => Object.fromEntries((method.settings ?? []).map(({ id, start }) => [id, start]));

/** What each step makes of the text, until one can't read it. */
export function follow(input: Value, steps: Step[], way: 'decode' | 'encode'): { values: Value[]; stuck?: number } {
	const values: Value[] = [];
	let value = input;
	for (const [i, { id, settings }] of steps.entries()) {
		try {
			value = methodFor(id)[way](value, settings);
		} catch (error) {
			if (error instanceof code.Unreadable) return { values, stuck: i };
			throw error;
		}
		values.push(value);
	}
	return { values };
}
