import { sniffMime } from '@tiffin/core';
import { Unreadable } from './bytes';
import { fromColumns, fromSubstitution } from './classic';
import { parse, price, randomBits, textBits } from './cost';
import { foldLetters } from './fold';
import { formed } from './forms';
import { COMMON, LANGUAGES, letterBits, type Language, type Model, type Models } from './language';
import { asBytes, asText, follow, methodFor, readable, startSettings, type Settings, type Step, type Value } from './methods';
import { RADIO_WORDS } from './signs';
import { affine, caesars, coded, columns, dice, periodic, rails, shares, substitution, xorKey } from './solve';

/** One way to read what somebody pasted. */
export interface Finding {
	steps: Step[];
	text: string;
	/** What came out isn't text. */
	binary?: true;
	/** None when the letters make no words: a code can be certain by its form, with another cipher under it. */
	language?: Language;
	/** An address, a date or data. They're readable without words. */
	formed?: true;
	/**
	 * How many bits shorter this explanation is than “these are random characters”. Each bit makes it twice as likely.
	 * Below zero, chance explains the text better. Each step is also compared with calling the text before it random:
	 * pairs of digits prove a Polybius square, but not what somebody makes of its letters.
	 */
	evidence: number;
	/** How many bits it's ahead of the best reading with other letters, or behind it, below zero. */
	lead: number;
}
export interface Progress {
	findings: Finding[];
	/** From 0 to 1. */
	done: number;
}

/** Longer texts are searched by their beginning. */
const LIMIT = 4000;
/** For solving, these many letters are plenty. */
const ENOUGH = 700;
/** What's more likely before anything is known. */
const RARER: Record<Language, number> = { en: 0, de: 2, fr: 2, es: 2, id: 4, nl: 4, pl: 4, pt: 4, tr: 4, vi: 4 };
/** Hardly anybody hides random letters. */
const WORDLESS = 4;
/** How much the form of an address or the first bytes of a file say. */
const FORM = 25;

interface Node {
	value: Value;
	/** It's only the beginning. */
	part?: true;
	formed?: true;
	/** Its first bytes are those of a picture, a document or another kind of file. */
	file?: true;
	steps: Step[];
	/** Bits for the steps so far, and for their keys. */
	paid: number;
	total: number;
	/** What it costs to call the text before one of the steps random. */
	floor: number;
	language?: Language;
}

const step = (id: string, settings: Settings = {}): Step => ({ id, settings: { ...startSettings(methodFor(id)), ...settings } });

/** Codes without a key. `typical` is a form that hardly anything else has, so it counts as evidence by itself. `only` needs it. */
const codes: { step: Step; cost: number; typical?: RegExp; bonus?: number; only?: true }[] = [
	{ step: step('morse'), cost: 2, typical: /^(?=.*[.·•*])(?=.*[-–—_])[\s.·•*\-–—_/|]+$/s, bonus: 16 },
	{ step: step('braille'), cost: 1, typical: /[\u2801-\u28ff]/, bonus: 16 },
	{ step: step('taps'), cost: 3, typical: /^[.·•*\s/|,]+$/, bonus: 10 },
	{ step: step('polybius'), cost: 4, typical: /^(?:[1-5]{2}[\s/|]*)+$/, bonus: 4 },
	{ step: step('radio'), cost: 2, typical: RADIO_WORDS, bonus: 10, only: true },
	{ step: step('a1z26'), cost: 3, typical: /^\d{1,2}(?:[-\s,.]+\d{1,2})+$/, bonus: 1 },
	{ step: step('bacon', { table: '24' }), cost: 5, typical: /^(?:[ab]{5}[\s/|]*)+$/i, bonus: 12 },
	{ step: step('bacon', { table: '26' }), cost: 5, typical: /^(?:[ab]{5}[\s/|]*)+$/i, bonus: 12 },
	{ step: step('bacon', { table: '24', swapped: true }), cost: 8, typical: /^(?:[ab]{5}[\s/|]*)+$/i, bonus: 12 },
	{ step: step('bacon', { table: '26', swapped: true }), cost: 8, typical: /^(?:[ab]{5}[\s/|]*)+$/i, bonus: 12 },
	{ step: step('binary'), cost: 2, typical: /^(?:[01]{8}[\s,]*)+$|^(?:[01]{7}\s*)+$/, bonus: 12 },
	{ step: step('octal'), cost: 4, typical: /^(?:\\?[01][0-7]{2}[\s,]*)+$/, bonus: 5 },
	{ step: step('decimal'), cost: 3, typical: /^(?:(?:3[2-9]|[4-9]\d|1[01]\d|12[0-6])[\s,;]*){3,}$/, bonus: 2 },
	{ step: step('hex'), cost: 2, typical: /^(?:(?:0x|\\x)?[\da-f]{2}[\s,:]*)+$/i, bonus: 5 },
	{ step: step('base32'), cost: 3 },
	{ step: step('base45'), cost: 7 },
	{ step: step('base58'), cost: 6 },
	{ step: step('base62'), cost: 8 },
	{ step: step('base64'), cost: 2 },
	{ step: step('base85', { kind: 'Ascii85' }), cost: 5, typical: /^<~.*~>$/s, bonus: 12 },
	{ step: step('base85', { kind: 'Z85' }), cost: 7 },
	{ step: step('base85', { kind: 'RFC 1924' }), cost: 7 },
	{ step: step('base91'), cost: 7 },
	{ step: step('url'), cost: 1, typical: /%[\da-f]{2}/i, bonus: 8 },
	{ step: step('html'), cost: 1, typical: /&(?:#\d+|#x[\da-f]+|[a-z]+);/i, bonus: 8 },
	{ step: step('quoted'), cost: 2, typical: /=[\dA-F]{2}/, bonus: 6 },
	{ step: step('uu'), cost: 3, typical: /^begin [0-7]{3,4} /m, bonus: 14 },
	{ step: step('punycode'), cost: 3, typical: /\bxn--/i, bonus: 14, only: true }
];
/** Changes that can lie over another code: “ROT13 of a Base64 text”. */
const covers: { step: Step; cost: number }[] = [
	{ step: step('caesar', { places: 13 }), cost: 2 },
	{ step: step('reverse'), cost: 3 },
	{ step: step('rot47'), cost: 4 },
	{ step: step('atbash'), cost: 4 },
	...Array.from({ length: 25 }, (_, i) => i + 1)
		.filter((places) => places !== 13)
		.map((places) => ({ step: step('caesar', { places }), cost: 7 }))
];

/** The beginning of a long text. 3,960 characters can be divided by the length of every code's groups, and spaces don't count. */
function beginning(input: string): string {
	let end = 0;
	for (let signs = 0; end < 2 * LIMIT && signs < 3960; end++) if (!/\s/.test(input[end] ?? '')) signs++;
	const cut = input.slice(0, end).replace(/(?:%[\da-f]?|[\ud800-\udbff])$/i, '');
	// Between words, such as the letters of Morse code, not inside one
	return /\s/.test(input[end] ?? ' ') ? cut : cut.replace(/(\s)\S{1,12}$/, '$1');
}
/** Without a letter at the end that's cut in two. It has up to four bytes. */
function wholeLetters(data: Uint8Array): Uint8Array {
	for (let back = 1; back < 4; back++) {
		const byte = data[data.length - back] ?? 0;
		if (byte < 0x80) return data;
		if (byte >= 0xc0) return back < (byte >= 0xf0 ? 4 : byte >= 0xe0 ? 3 : 2) ? data.subarray(0, -back) : data;
	}
	return data;
}

/** Without the whole text (`part`), the last letter of bytes may be cut in two. */
function apply({ id, settings }: Step, value: Value, part?: boolean): Value | null {
	try {
		const out = methodFor(id).decode(value, settings);
		return part && typeof out !== 'string' ? wholeLetters(out) : out;
	} catch (error) {
		if (error instanceof Unreadable) return null;
		throw error;
	}
}

/** The first bytes of many kinds of files, at least three of them. */
const isFile = (data: Uint8Array) => !/octet-stream|^text|json|svg|mpeg|bmp/.test(sniffMime(data.subarray(0, 300)));
/** One or two different characters, again and again: no language has that, and any key would fit. */
const monotonous = (text: string) => text.length > 7 && new Set(text.toLowerCase().replace(/\s/g, '')).size < 3;
/** What was made by a program comes out the same when it's encoded again. By chance, a few bits at the end are left over. */
const INEXACT = 8;
function exact(step: Step, text: string, value: Value): boolean {
	if (!/^base/.test(step.id)) return true;
	const plain = (code: string) => code.replace(/\s|=+$|^<~|~>$/g, '').replace(/-/g, '+').replace(/_/g, '/');
	const [before, again] = [plain(text), plain(asText(methodFor(step.id).encode(value, step.settings)))];
	return step.id === 'base32' ? before.toUpperCase() === again.toUpperCase() : before === again;
}
/** Whether two readings say the same. In a long one, a few rare letters may differ. */
function alike(a: string, b: string): boolean {
	const [one, two] = [foldLetters(a), foldLetters(b)];
	if (one.length !== two.length || !one.length) return a === b;
	return one.reduce((same, letter, i) => same + Number(letter === two[i]), 0) >= one.length * 0.9;
}

/**
 * Finds out what somebody pasted. It yields the best readings again and again, the likeliest first: at once for codes and
 * simple ciphers, and later for those whose key takes a search.
 */
export function* find(pasted: string, models: Models, own?: Language): Generator<Progress> {
	const input = pasted.trim();
	const sample = input.length > LIMIT ? beginning(input) : input;
	const random = dice(sample.length);
	const chance = randomBits(sample);

	/** What a text costs in the language that suits it best, or as random letters. */
	function judge(text: string): { bits: number; language?: Language; formed?: true } {
		const parsed = parse(text);
		const plain = price(parsed);
		const known = formed(text);
		// The form explains the signs in it. What the letters say still counts: they can be moved.
		const form = known ? randomBits(text, plain) - plain - FORM : 0;
		let best: { bits: number; language?: Language } = { bits: plain + WORDLESS };
		if (!monotonous(text))
			for (const language of LANGUAGES) {
				const bits = price(parsed, models[language]) + (language === own ? 1 : RARER[language]);
				if (bits < best.bits) best = { bits, language };
			}
		return { ...best, bits: best.bits + form, ...(known && { formed: true as const }) };
	}
	const node = (value: Value, steps: Step[], paid: number, floor = chance): Node => {
		const text = readable(value);
		if (text !== null) {
			const { bits, ...kind } = judge(text);
			return { value, steps, paid, floor, total: paid + bits, ...kind };
		}
		if (steps.length && isFile(value as Uint8Array)) return { value, steps, paid, floor, total: paid + chance - FORM, file: true };
		// Other data could be anything, so it explains nothing.
		return { value, steps, paid, floor, total: chance + 10 + steps.length + value.length / 1e4 };
	};
	const evidence = ({ floor, total }: Node) => Math.min(chance, floor) - total;
	const floorAfter = ({ value, paid, floor }: Node) => {
		const text = readable(value);
		return Math.min(floor, paid + (text === null ? 8 * value.length : textBits(text) + WORDLESS));
	};

	/** One step is likelier than two. */
	const more = (now: Node) => (now.steps.length ? 3 : 0);

	/** Only Bacon's cipher and Morse code write a text with two signs. */
	const dull = monotonous(sample);
	const root = node(sample, [], 0);
	if (sample !== input) root.part = true;
	const found = new Map<string, Node>();
	const keep = (candidate: Node) => {
		const text = asText(candidate.value);
		const before = found.get(text);
		if (!before || candidate.total < before.total) found.set(text, candidate);
	};
	keep(root);

	function report(done: number): Progress {
		// What chance explains better comes last.
		const sorted = [...found.values()].sort((a, b) => Number(evidence(a) < 0) - Number(evidence(b) < 0) || a.total - b.total);
		const first = sorted[0]!;
		// What's certain by its form has no rival: another step would explain its letters, not replace it.
		const rival = first.language && sorted.find((other) => !alike(asText(first.value), asText(other.value)));
		const findings = sorted.slice(0, 12).map((now): Finding => {
			const { value, steps, language } = now;
			// Steps that were found with the beginning go over the whole text, if there's more.
			let all = value;
			if (now.part) {
				const { values, stuck } = follow(input, steps, 'decode');
				if (stuck === undefined) all = steps.length ? values.at(-1)! : input;
			}
			const text = readable(all);
			return { steps, text: text ?? asText(all), ...(text === null && { binary: true as const }), language, ...(now.formed && { formed: true as const }), evidence: evidence(now), lead: now !== first ? first.total - now.total : rival ? rival.total - now.total : Infinity };
		});
		return { findings, done };
	}
	const likeliest = () => [...found.values()].reduce((a, b) => (b.total < a.total ? b : a));
	/** Evidence for the best reading so far, if it has words. A file is none, and there's nothing more to find. */
	const sure = () => Math.max(...Array.from(found.values(), (now) => (now.file ? Infinity : now.language || now.formed ? evidence(now) : 0)));

	// Codes inside codes, the most readable first.
	const queue = [root];
	const seen = new Set([sample]);
	const texts: Node[] = [];
	for (let rounds = 0; queue.length && rounds < 150; rounds++) {
		queue.sort((a, b) => a.total - b.total);
		// The best reading had its turn, and it's certain. So the rest can't be better.
		if (queue[0]!.total > likeliest().total && sure() > 40) break;
		const now = queue.shift()!;
		if (readable(now.value) === null) {
			unscramble(now);
			continue;
		}
		const text = asText(now.value).trim();
		texts.push(now);
		const add = (steps: Step[], value: Value | null, cost: number) => {
			if (value === null || !value.length) return;
			const plain = asText(value);
			if (dull && monotonous(plain)) return;
			const all = [...now.steps, ...steps];
			const paid = now.paid + cost + more(now);
			if (seen.has(plain)) {
				// The same text by a code that explains its signs better, such as % in an address
				const before = found.get(plain);
				if (before && before !== root && paid < before.paid) Object.assign(before, { steps: all, paid, total: before.total - before.paid + paid });
				return;
			}
			seen.add(plain);
			const child = node(value, all, paid, floorAfter(now));
			if (now.part) child.part = true;
			if (unwrap(child)) return;
			keep(child);
			if (child.steps.length < 24) queue.push(child);
		};
		for (const { step, cost, typical, bonus = 0, only } of codes) {
			const sign = typical?.test(text) ? bonus : 0;
			const value = (only || (dull && step.id !== 'bacon')) && !sign ? null : apply(step, text, now.part);
			if (value === null) continue;
			add([step], value, cost - sign + (exact(step, text, value) ? 0 : INEXACT));
		}
		// Letters hidden in the capitals of an ordinary text: what's saved is the disorder of the capitals.
		if (/[a-z]/.test(text) && /[A-Z]/.test(text) && text.length > 24)
			for (const table of ['24', '26'])
				for (const swapped of [false, true]) {
					const hidden = step('bacon', { table, swapped, cases: true });
					const value = apply(hidden, text);
					if (value) add([hidden], value, 9 + judge(text.toLowerCase()).bits);
				}
		// Words with gaps between them aren't another code. Pairs of digits can be.
		if (sure() < 12 && now.steps.length < 3 && !monotonous(text) && /^[!-~\s]{8,}$/.test(text) && (!/\s\S+\s/.test(text) || /^[\da-f\s]+$/i.test(text)))
			for (const cover of covers) {
				const open = asText(apply(cover.step, text)!);
				for (const { step, cost, typical, only } of codes) {
					const value = only && !typical?.test(open) ? null : apply(step, open, now.part);
					if (value !== null && value.length > 2 && readable(value) !== null) add([cover.step, step], value, cover.cost + cost + (exact(step, open, value) ? 0 : INEXACT));
				}
			}
	}
	yield report(0.1);

	/** Unpacks data. Its first bytes show that it's packed, so a text that comes out is certain. */
	function unwrap(now: Node): boolean {
		if (typeof now.value === 'string') return false;
		const last = step('packed');
		const packed = now.part ? follow(input, now.steps, 'decode').values.at(-1) : now.value;
		const data = packed && apply(last, packed);
		const text = data ? readable(data) : null;
		if (text === null) return false;
		const first = text.slice(0, LIMIT);
		// Packing saves room, so calling the text random would cost more than the data did.
		const saved = Math.min(0, chance - randomBits(first));
		const child = node(first, [...now.steps, last], now.paid + saved - 12);
		if (now.part || first !== text) child.part = true;
		keep(child);
		queue.push(child);
		return true;
	}
	/** Tries XOR on bytes that aren't text. */
	function unscramble(now: Node) {
		const bytes = asBytes(now.value).subarray(0, 600);
		if (bytes.length < 4 || now.file || new Set(bytes).size < 3 || now.steps.at(-1)?.id === 'xor') return;
		const solved = xorKey(bytes, models.en, 16, (key) => asText(bytes.map((byte, i) => byte ^ key[i % key.length]!)));
		if (!solved) return;
		const hex = Array.from(solved.key, (byte) => byte.toString(16).padStart(2, '0')).join(' ');
		const word = readable(solved.key);
		const settings = word && /^[!-~]{2,}$/.test(word) ? { key: word, hex: false } : { key: hex, hex: true };
		const last = step('xor', settings);
		const value = apply(last, now.value, now.part)!;
		if (readable(value) !== null) keep({ ...node(value, [...now.steps, last], now.paid + 4 + 8 * solved.key.length + more(now), floorAfter(now)), ...(now.part && { part: true }) });
	}

	/** Adds a reading that one more step gives. */
	const next = (now: Node, last: Step, cost: number) => {
		const value = apply(last, now.value);
		if (value !== null) keep({ ...node(value, [...now.steps, last], now.paid + cost + more(now), floorAfter(now)), ...(now.part && { part: true }) });
	};

	// Ciphers with few keys: every key, in every language.
	const wordy = texts.filter(({ value, formed }) => {
		const text = asText(value).replace(/\s/g, '');
		return text.length > 1 && !monotonous(text) && text.replace(/[^a-z]/gi, '').length > text.length * (formed ? 0.3 : 0.6);
	});
	wordy.sort((a, b) => a.total - b.total);
	const near = wordy.slice(0, 4);
	for (const now of near) {
		const text = asText(now.value);
		for (const [cost, order] of [[0, []], [3, [step('reverse')]]] as [number, Step[]][]) {
			const turned = order.length ? asText(apply(order[0]!, text)!) : text;
			const base = order.length ? { ...node(turned, [...now.steps, ...order], now.paid + cost, floorAfter(now)), ...(now.part && { part: true as const }) } : now;
			if (order.length) keep(base);
			const all = coded(turned);
			const letters = all.filter((letter) => letter < 26);
			if (letters.length < 2) continue;
			for (const language of LANGUAGES) {
				const model = models[language];
				for (const { key } of caesars(letters, model).slice(0, 2)) if (key) next(base, step('caesar', { places: key }), key === 13 ? 2 : 6);
				const { a, b } = affine(letters, model).key;
				next(base, a === 25 && b === 25 ? step('atbash') : step('affine', { a: String(a), b }), a === 25 && b === 25 ? 4 : 13);
			}
		}
	}
	for (const now of texts.sort((a, b) => a.total - b.total).slice(0, 8)) next(now, step('rot47'), 5);
	yield report(0.2);
	// Nobody hides an address or a date with a key word.
	if (sure() === Infinity || likeliest().formed) return yield report(1);

	// Ciphers whose key takes a search. What suits the letters best comes first.
	const hard = near.filter((now) => asText(now.value).replace(/[^a-z]/gi, '').length >= 12).slice(0, 2);
	const jobs: { rank: number; weight: number; work: () => void }[] = [];
	for (const [place, now] of hard.entries()) {
		const text = asText(now.value);
		const all = coded(text);
		const letters = all.filter((letter) => letter < 26);
		const few = letters.slice(0, ENOUGH);
		/** With gaps and signs in the text, they may have moved with the letters, or not. */
		const whole = all.length !== letters.length;
		const ways = whole ? [all, letters] : [letters];
		const even = evenness(few);
		for (const language of new Set(own ? [...COMMON, own] : COMMON)) {
			const model = models[language];
			const add = (rank: number, weight: number, work: () => void) => jobs.push({ rank: rank + place * 2, weight, work });
			if (all.length <= 1500) {
				// The same letters in another order are as common as ever.
				const own = distance(few, model.one, false);
				add(0, 1, () => {
					for (const codes of ways)
						for (const { key, bits, letters } of rails(codes, model)) next(now, step('rails', { ...key, whole: codes === all }), bits - letterBits(model, letters) + 4);
				});
				// Up to seven columns take no time. Wider ones do.
				for (const [least, most] of [[2, 7], [8, 14]] as const)
					add(least < 8 ? 0 : own + 0.05, least < 8 ? 1 : 4, () => {
						for (const codes of ways) {
							const whole = codes === all;
							for (const { key, bits, letters: plain } of columns(codes, model, least, Math.min(most, letters.length >> 2), random).slice(0, 5)) {
								const order = (places: number[]) => places.map((place) => place + 1).join(' ');
								if (!promising(model, plain)) break;
								const places = polish(key, shift, (places) => textBits(fromColumns(text, order(places), whole), model));
								next(now, step('columns', { key: order(places), whole }), bits - letterBits(model, plain) + 4);
							}
						}
					});
			}
			const usual = distance(few, model.one, true);
			for (const [i, kind] of (['vigenere', 'beaufort', 'autokey'] as const).entries())
				add(even * 0.8 + usual * 0.1 + i * 0.1, 3, () => {
					const solved = periodic(few, model, kind, Math.min(20, Math.floor(few.length / 3)), random);
					if (!solved) return;
					const word = String.fromCharCode(...solved.key.map((letter) => 65 + letter));
					next(now, step(kind, { key: word }), solved.key.length * Math.log2(26) + (kind === 'vigenere' ? 6 : 9));
				});
			if (letters.length >= 25)
				add(usual + 0.1, 6, () => {
					const present = new Set(letters);
					const choices = Array.from(present, (_, i) => Math.log2(26 - i)).reduce((a, b) => a + b, 0);
					/** The key as people write it: what stands for A, B, C and so on. Letters that don't occur stay open. */
					const written = (key: ArrayLike<number>) => {
						const signs = new Array<string>(26).fill('.');
						for (const letter of present) signs[key[letter]!] = String.fromCharCode(65 + letter);
						return signs.join('');
					};
					const part = text.slice(0, 1000);
					for (const { key, letters: plain } of substitution(few, model, 40, random)) {
						const best = whole && promising(model, plain) ? polish([...key], swap, (key) => textBits(fromSubstitution(part, written(key)), model)) : key;
						// With so many keys, a text in a language that isn't known can look a little like another one.
						const read = foldLetters(fromSubstitution(part, written(best)));
						if (letterBits(model, read) < read.length * 3.45) next(now, step('substitution', { alphabet: written(best) }), choices + 5);
					}
				});
		}
	}
	jobs.sort((a, b) => a.rank - b.rank);
	const size = jobs.reduce((sum, { weight }) => sum + weight, 0);
	let spent = 0;
	for (const { weight, work } of jobs) {
		if (sure() > 40) break;
		work();
		spent += weight;
		yield report(0.2 + (0.8 * spent) / size);
	}
	yield report(1);
}

/** A key whose letters are at least half like a language may be nearly right. The others aren't worth more time. */
const promising = (model: Model, letters: Uint8Array) => letterBits(model, letters) < letters.length * 3.9;

/** Makes small changes to a key, each for two of its places, until none of them makes the text more readable. */
function polish(key: number[], change: (key: number[], a: number, b: number) => number[] | undefined, judge: (key: number[]) => number): number[] {
	let bits = judge(key);
	for (let better = true; better; ) {
		better = false;
		for (let a = 0; a < key.length; a++)
			for (let b = 0; b < key.length; b++) {
				const next = a === b ? undefined : change(key, a, b);
				if (!next) continue;
				const then = judge(next);
				if (then < bits - 0.01) [key, bits, better] = [next, then, true];
			}
	}
	return key;
}
function swap(key: number[], a: number, b: number) {
	if (a > b) return;
	const next = [...key];
	[next[a], next[b]] = [next[b]!, next[a]!];
	return next;
}
function shift(key: number[], from: number, to: number) {
	const next = [...key];
	next.splice(to, 0, ...next.splice(from, 1));
	return next;
}

/** How far the letters are from those of a language: 0 is the same. `any` compares only how uneven they are. */
function distance(letters: Uint8Array, one: Float32Array, any: boolean): number {
	const down = (list: number[]) => (any ? list.sort((a, b) => b - a) : list);
	const usual = down(Array.from(one, (bits) => 2 ** -bits));
	return down(shares(letters)).reduce((sum, share, i) => sum + Math.abs(share - usual[i]!), 0);
}
/** 0 when all letters are equally common, and 1 when they're as uneven as in English. */
export function evenness(letters: Uint8Array): number {
	const n = letters.length;
	const same = shares(letters).reduce((sum, share) => sum + share * n * (share * n - 1), 0) / (n * (n - 1));
	return Math.max(0, (same - 1 / 26) / (0.0667 - 1 / 26));
}
