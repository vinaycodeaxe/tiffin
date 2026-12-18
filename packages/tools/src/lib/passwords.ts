import words from './eff-wordlist.txt?raw';
import { phrase, type UiMessage } from '@tiffin/core';

const LIST = words.split('\n').map((w) => w.trim()).filter(Boolean);

/** Unbiased random integer in [0, max) from the OS CSPRNG (rejection sampling). */
export function randomInt(max: number): number {
	if (max <= 0 || max > 2 ** 32) throw new RangeError('max out of range');
	const limit = Math.floor(2 ** 32 / max) * max;
	const buf = new Uint32Array(1);
	for (;;) {
		crypto.getRandomValues(buf);
		if (buf[0]! < limit) return buf[0]! % max;
	}
}

export const SETS = {
	lower: 'abcdefghijklmnopqrstuvwxyz',
	upper: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ',
	digits: '0123456789',
	symbols: '!@#$%^&*()-_=+[]{};:,.?/~'
} as const;

const AMBIGUOUS = /[Il1O0o|`'"]/g;

export interface PasswordOptions {
	length: number;
	lower: boolean;
	upper: boolean;
	digits: boolean;
	symbols: boolean;
	avoidAmbiguous: boolean;
}

/** Random password that includes at least one character from every chosen set. */
export function generatePassword(o: PasswordOptions): { value: string; bits: number } {
	const sets = (['lower', 'upper', 'digits', 'symbols'] as const)
		.filter((k) => o[k])
		.map((k) => (o.avoidAmbiguous ? SETS[k].replace(AMBIGUOUS, '') : SETS[k]));
	if (!sets.length) sets.push(SETS.lower);
	const all = sets.join('');
	const length = Math.max(sets.length, Math.min(256, Math.round(o.length)));
	const chars = sets.map((s) => s[randomInt(s.length)]!);
	while (chars.length < length) chars.push(all[randomInt(all.length)]!);
	for (let i = chars.length - 1; i > 0; i--) {
		const j = randomInt(i + 1);
		[chars[i], chars[j]] = [chars[j]!, chars[i]!];
	}
	return { value: chars.join(''), bits: Math.floor(length * Math.log2(all.length)) };
}

export interface PassphraseOptions {
	words: number;
	separator: string;
	capitalize: boolean;
	number: boolean;
}

/** Diceware-style passphrase from the EFF large wordlist (12.9 bits per word). */
export function generatePassphrase(o: PassphraseOptions): { value: string; bits: number } {
	const n = Math.max(3, Math.min(12, Math.round(o.words)));
	const picked = Array.from({ length: n }, () => {
		const w = LIST[randomInt(LIST.length)]!;
		return o.capitalize ? w[0]!.toUpperCase() + w.slice(1) : w;
	});
	let bits = n * Math.log2(LIST.length);
	if (o.number) {
		const at = randomInt(picked.length);
		picked[at] = picked[at] + String(randomInt(10));
		bits += Math.log2(10 * picked.length);
	}
	return { value: picked.join(o.separator), bits: Math.floor(bits) };
}

export const WORDLIST_SIZE = LIST.length;

/** Crack-time estimate for a typed password (zxcvbn-ts, loaded on demand). */
export async function strength(password: string): Promise<{ score: 0 | 1 | 2 | 3 | 4; crackTime: string; estimate: UiMessage; warning: string; suggestions: string[] }> {
	const [{ ZxcvbnFactory }, common, en] = await Promise.all([
		import('@zxcvbn-ts/core'),
		import('@zxcvbn-ts/language-common'),
		import('@zxcvbn-ts/language-en')
	]);
	const zxcvbn = new ZxcvbnFactory({
		dictionary: { ...common.dictionary, ...en.dictionary },
		graphs: common.adjacencyGraphs,
		translations: en.translations
	});
	const r = zxcvbn.check(password);
	const { base, display } = r.crackTimes.offlineSlowHashingXPerSecond;
	return {
		score: r.score,
		crackTime: display,
		estimate: base === null ? display : phrase(display.replace(String(base), '{base}'), { base }),
		warning: r.feedback.warning ?? '',
		suggestions: r.feedback.suggestions
	};
}
