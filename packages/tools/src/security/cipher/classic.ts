import { fold } from './fold';
import { square } from './signs';
import { Unreadable } from './bytes';

/** Ciphers from before computers. They work on letters, and leave everything else where it is. */
const mod = (n: number) => ((n % 26) + 26) % 26;
const A = 65;

/** Changes each letter, given its number and how many letters came before it. Capitals stay capitals. */
const change = (text: string, to: (letter: number, place: number) => number): string => {
	let place = 0;
	return text.replace(/[a-z]/gi, (letter) => {
		const first = letter > 'Z' ? 97 : A;
		return String.fromCharCode(first + mod(to(letter.charCodeAt(0) - first, place++)));
	});
};
const numbers = (key: string): number[] => {
	const letters = fold(key).replace(/[^a-z]/g, '');
	if (!letters) throw new Unreadable();
	return Array.from(letters, (letter) => letter.charCodeAt(0) - 97);
};
/** Letters with marks become plain ones before they're hidden, or they'd stay readable. */
export const plainLetters = (text: string): string =>
	text.replace(/[^\x00-\x7f]/g, (sign) => {
		const plain = fold(sign);
		return sign === sign.toLowerCase() ? plain : plain.toUpperCase();
	});

export const caesar = (text: string, places: number): string => change(text, (letter) => letter + places);
export const atbash = (text: string): string => change(text, (letter) => 25 - letter);
export const rot47 = (text: string): string => text.replace(/[!-~]/g, (sign) => String.fromCharCode(33 + ((sign.charCodeAt(0) - 33 + 47) % 94)));

/** The factors that can be undone: those that share no divisor with 26. */
export const FACTORS = [1, 3, 5, 7, 9, 11, 15, 17, 19, 21, 23, 25] as const;
export const inverse = (a: number): number => FACTORS.find((b) => mod(a * b) === 1)!;
function factor(a: number): number {
	if (!FACTORS.includes(mod(a) as 1)) throw new Unreadable();
	return mod(a);
}
export const toAffine = (text: string, a: number, b: number): string => change(text, (letter) => letter * factor(a) + b);
export const fromAffine = (text: string, a: number, b: number): string => {
	const back = inverse(factor(a));
	return change(text, (letter) => (letter - b) * back);
};

const keyed = (text: string, key: string, sign: 1 | -1) => {
	const places = numbers(key);
	return change(text, (letter, i) => letter + sign * places[i % places.length]!);
};
export const toVigenere = (text: string, key: string): string => keyed(text, key, 1);
export const fromVigenere = (text: string, key: string): string => keyed(text, key, -1);
/** The same in both directions. */
export const beaufort = (text: string, key: string): string => {
	const places = numbers(key);
	return change(text, (letter, i) => places[i % places.length]! - letter);
};
export function toAutokey(text: string, key: string): string {
	const stream = [...numbers(key), ...numbers(text || 'a')];
	return change(text, (letter, i) => letter + stream[i]!);
}
export function fromAutokey(text: string, key: string): string {
	const stream = numbers(key);
	return change(text, (letter, i) => {
		const plain = mod(letter - stream[i]!);
		stream.push(plain);
		return plain;
	});
}

/** `alphabet` is what stands for A, B, C and so on. A letter that's still unknown has a dot there. */
export function toSubstitution(text: string, alphabet: string): string {
	const signs = alphabet.toUpperCase();
	if (!/^[A-Z]{26}$/.test(signs) || new Set(signs).size < 26) throw new Unreadable();
	return change(text, (letter) => signs.charCodeAt(letter) - A);
}
export function fromSubstitution(text: string, alphabet: string): string {
	const signs = alphabet.toUpperCase();
	if (!/^[A-Z.]{26}$/.test(signs)) throw new Unreadable();
	return text.replace(/[a-z]/gi, (letter) => {
		const plain = signs.indexOf(letter.toUpperCase());
		if (plain < 0) return '·';
		return String.fromCharCode((letter > 'Z' ? 97 : A) + plain);
	});
}

/** Moves characters: the result's place i gets the one at `order[i]`. Without `whole`, only letters move. */
function move(text: string, order: (length: number) => number[] | Uint16Array, back: boolean, whole: boolean): string {
	const all = Array.from(text);
	const places = all.flatMap((sign, i) => (whole || /[a-z]/i.test(sign) ? [i] : []));
	const from = order(places.length);
	const out = [...all];
	from.forEach((source: number, i: number) => {
		if (back) out[places[source]!] = all[places[i]!]!;
		else out[places[i]!] = all[places[source]!]!;
	});
	return out.join('');
}

/** In which order a zigzag over `rails` lines is read. `start` is the step of the zigzag at which the text begins. */
export function railOrder(length: number, rails: number, start = 0): number[] {
	const period = Math.max(1, 2 * (rails - 1));
	const lines = Array.from({ length: rails }, () => [] as number[]);
	for (let i = 0; i < length; i++) {
		const step = (i + start) % period;
		lines[Math.min(step, period - step)]!.push(i);
	}
	return lines.flat();
}
export const toRails = (text: string, rails: number, start = 0, whole = true): string => move(text, (n) => railOrder(n, rails, start), false, whole);
export const fromRails = (text: string, rails: number, start = 0, whole = true): string => move(text, (n) => railOrder(n, rails, start), true, whole);

/** From a word, or from numbers such as 3 1 2: which place each column has when they're read. */
export function columnPlaces(key: string): number[] {
	const numbers = key.match(/\d+/g);
	const list = numbers ? (numbers.length > 1 ? numbers.map(Number) : Array.from(numbers[0], Number)) : Array.from(fold(key).replace(/[^a-z]/g, ''), (letter) => letter.charCodeAt(0));
	if (list.length < 2 || list.length > 60) throw new Unreadable();
	const sorted = list.map((_, i) => i).sort((a, b) => list[a]! - list[b]! || a - b);
	return list.map((_, i) => sorted.indexOf(i));
}
/** In which order the characters are read: one column after the other. */
export function columnOrder(length: number, places: readonly number[]): Uint16Array {
	const width = places.length;
	const out = new Uint16Array(length);
	const column = new Array<number>(width);
	places.forEach((place, i) => (column[place] = i));
	let at = 0;
	for (const first of column) for (let i = first; i < length; i += width) out[at++] = i;
	return out;
}
export const toColumns = (text: string, key: string, whole = true): string => move(text, (n) => columnOrder(n, columnPlaces(key)), false, whole);
export const fromColumns = (text: string, key: string, whole = true): string => move(text, (n) => columnOrder(n, columnPlaces(key)), true, whole);

/** Pairs of letters in the square: in the same row or column they move by one, else they swap columns. */
function playfair(letters: string, key: string, by: 1 | -1): string {
	const fields = square(key);
	return letters.replace(/(.)(.)/g, (_, first: string, second: string) => {
		const [a, b] = [fields.indexOf(first), fields.indexOf(second)];
		const [rowA, rowB, colA, colB] = [Math.floor(a / 5), Math.floor(b / 5), a % 5, b % 5];
		const at = (row: number, col: number) => fields[((row + 5) % 5) * 5 + ((col + 5) % 5)]!;
		if (rowA === rowB) return at(rowA, colA + by) + at(rowB, colB + by);
		if (colA === colB) return at(rowA + by, colA) + at(rowB + by, colB);
		return at(rowA, colB) + at(rowB, colA);
	});
}
const only = (text: string) => fold(text).toUpperCase().replace(/J/g, 'I').replace(/[^A-Z]/g, '');
export function toPlayfair(text: string, key: string): string {
	// The same letter twice in a pair gets an X in between, and a last single one gets an X as its partner.
	const letters = only(text);
	let out = '';
	for (let i = 0; i < letters.length; ) {
		const [first, second] = [letters[i]!, letters[i + 1]];
		const filler = first === 'X' ? 'Q' : 'X';
		const pair = second && second !== first;
		out += first + (pair ? second : filler);
		i += pair ? 2 : 1;
	}
	return playfair(out, key, 1);
}
export function fromPlayfair(text: string, key: string): string {
	const letters = only(text);
	if (!letters || letters.length % 2) throw new Unreadable();
	return playfair(letters, key, -1);
}
