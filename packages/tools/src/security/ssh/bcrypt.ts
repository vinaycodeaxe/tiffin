/** bcrypt_pbkdf, which OpenSSH locks private keys with (OpenBSD's bcrypt_pbkdf.c): bcrypt, made for keys of any length. */
import { concat, type Bytes } from '../der';
import { put } from './wire';

/**
 * Blowfish starts from the digits of pi after the comma, as 18 + 1024 numbers of 32 bits. Working them out takes a few
 * milliseconds, and saves a table of 8 KB.
 */
let start: Uint32Array<ArrayBuffer> | undefined;
function digits(): Uint32Array<ArrayBuffer> {
	if (start) return start;
	const count = 18 + 1024;
	const bits = BigInt(count * 32 + 64);
	// Machin's formula: 16 · atan(1/5) − 4 · atan(1/239).
	const atan = (n: bigint) => {
		let power = (1n << bits) / n;
		let sum = power;
		for (let i = 3n, sign = -1n; power; i += 2n, sign = -sign) {
			power /= n * n;
			sum += sign * (power / i);
		}
		return sum;
	};
	const hex = ((16n * atan(5n) - 4n * atan(239n) - (3n << bits)) >> 64n).toString(16).padStart(count * 8, '0');
	return (start = Uint32Array.from({ length: count }, (_, i) => parseInt(hex.slice(i * 8, i * 8 + 8), 16)));
}

/** All numbers of Blowfish in one list: 18 for its rounds, then four tables of 256. */
const SIZE = 18 + 1024;
/** The other half of what `encipher` returns. */
let other = 0;
function encipher(s: Uint32Array, left: number, right: number): number {
	let l = left ^ s[0]!;
	let r = right;
	for (let i = 1; i < 17; i += 2) {
		r ^= ((((s[18 + (l >>> 24)]! + s[274 + ((l >>> 16) & 255)]!) ^ s[530 + ((l >>> 8) & 255)]!) + s[786 + (l & 255)]!) | 0) ^ s[i]!;
		l ^= ((((s[18 + (r >>> 24)]! + s[274 + ((r >>> 16) & 255)]!) ^ s[530 + ((r >>> 8) & 255)]!) + s[786 + (r & 255)]!) | 0) ^ s[i + 1]!;
	}
	other = l;
	return r ^ s[17]!;
}
const NONE = new Uint32Array(16);
function expand(s: Uint32Array, key: Uint32Array, salt: Uint32Array = NONE): void {
	for (let i = 0; i < 18; i++) s[i]! ^= key[i % 16]!;
	let l = 0;
	let r = 0;
	for (let i = 0; i < SIZE; i += 2) {
		l = encipher(s, l ^ salt[i % 16]!, r ^ salt[(i + 1) % 16]!);
		r = other;
		s[i] = l;
		s[i + 1] = r;
	}
}
const words = (bytes: Uint8Array): Uint32Array<ArrayBuffer> => Uint32Array.from({ length: bytes.length / 4 }, (_, i) => new DataView(bytes.buffer, bytes.byteOffset).getUint32(i * 4));
function hash(key: Uint32Array, salt: Uint32Array): Bytes {
	const s = digits().slice();
	expand(s, key, salt);
	for (let i = 0; i < 64; i++) {
		expand(s, salt);
		expand(s, key);
	}
	const block = words(new TextEncoder().encode('OxychromaticBlowfishSwatDynamite'));
	for (let i = 0; i < 64; i++)
		for (let at = 0; at < 8; at += 2) {
			block[at] = encipher(s, block[at]!, block[at + 1]!);
			block[at + 1] = other;
		}
	const out = new Uint8Array(32);
	block.forEach((word, i) => new DataView(out.buffer).setUint32(i * 4, word, true));
	return out;
}
const sha512 = async (bytes: Uint8Array) => new Uint8Array(await crypto.subtle.digest('SHA-512', bytes.slice()));

export async function bcryptPbkdf(passphrase: Uint8Array, salt: Uint8Array, rounds: number, length: number): Promise<Bytes> {
	const key = new Uint8Array(length);
	const stride = Math.ceil(length / 32);
	const secret = words(await sha512(passphrase));
	for (let block = 0; block < stride; block++) {
		// Waiting for each SHA-512 also lets the page do something else.
		let last = hash(secret, words(await sha512(concat(salt, put.number(block + 1)))));
		const sum = last.slice();
		for (let i = 1; i < rounds; i++) {
			last = hash(secret, words(await sha512(last)));
			for (let j = 0; j < 32; j++) sum[j]! ^= last[j]!;
		}
		for (let j = 0; j * stride + block < length && j < 32; j++) key[j * stride + block] = sum[j]!;
	}
	return key;
}
