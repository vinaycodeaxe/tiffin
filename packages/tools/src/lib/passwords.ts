import words from './eff-wordlist.txt?raw';
import { randomInt } from './random';

const LIST = words.split('\n').map((w) => w.trim()).filter(Boolean);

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
