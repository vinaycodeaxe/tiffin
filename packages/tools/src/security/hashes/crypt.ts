/** Password hashes that Linux, Apache and WordPress keep in files: SHA-crypt, MD5-crypt and phpass. */
import { createMD5, createSHA256, createSHA512, type IHasher } from 'hash-wasm';

const LETTERS = './0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
/** Six bits for each letter, the lowest first. */
const letters = (value: number, count: number) => Array.from({ length: count }, (_, i) => LETTERS[(value >>> (i * 6)) & 63]).join('');
/** Three bytes become four letters. Each format takes the bytes in an order of its own. */
const encode = (bytes: Uint8Array, order: number[][]) => order.map((group) => letters(group.reduce((n, i) => n * 256 + (i < 0 ? 0 : bytes[i]!), 0), group.filter((i) => i >= 0).length + 1)).join('');
const hash = (hasher: IHasher, ...parts: Uint8Array[]): Uint8Array => {
	hasher.init();
	for (const part of parts) hasher.update(part);
	return hasher.digest('binary');
};
/** As long as wanted, from the same bytes again and again. */
const repeat = (bytes: Uint8Array, length: number) => Uint8Array.from({ length }, (_, i) => bytes[i % bytes.length]!);

/** Salts are letters here, so nothing has to be written in another way. */
export const randomLetters = (count: number) => [...crypto.getRandomValues(new Uint8Array(count))].map((b) => LETTERS[b & 63]).join('');

const ORDER = {
	256: [...Array.from({ length: 10 }, (_, i) => rotated([0, 10, 20], i, 1)), [-1, 31, 30]],
	512: [...Array.from({ length: 21 }, (_, i) => rotated([0, 21, 42], i, 2)), [-1, -1, 63]]
};
/** The next group is one further, and starts with another of the three. */
function rotated([a, b, c]: [number, number, number], i: number, by: 1 | 2): number[] {
	const group = [a + i, b + i, c + i];
	const turn = by === 1 ? (3 - (i % 3)) % 3 : i % 3;
	return [...group.slice(turn), ...group.slice(0, turn)];
}

/** $5$ and $6$, as in /etc/shadow (Ulrich Drepper's SHA-crypt). */
export async function shaCrypt(password: Uint8Array, salt: Uint8Array, rounds: number, bits: 256 | 512): Promise<string> {
	const hasher = await (bits === 256 ? createSHA256() : createSHA512());
	const size = bits / 8;
	const second = hash(hasher, password, salt, password);
	const parts = [password, salt, repeat(second, password.length)];
	for (let n = password.length; n; n >>= 1) parts.push(n & 1 ? second : password);
	let sum = hash(hasher, ...parts);
	// Everything from now on is short, whatever was typed.
	hasher.init();
	for (let i = 0; i < password.length; i++) hasher.update(password);
	const p = repeat(hasher.digest('binary'), password.length);
	hasher.init();
	for (let i = 0; i < 16 + sum[0]!; i++) hasher.update(salt);
	const s = repeat(hasher.digest('binary'), salt.length);
	for (let i = 0; i < rounds; i++) {
		hasher.init();
		hasher.update(i & 1 ? p : sum);
		if (i % 3) hasher.update(s);
		if (i % 7) hasher.update(p);
		hasher.update(i & 1 ? sum : p);
		sum = hasher.digest('binary');
	}
	if (sum.length !== size) throw new Error('Unexpected length');
	return encode(sum, ORDER[bits]);
}

/** $1$ of older systems, and $apr1$ of Apache. */
export async function md5Crypt(password: Uint8Array, salt: Uint8Array, magic: '$1$' | '$apr1$'): Promise<string> {
	const hasher = await createMD5();
	const second = hash(hasher, password, salt, password);
	const parts = [password, new TextEncoder().encode(magic), salt, repeat(second, password.length)];
	for (let n = password.length; n; n >>= 1) parts.push(n & 1 ? new Uint8Array(1) : password.subarray(0, 1));
	let sum = hash(hasher, ...parts);
	for (let i = 0; i < 1000; i++) sum = hash(hasher, i & 1 ? password : sum, ...(i % 3 ? [salt] : []), ...(i % 7 ? [password] : []), i & 1 ? sum : password);
	return encode(sum, [[0, 6, 12], [1, 7, 13], [2, 8, 14], [3, 9, 15], [4, 10, 5], [-1, -1, 11]]);
}

/** $P$ and $H$ of WordPress before version 6.8, phpBB and others. `setting` says how many rounds, and has the salt. */
export async function phpass(password: Uint8Array, setting: string): Promise<string | null> {
	const power = LETTERS.indexOf(setting[3]!);
	if (power < 7 || power > 20) return null;
	const hasher = await createMD5();
	let sum = hash(hasher, new TextEncoder().encode(setting.slice(4, 12)), password);
	for (let i = 0; i < 2 ** power; i++) sum = hash(hasher, sum, password);
	// Here the first byte is the lowest.
	return Array.from({ length: 6 }, (_, i) => letters([...sum.subarray(i * 3, i * 3 + 3)].reduce((n, b, at) => n + b * 256 ** at, 0), i < 5 ? 4 : 2)).join('');
}
