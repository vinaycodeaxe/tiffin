import { fold } from './fold';

export const LANGUAGES = ['en', 'de', 'fr', 'es', 'id', 'nl', 'pl', 'pt', 'tr', 'vi'] as const;
export type Language = (typeof LANGUAGES)[number];
/** The search for a key word takes a while, so it tries these, and the visitor's own language. */
export const COMMON: readonly Language[] = LANGUAGES.slice(0, 4);

/** How many bits a letter needs after the three, two, one or no letters before it. Common letters need few. */
export interface Model {
	four: Float32Array;
	three: Float32Array;
	two: Float32Array;
	one: Float32Array;
	/** Bits for a whole common word, given after a gap. */
	words: Map<string, number>;
}
export type Models = Record<Language, Model>;

/** Counts of rare groups were left out (apps/web/scripts/make-letter-models.mjs), so they get a little more here. */
const RARE = 4;

function unpack({ step, groups, words }: { step: number; groups: string; words: string }): Model {
	const counts = new Float64Array(26 ** 4);
	let at = 0;
	for (let i = 0; i < groups.length; i++) {
		const code = groups.charCodeAt(i);
		if (code > 96) at += code - 96;
		else counts[at++] = RARE * 2 ** (((code === 48 ? 10 : code - 48) - 1) * step);
	}
	/** Chances of a letter after the letters before it, mixed with those after one letter less. */
	const chances = (counts: Float64Array, less: Float64Array) => {
		const out = new Float64Array(counts.length);
		for (let before = 0; before < counts.length; before += 26) {
			let sum = 0;
			let kinds = 1;
			for (let i = before; i < before + 26; i++) {
				sum += counts[i]!;
				if (counts[i]) kinds++;
			}
			for (let i = before; i < before + 26; i++) out[i] = (counts[i]! + kinds * RARE * less[i % less.length]!) / (sum + kinds * RARE);
		}
		return out;
	};
	const shorter = (counts: Float64Array) => {
		const out = new Float64Array(counts.length / 26);
		counts.forEach((n, i) => (out[i % out.length]! += n));
		return out;
	};
	const c3 = shorter(counts);
	const c2 = shorter(c3);
	const c1 = shorter(c2);
	const one = chances(c1, new Float64Array(1).fill(1 / 26));
	const two = chances(c2, one);
	const three = chances(c3, two);
	const bits = (chances: Float64Array) => Float32Array.from(chances, (p) => -Math.log2(p));
	return {
		four: bits(chances(counts, three)),
		three: bits(three),
		two: bits(two),
		one: bits(one),
		// The word at place n is about 1/n as common as the first, which makes up about a tenth of a text.
		words: new Map(words.split(' ').map((word, i) => [word, Math.log2(10 * (i + 1))]))
	};
}

let loading: Promise<Models> | undefined;
/** About 210 KB to download, so only once somebody has something to decode. */
export const loadModels = (): Promise<Models> =>
	(loading ??= import('./letters.json')
		.then(({ default: packed }) => {
			const models = {} as Models;
			for (const language of LANGUAGES) models[language] = unpack(packed[language]);
			return models;
		})
		.catch((error: unknown) => {
			// Without a connection, say. The next try starts again.
			loading = undefined;
			throw error;
		}));

/** Bits for letters in a row, given as numbers from 0 to 25. */
export function letterBits({ one, two, three, four }: Model, letters: Uint8Array): number {
	const n = letters.length;
	if (!n) return 0;
	let bits = one[letters[0]!]!;
	if (n > 1) bits += two[letters[0]! * 26 + letters[1]!]!;
	if (n > 2) bits += three[(letters[0]! * 26 + letters[1]!) * 26 + letters[2]!]!;
	let group = n > 2 ? (letters[0]! * 26 + letters[1]!) * 26 + letters[2]! : 0;
	for (let i = 3; i < n; i++) {
		group = (group % 17576) * 26 + letters[i]!;
		bits += four[group]!;
	}
	return bits;
}

/** A random letter. */
export const RANDOM = Math.log2(26);
