/** Makes password hashes as libraries and servers keep them, with today's settings. */
import { phrase, ToolError } from '@tiffin/core';
import { argon2id, bcrypt, scrypt } from 'hash-wasm';
import { bytesToBase64 } from '../../lib/codec';
import { randomLetters, shaCrypt } from './crypt';

export type Kind = 'argon2id' | 'scrypt' | 'bcrypt' | 'pbkdf2' | 'shacrypt';
/** What makes a hash slow: memory in KiB, rounds and lanes, or only rounds. */
export interface Setting {
	id: string;
	/** In the words of each method, which are the same in every language. */
	label: string;
	values: [number, number?, number?];
	hash?: 'SHA-256' | 'SHA-512';
}
const mib = (kib: number) => `${Math.round(kib / 102.4) / 10} MiB`;
const argon = (m: number, t: number, p = 1): Setting => ({ id: `${m}-${t}-${p}`, label: `m=${m} (${mib(m)}), t=${t}, p=${p}`, values: [m, t, p] });
const scrypts = (ln: number, r: number, p: number): Setting => ({ id: `${ln}-${r}-${p}`, label: `N=2^${ln} (${mib((2 ** ln * r) / 8)}), r=${r}, p=${p}`, values: [ln, r, p] });
const rounds = (count: number, hash: Setting['hash']): Setting => ({ id: `${hash}-${count}`, label: `${hash}, ${count.toLocaleString('en')}`, values: [count], hash });
/**
 * The first is what's chosen at first. OWASP calls the ones for Argon2id and scrypt equally good: less memory, more rounds.
 * cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html, read on 2 January 2027
 */
export const SETTINGS: Record<Kind, Setting[]> = {
	argon2id: [argon(19456, 2), argon(47104, 1), argon(12288, 3), argon(9216, 4), argon(7168, 5)],
	scrypt: [scrypts(17, 8, 1), scrypts(16, 8, 2), scrypts(15, 8, 3), scrypts(14, 8, 5), scrypts(13, 8, 10)],
	bcrypt: [12, 10, 11, 13, 14].map((cost) => ({ id: `${cost}`, label: `cost ${cost}`, values: [cost] })),
	pbkdf2: [rounds(600_000, 'SHA-256'), rounds(220_000, 'SHA-512')],
	shacrypt: [rounds(5000, 'SHA-512'), rounds(100_000, 'SHA-512'), rounds(500_000, 'SHA-512')]
};
/** The same hash under another name. Some libraries only take their own. */
export const PREFIXES = ['$2b$', '$2y$', '$2a$'] as const;
export const FORMS = [{ id: 'django', name: 'Django' }, { id: 'passlib', name: 'Passlib (Python)' }] as const;

export interface Order {
	kind: Kind;
	setting: string;
	/** For bcrypt. */
	prefix?: (typeof PREFIXES)[number];
	/** For PBKDF2, which has no form that all take. */
	form?: (typeof FORMS)[number]['id'];
}
const plain = (bytes: Uint8Array) => bytesToBase64(bytes).replace(/=+$/, '');
export const BCRYPT_MOST = 72;

/** `salt` is only given by tests. */
export async function makeHash(password: string, { kind, setting, prefix = '$2b$', form = 'django' }: Order, salt = crypto.getRandomValues(new Uint8Array(16))): Promise<string> {
	const { values: [a, b = 1, c = 1], hash = 'SHA-256' } = SETTINGS[kind].find((s) => s.id === setting) ?? SETTINGS[kind][0]!;
	const bytes = new TextEncoder().encode(password);
	if (!bytes.length) throw new ToolError('Enter a password first.');
	switch (kind) {
		case 'argon2id':
			return argon2id({ password: bytes, salt, memorySize: a, iterations: b, parallelism: c, hashLength: 32, outputType: 'encoded' });
		case 'scrypt': {
			const key = await scrypt({ password: bytes, salt, costFactor: 2 ** a, blockSize: b, parallelism: c, hashLength: 32, outputType: 'binary' });
			return `$scrypt$ln=${a},r=${b},p=${c}$${plain(salt)}$${plain(key)}`;
		}
		case 'bcrypt': {
			if (bytes.length > BCRYPT_MOST) throw new ToolError(phrase('bcrypt only reads the first {most} bytes of a password, and this one has {count}. Take Argon2id, or a shorter password.', { most: BCRYPT_MOST, count: bytes.length }));
			return prefix + (await bcrypt({ password: bytes, salt, costFactor: a, outputType: 'encoded' })).slice(4);
		}
		case 'pbkdf2': {
			const word = form === 'django' ? randomText(salt) : '';
			const key = await pbkdf2(bytes, form === 'django' ? new TextEncoder().encode(word) : salt, a, hash);
			const name = hash.replace('-', '').toLowerCase();
			if (form === 'django') return `pbkdf2_${name}$${a}$${word}$${bytesToBase64(key)}`;
			return `$pbkdf2-${name}$${a}$${plain(salt).replaceAll('+', '.')}$${plain(key).replaceAll('+', '.')}`;
		}
		case 'shacrypt': {
			const word = randomLetters(16);
			return `$6$${a === 5000 ? '' : `rounds=${a}$`}${word}$${await shaCrypt(bytes, new TextEncoder().encode(word), a, 512)}`;
		}
	}
}
/** Django takes letters and digits as its salt. */
const randomText = (bytes: Uint8Array) => [...bytes, ...crypto.getRandomValues(new Uint8Array(6))].map((b) => 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'[b % 62]).join('');

export async function pbkdf2(password: Uint8Array, salt: Uint8Array, iterations: number, hash: string, length?: number): Promise<Uint8Array> {
	const base = await crypto.subtle.importKey('raw', password.slice(), 'PBKDF2', false, ['deriveBits']);
	const size = length ?? { 'SHA-1': 20, 'SHA-256': 32, 'SHA-384': 48, 'SHA-512': 64 }[hash] ?? 32;
	return new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', salt: salt.slice(), iterations, hash }, base, size * 8));
}
