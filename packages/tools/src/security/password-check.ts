/**
 * How long guessing a password would take, and why. zxcvbn finds what people who guess try first: words, names, dates, rows of
 * keys. Two things are added here. Names, places and words from India, without which "Rahul@1995" would pass for strong. And
 * signs that really are random count as such, where zxcvbn allows for just ten of them: otherwise, twelve random signs from a
 * password manager would seem to fall within seconds.
 */
import { uiLabel, type UiMessage } from '@tiffin/core';
import type { MatchEstimated } from '@zxcvbn-ts/core';
import { randomInt } from '../lib/random';
import { INDIA_WORDS } from './india-words';

export interface Part {
	/** Where it is in the password. */
	from: number;
	to: number;
	kind: Kind;
	what: UiMessage;
	/** Whether somebody who guesses would try it early. */
	isEasy: boolean;
	/** How it was changed, which helps little. */
	how: UiMessage[];
}
export interface PasswordCheck {
	/** 0 very weak to 4 very strong. */
	score: 0 | 1 | 2 | 3 | 4;
	/** About how many tries it takes. */
	guesses: number;
	/** How many seconds that is, for each of SPEEDS. */
	seconds: Record<keyof typeof SPEEDS, number>;
	parts: Part[];
	/** In zxcvbn's words, which are translated. */
	warning: string;
	suggestions: string[];
	/** Five words drawn by lot, and how many seconds guessing those takes, even from a badly protected list. */
	better: { words: string; seconds: number };
}

/**
 * Tries in a second: on a website that lets somebody try 100 times an hour, and on a stolen list. With bcrypt, which makes each
 * try slow, one fast graphics card manages some thousands. With a plain hash, such as MD5, it manages over 100 billion.
 */
export const SPEEDS = { site: 100 / 3600, slow: 1e4, fast: 1e11 };
/** From here on, it's weak, fair, strong and very strong. 10¹⁹ tries take three years even on a badly protected list. */
const LEVELS = [1e6, 1e10, 1e14, 1e19];
/** What's looked at. Longer ones are strong anyway, or the same again and again. */
const LONGEST = 128;

const WHAT = {
	passwords: uiLabel('Often used password'),
	words: uiLabel('A word'),
	names: uiLabel('A name'),
	places: uiLabel('A place'),
	famous: uiLabel('Well-known name'),
	spatial: uiLabel('Neighbouring keys'),
	repeat: uiLabel('Repeated'),
	sequence: uiLabel('In order'),
	wordSequence: uiLabel('In order'),
	year: uiLabel('A year'),
	date: uiLabel('A date'),
	number: uiLabel('A number'),
	sign: uiLabel('A symbol'),
	official: uiLabel('A number plate or PAN'),
	letters: uiLabel('No pattern found'),
	random: uiLabel('Random')
};
export type Kind = keyof typeof WHAT;
const HARD: Kind[] = ['sign', 'letters', 'random'];
const part = (from: number, to: number, kind: Kind, isEasy = !HARD.includes(kind), how: UiMessage[] = []): Part => ({ from, to, kind, what: WHAT[kind], isEasy, how });
/** Which of these a dictionary of zxcvbn is about. */
const aboutOf = (dictionary: string): Kind => (/^passwords/.test(dictionary) ? 'passwords' : /names/.test(dictionary) ? 'names' : /^india-/.test(dictionary) ? (dictionary.slice(6) as Kind) : 'words');

// ── Random or not ──────────────────────────────────────────────────────────

const LEET: Record<string, string> = { '0': 'o', '1': 'i', '3': 'e', '4': 'a', '5': 's', '7': 't', '8': 'b', '@': 'a', $: 's', '!': 'i' };
const letter = (c: string) => c.charCodeAt(0) - 97;

/** Learns which letters follow each other in words and names. What it returns says how much more a text looks like words than like chance, in bits. */
export function wordSense(words: Iterable<string>): (text: string) => number {
	const pairs = new Float64Array(26 * 26).fill(0.5);
	const totals = new Float64Array(26).fill(13);
	for (const word of words)
		for (let i = 1; i < word.length; i++) {
			const [a, b] = [letter(word[i - 1]!), letter(word[i]!)];
			if (a < 0 || a > 25 || b < 0 || b > 25) continue;
			pairs[a * 26 + b]!++;
			totals[a]!++;
		}
	return (text) => {
		const plain = [...text.toLowerCase()].map((c) => LEET[c] ?? c);
		let bits = 0;
		for (let i = 1; i < plain.length; i++) {
			const [a, b] = [letter(plain[i - 1]!), letter(plain[i]!)];
			// Two signs with no letters, or a change between them, say little either way.
			if (a < 0 || a > 25 || b < 0 || b > 25) continue;
			bits += Math.log2((26 * pairs[a * 26 + b]!) / totals[a]!);
		}
		return bits;
	};
}
const KINDS = [/[a-z]/, /[A-Z]/, /\d/, /[^a-zA-Z\d]/];
/** How many different signs somebody has to reckon with, going by the kinds in it. */
const alphabetOf = (text: string) => [26, 26, 10, 33].reduce((sum, size, i) => sum + (KINDS[i]!.test(text) ? size : 0), 0);
/** How often the kind of sign changes, as a share. People put a capital first, and figures and signs last. */
function changes(text: string): number {
	const kinds = [...text].map((c) => KINDS.findIndex((kind) => kind.test(c)));
	return kinds.slice(1).filter((kind, i) => kind !== kinds[i]).length / Math.max(1, text.length - 1);
}
/** Whether it looks as if a machine had picked every sign. */
export const isRandom = (text: string, sense: (text: string) => number) => text.length >= 8 && /[a-z]/i.test(text) && sense(text) < (changes(text) - 0.35) * text.length;

/** Number plates and tax numbers (PAN) from India look random, but a rule makes them, so there are far fewer. Returns how many, or nothing for anything else. */
function countOfOfficial(text: string): number | undefined {
	// With a symbol before or after it, as many websites ask for one.
	const [, first = '', middle = '', last = ''] = /^([^a-z\d]{0,2})(.*?)([^a-z\d]{0,2})$/i.exec(text) ?? [];
	const symbols = 33 ** (first.length + last.length);
	const plain = middle.replace(/[\s-]/g, '');
	const [, letters] = /^(?:A[NPRS]|BR|C[GH]|D[DLN]|G[AJ]|H[PR]|J[HK]|K[AL]|L[AD]|M[HLNPZ]|NL|O[DR]|P[BY]|RJ|SK|T[GNRS]|U[APK]|WB)\d{1,2}([A-Z]{0,3})\d{4}$/i.exec(plain) ?? [];
	if (letters !== undefined) return symbols * 37 * 99 * 26 ** letters.length * 1e4;
	if (/^2\dBH\d{4}[A-Z]{1,2}$/i.test(plain)) return symbols * 10 * 1e4 * 26 ** 2;
	return /^[A-Z]{3}[ABCFGHJLPT][A-Z]\d{4}[A-Z]$/i.test(plain) ? symbols * 10 * 26 ** 5 * 1e4 : undefined;
}

// ── What zxcvbn leaves over ────────────────────────────────────────────────

const YEAR = /^(?:19[3-9]\d|20[0-4]\d)$/;
/** Numbers that people add out of habit. 143 stands for "I love you", and 786 for a blessing. */
const HABIT = /^(?:1|7|01|10|11|12|18|21|22|45|69|77|99|100|108|111|123|143|007|420|321|555|786|999|1234|12345|123456)$/;
/** People put one of these in, nearly always. */
const USUAL = /^[@#!$&*._ -]$/;
/** A tail such as "@1995" or "123!": what's tried first after every word. Returns how many tries that is, or nothing for other leftovers. */
function triesOfTail(text: string): number | undefined {
	const [, before, figures, after] = /^([^a-zA-Z\d]{0,2})(\d{0,8})([^a-zA-Z\d]{0,2})$/.exec(text) ?? [];
	if (before === undefined) return undefined;
	const signs = [...before, ...after!].reduce((tries, sign) => tries * (USUAL.test(sign) ? 8 : 33), 1);
	return signs * (!figures ? 1 : YEAR.test(figures) ? 100 : HABIT.test(figures) ? 25 : 10 ** figures.length);
}
/** "@1995" is a sign and a year, and not five signs without a pattern. What's mixed, such as "Tr0ub4dor", stays in one piece. */
function splitRest(text: string, from: number, isWord: (text: string) => boolean): Part[] {
	return [...text.matchAll(/[^\p{L}\p{M}\d]+|[\p{L}\p{M}]+(?=\d+(?![\p{L}\p{M}\d]))|[\p{L}\p{M}\d]+/gu)].map(({ 0: token, index }) => {
		const kind: Kind = YEAR.test(token) ? 'year' : /^\d+$/.test(token) ? 'number' : /^[^\p{L}\p{M}\d]/u.test(token) ? 'sign' : isWord(token) ? 'words' : 'letters';
		return part(from + index, from + index + token.length, kind, kind === 'number' ? token.length < 7 : undefined);
	});
}

// ── The check ──────────────────────────────────────────────────────────────

type Found = MatchEstimated & Record<string, unknown>;
const isRest = (match: Found) => match.pattern === 'bruteforce' || match.pattern === 'separator';

function partsOf(match: Found, isWord: (text: string) => boolean): Part[] {
	if (isRest(match)) return splitRest(match.token, match.i, isWord);
	const kind: Kind = match.pattern === 'dictionary' ? aboutOf(String(match.dictionaryName)) : match.pattern === 'regex' ? 'year' : match.pattern in WHAT ? (match.pattern as Kind) : 'words';
	const how: UiMessage[] = [];
	if (match.l33t) how.push(uiLabel('Symbols instead of letters'));
	if (match.reversed) how.push(uiLabel('Backwards'));
	return [part(match.i, match.j + 1, kind, undefined, how)];
}

export type Checker = (password: string) => PasswordCheck;

/** The check, ready to use. Making it takes a moment, as it learns about 240,000 words. */
export async function passwordChecker(): Promise<Checker> {
	const [{ ZxcvbnFactory }, common, en] = await Promise.all([import('@zxcvbn-ts/core'), import('@zxcvbn-ts/language-common'), import('@zxcvbn-ts/language-en')]);
	const india = Object.fromEntries(Object.entries(INDIA_WORDS).map(([name, words]) => [`india-${name}`, words.split(' ')]));
	const zxcvbn = new ZxcvbnFactory({ dictionary: { ...common.dictionary, ...en.dictionary, ...india }, graphs: common.adjacencyGraphs, translations: en.translations });
	const english = en.dictionary['commonWords-en'] as string[];
	const dice = common.dictionary['diceware-common'] as string[];
	/** Words that somebody who guesses begins with, and how early each one comes. The list for drawing words by lot has no order. */
	const usual = new Map<string, { rank: number; kind: Kind }>(dice.map((word) => [word, { rank: dice.length, kind: 'words' }]));
	const learn = (words: string[], kind: Kind) => words.forEach((word, i) => {
		if ((usual.get(word)?.rank ?? Infinity) > i) usual.set(word, { rank: i + 1, kind });
	});
	learn(english.slice(0, 15_000), 'words');
	learn(en.dictionary['firstnames-en'] as string[], 'names');
	for (const [name, words] of Object.entries(india)) learn(words, aboutOf(name));
	const isWord = (word: string) => word.length > 1 && usual.has(word.toLowerCase());
	const better = { words: Array.from({ length: 5 }, () => dice[randomInt(dice.length)]).join('-'), seconds: dice.length ** 5 / SPEEDS.fast };
	const sense = wordSense([...english, ...(en.dictionary['firstnames-en'] as string[]), ...Object.values(india).flat()]);

	return (password) => {
		const text = password.slice(0, LONGEST);
		const result = zxcvbn.check(text);
		const sequence = result.sequence as Found[];
		let guesses = result.guesses;
		let parts = sequence.flatMap((match) => partsOf(match, isWord));
		// Words of four letters or more, dates and rows don't turn up by chance.
		const known = sequence.reduce((sum, match) => sum + (isRest(match) || match.token.length < 4 ? 0 : match.token.length), 0);
		const official = countOfOfficial(text);
		if (official) {
			guesses = Math.min(guesses, official);
			const [, before = '', after = ''] = /^([^a-z\d]{0,2}).*?([^a-z\d]{0,2})$/i.exec(text) ?? [];
			const end = text.length - after.length;
			parts = [...splitRest(before, 0, isWord), part(before.length, end, 'official'), ...splitRest(after, end, isWord)];
		} else if (known < text.length * 0.4 && isRandom(text, sense)) {
			const alphabet = alphabetOf(text);
			for (const match of sequence) if (isRest(match)) guesses *= (alphabet / 10) ** match.token.length;
			if (!known) parts = [part(0, text.length, 'random')];
		} else for (const match of sequence) if (isRest(match)) guesses *= Math.min(1, (triesOfTail(match.token) ?? Infinity) / match.guesses);
		// The most usual build of all: a word, with a capital or not, and then a sign, a number or both.
		const [, word = '', tail = ''] = /^([a-z]{3,})([^a-z]*)$/i.exec(text) ?? [];
		const usually = usual.get(word.toLowerCase());
		const tries = usually && usually.rank * 4 * (triesOfTail(tail) ?? Infinity);
		if (usually && tries! < guesses) {
			guesses = tries!;
			parts = [part(0, word.length, usually.kind), ...splitRest(tail, word.length, isWord)];
		}
		// Several usual words: whoever guesses tries words, too, with 10,000 for each place, a few signs between them, and any figures.
		const words = text.replace(/(?<=[a-z])(?=[A-Z])/g, ' ').split(/[^a-zA-Z]+/).filter(Boolean);
		if (words.length > 2 && words.every(isWord)) guesses = Math.min(guesses, 1e4 ** words.length * 10 * 10 ** text.replace(/\D/g, '').length);
		// What no longer counts as a number is out of reach anyway.
		guesses = Math.min(guesses, 1e200);
		const secondsFor = (tries: number) => ({ site: tries / SPEEDS.site, slow: tries / SPEEDS.slow, fast: tries / SPEEDS.fast });
		return {
			score: LEVELS.filter((level) => guesses >= level).length as PasswordCheck['score'], guesses, seconds: secondsFor(guesses), parts,
			warning: result.feedback.warning ?? '', suggestions: result.feedback.suggestions,
			better
		};
	};
}
