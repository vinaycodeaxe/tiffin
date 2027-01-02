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
	college: uiLabel('Registration number'),
	mail: uiLabel('Email'),
	web: uiLabel('Web address'),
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
/** Whether it looks as if a machine had picked every sign. Blanks between words say nothing about that: "OM SAI RAM 786". */
export function isRandom(text: string, sense: (text: string) => number): boolean {
	const close = text.replace(/([a-z\d]) +(?=[a-z\d])/gi, '$1');
	return text.length >= 8 && /[a-z]/i.test(text) && sense(close) < (changes(close) - 0.35) * close.length;
}

/** Of colleges in India, such as 1RV17CS045, 20CSE1045, CS18B1001, 2018A7PS0123P and 20K41A0501: a year, letters for the place and the subject, and a number. */
const COLLEGE = new RegExp(
	[
		'(?:20)?[0-2]\\d[A-Z]{2,5}\\d{3,5}',
		'[A-Z]{1,5}(?:20)?[0-2]\\d[A-Z]{1,5}\\d{3,6}',
		'[A-Z]{0,3}\\d{1,2}[A-Z]{1,2}[0-2]\\d[A-Z]{1,5}\\d{3,4}',
		'20[0-2]\\d[A-Z][A-Z\\d][A-Z]{2}\\d{4}[A-Z]?',
		'[0-2]\\d[A-Z\\d]{2}[15]A\\d\\d[A-Z\\d]\\d',
		'[A-Z]{2}EN[A-Z]\\d[A-Z]{3}\\d{5}'
	].map((form) => `^${form}$`).join('|')
);
/** Nobody mixes small letters and capitals behind the @, but chance does. */
const MAIL = new RegExp(
	'^[\\p{L}\\p{M}\\d ._%+@\'’-]+@(?:' +
		'(?:[\\p{Ll}\\p{Lo}\\p{M}\\d-]{2,}\\.)+[\\p{Ll}\\p{Lo}\\p{M}]{2,24}' +
		'|(?:[A-Z][a-z\\d-]+\\.)+(?:[a-z]{2,24}|[A-Z][a-z]{1,23})' +
		'|(?:[A-Z\\d-]{2,}\\.)+[A-Z]{2,24})$',
	'u'
);
/** Where a UPI ID ends. */
const UPI = /@(?:ok(?:sbi|axis|icici|hdfcbank)|pt(?:sbi|axis|yes|hdfc)|ybl|ibl|axl|apl|upi|paytm)$/i;
/**
 * What only looks hard to guess. A rule makes number plates, tax numbers (PAN) and those of a college, so there are far fewer than it seems.
 * And whoever steals a list has the email address right beside each password. Returns how many there are, or nothing for anything else.
 */
function ruleFor(text: string): { kind: Kind | undefined; count: number } | undefined {
	const plain = text.replace(/[\s-]/g, '');
	const [, letters] = /^(?:A[NPRS]|BR|C[GH]|D[DLN]|G[AJ]|H[PR]|J[HK]|K[AL]|L[AD]|M[HLNPZ]|NL|O[DR]|P[BY]|RJ|SK|T[GNRS]|U[APK]|WB)\d{1,2}([A-Z]{0,3})\d{4}$/i.exec(plain) ?? [];
	if (letters !== undefined) return { kind: 'official', count: 37 * 99 * 26 ** letters.length * 1e4 };
	if (/^2\dBH\d{4}[A-Z]{1,2}$/i.test(plain)) return { kind: 'official', count: 10 * 1e4 * 26 ** 2 };
	if (/^[A-Z]{3}[ABCFGHJLPT][A-Z]\d{4}[A-Z]$/i.test(plain)) return { kind: 'official', count: 10 * 26 ** 5 * 1e4 };
	const number = plain.replace(/[./_]/g, '');
	if (number.length < 16 && (number === number.toUpperCase() || number === number.toLowerCase()) && COLLEGE.test(number.toUpperCase())) return { kind: 'college', count: 1e9 };
	if (MAIL.test(text)) return { kind: 'mail', count: 1e4 };
	if (UPI.test(text)) return { kind: undefined, count: 1e4 };
	// A phone number, for example.
	if (/^[\d\s()+./-]+$/.test(text)) return { kind: undefined, count: 4 * 10 ** text.replace(/\D/g, '').length };
	return /^(?:https?:\/\/|www\.)\S+$|^(?:[a-z\d-]+\.){1,2}(?:com|in|org|net|io|me)(?:\/\S*)?$/i.test(text) ? { kind: 'web', count: 1e9 } : undefined;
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

const SIGN = '[^\\p{L}\\p{M}\\d]{0,2}';
/** What people put around such a thing: nothing, a symbol, as many websites ask for one, the usual tail, or a word such as their name. */
const AROUND = [['', ''], [SIGN, SIGN], [SIGN, `${SIGN}\\d{1,8}${SIGN}`], [`(?:[A-Za-z][a-z]{2,}${SIGN})?`, `(?:${SIGN}[A-Za-z][a-z]{2,})?`]].map(([before, after]) => new RegExp(`^(${before})(.*?)(${after})$`, 'u'));
/** Where it is in a password, and how many tries it takes with what's around it. */
function ruleIn(text: string, isWord: (text: string) => boolean): { from: number; to: number; kind: Kind | undefined; tries: number } | undefined {
	for (const around of AROUND) {
		const [, before = '', middle = '', after = ''] = around.exec(text) ?? [];
		const rule = ruleFor(middle);
		const words = [before, after].map((part) => part.replace(/[^a-z]/gi, '')).filter(Boolean);
		if (!rule || !words.every(isWord)) continue;
		const tries = [before, after].reduce((all, part) => all * (triesOfTail(part.replace(/[a-z]/gi, '')) ?? Infinity), rule.count * 1e4 ** words.length);
		return { from: before.length, to: text.length - after.length, kind: rule.kind, tries };
	}
	return undefined;
}

// ── The check ──────────────────────────────────────────────────────────────

const wordsOf = (text: string) => text.replace(/([a-z])(?=[A-Z])/g, '$1 ').split(/[^a-zA-Z]+/).filter(Boolean);
const NAMES: Kind[] = ['names', 'places', 'famous'];
/** "Anna Nowak" is a name in any language, even if its letters seem to follow each other by chance. */
const FULL_NAME = /^\p{Lu}[\p{Ll}\p{M}'’-]+(?:[\s.]+\p{Lu}[\p{Ll}\p{M}'’.-]*){1,3}$/u;
/** Words as people write them. Apple's "rytkuq-gocNut-5hazmu" sounds like some, too, but has a capital and a figure inside. */
const WRITTEN = /^(?:\p{Lu}?\p{Ll}+|\p{Lu}+)(?:[\s._-]+(?:\p{Lu}?\p{Ll}+|\p{Lu}+))+[^\p{L}]*$/u;
const SCHOOL_OR_WORK = /\b(?:institutes?|universit(?:y|ies)|colleges?|school|academy|vidyalaya|hospital|limited|ltd|pvt|technologies|industries|consultancy|services|[bm]\.?tech|mba|engineer(?:ing)?|manager)\b/i;
/** The most that something from a profile can count: fair, but never strong. */
const FAIR = LEVELS[2]! * 0.9;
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
	// Four words of the list for drawing have a hyphen, such as yo-yo.
	const drawable = new Set([...dice, 'drop', 'down', 'felt', 'tip', 'shirt', 'yo']);
	/** Whether it could stand in somebody's profile: a name, perhaps with a date or a phone number, a place, where somebody studied or works, or up to three words. */
	function isProfile(text: string, parts: Part[], known: number): boolean {
		const figures = text.replace(/\D/g, '').length;
		const isPlain = figures < 14 && /^[\p{L}\p{M}\d\s.,'’/()_+&-]+(?:[@#!$*]\d{0,4})?$/u.test(text);
		const isText = FULL_NAME.test(text) || ((known > text.length * 0.4 || /\p{L} \p{L}/u.test(text) || (known > text.length * 0.25 && WRITTEN.test(text))) && sense((text.match(/[a-z]{3,}/gi) ?? []).join(' ')) > 0);
		const all = parts.map(({ from, to, kind }) => ({ word: text.slice(from, to).toLowerCase(), kind })).filter(({ word }) => /\p{L}{3}/u.test(word));
		// Four words drawn by lot are more than that.
		const drawn = [wordsOf(text), all.map(({ word }) => word)].map((words) => words.filter((word) => drawable.has(word.toLowerCase())).length);
		if (!isPlain || !isText || Math.max(...drawn) > 3) return false;
		if (SCHOOL_OR_WORK.test(text)) return true;
		const isName = ({ word, kind }: { word: string; kind: Kind }) => [kind, usual.get(word)?.kind].some((one) => one && NAMES.includes(one));
		const others = new Set(all.filter((one) => !isName(one) && (usual.get(one.word)?.rank ?? Infinity) > 50).map(({ word }) => word));
		return others.size < 4 && (figures < 3 || all.some(isName));
	}

	return (password) => {
		const text = password.slice(0, LONGEST);
		const result = zxcvbn.check(text);
		const sequence = result.sequence as Found[];
		let guesses = result.guesses;
		let parts = sequence.flatMap((match) => partsOf(match, isWord));
		// Words of four letters or more, dates and rows don't turn up by chance.
		const known = sequence.reduce((sum, match) => sum + (isRest(match) || match.token.length < 4 ? 0 : match.token.length), 0);
		const isChance = known < text.length * 0.4 && isRandom(text, sense) && !FULL_NAME.test(text);
		const rule = ruleIn(text, isWord);
		if (rule?.kind) {
			const { from, to, kind, tries } = rule;
			if (kind === 'official' || isChance || tries < guesses) parts = [...splitRest(text.slice(0, from), 0, isWord), part(from, to, kind), ...splitRest(text.slice(to), to, isWord)];
		} else if (isChance && !rule) {
			const alphabet = alphabetOf(text);
			for (const match of sequence) if (isRest(match)) guesses *= (alphabet / 10) ** match.token.length;
			if (!known) parts = [part(0, text.length, 'random')];
		} else {
			for (const match of sequence) if (isRest(match)) guesses *= Math.min(1, (triesOfTail(match.token) ?? Infinity) / match.guesses);
			if (isProfile(text, parts, known)) guesses = Math.min(guesses, FAIR);
		}
		guesses = Math.min(guesses, rule?.tries ?? Infinity);
		// The most usual build of all: a word, with a capital or not, and then a sign, a number or both.
		const [, word = '', tail = ''] = /^([a-z]{3,})([^a-z]*)$/i.exec(text) ?? [];
		const usually = usual.get(word.toLowerCase());
		const tries = usually && usually.rank * 4 * (triesOfTail(tail) ?? Infinity);
		if (usually && tries! < guesses) {
			guesses = tries!;
			parts = [part(0, word.length, usually.kind), ...splitRest(tail, word.length, isWord)];
		}
		// "Jai Mata Di 786": a saying is one, with blanks or signs between its words as well.
		const [, saying = '', rest = ''] = /^(\p{L}+(?:[^\p{L}\d]{1,2}\p{L}+)+)([^\p{L}]*)$/u.exec(text) ?? [];
		const letters = saying.replace(/[^\p{L}]/gu, '');
		const [one, ...others] = letters.length > 5 ? (zxcvbn.check(letters).sequence as Found[]) : [];
		const sayings = one?.pattern === 'dictionary' && !others.length ? one.guesses * 10 * (triesOfTail(rest) ?? Infinity) : Infinity;
		if (sayings < guesses) {
			guesses = sayings;
			parts = [{ ...partsOf(one!, isWord)[0]!, from: 0, to: saying.length }, ...splitRest(rest, saying.length, isWord)];
		}
		// Several usual words: whoever guesses tries words, too, with 10,000 for each place, a few signs between them, and any figures.
		const words = wordsOf(text);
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
