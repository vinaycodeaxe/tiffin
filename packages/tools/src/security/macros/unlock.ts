/**
 * Office files since 2007 that are locked with a password (MS-OFFCRYPTO). The password is needed: nothing is guessed.
 * Excel has one of its own, and opens such a file without asking. Harmful files use it, because virus scanners see only noise.
 */
import type { CfbEntry } from '../../lib/cfb';
import { Unreadable, viewOf } from '../archive';
import { attributes, textOf } from './links';

interface Hash { (...parts: Uint8Array[]): Uint8Array }

async function hashing(name: string): Promise<Hash> {
	const all = await import('hash-wasm');
	const make = { SHA1: all.createSHA1, SHA256: all.createSHA256, SHA384: all.createSHA384, SHA512: all.createSHA512 }[name.replace('-', '').toUpperCase()];
	if (!make) throw new Unreadable();
	const hasher = await make();
	return (...parts) => {
		hasher.init();
		for (const part of parts) hasher.update(part);
		return hasher.digest('binary');
	};
}

const count = (n: number) => {
	const bytes = new Uint8Array(4);
	viewOf(bytes).setUint32(0, n, true);
	return bytes;
};
const wide = (text: string) => {
	const bytes = new Uint8Array(text.length * 2);
	for (let i = 0; i < text.length; i++) viewOf(bytes).setUint16(i * 2, text.charCodeAt(i), true);
	return bytes;
};
const same = (a: Uint8Array, b: Uint8Array) => a.length > 0 && a.every((value, i) => value === b[i]);
const fit = (bytes: Uint8Array, size: number, fill: number) => {
	const out = new Uint8Array(size).fill(fill);
	out.set(bytes.subarray(0, size));
	return out;
};

/** Blocks that depend on the one before them. Browsers want padding after the last, which Office doesn't write. */
async function decrypt(key: Uint8Array, iv: Uint8Array, data: Uint8Array): Promise<Uint8Array<ArrayBuffer>> {
	if (!data.length || data.length % 16) throw new Unreadable();
	const own = await crypto.subtle.importKey('raw', new Uint8Array(key), 'AES-CBC', false, ['encrypt', 'decrypt']);
	const padding = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-CBC', iv: new Uint8Array(data.subarray(-16)) }, own, new Uint8Array()));
	const padded = new Uint8Array(data.length + 16);
	padded.set(data);
	padded.set(padding, data.length);
	return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-CBC', iv: new Uint8Array(iv) }, own, padded));
}
/** Blocks that don't. */
async function decryptEach(key: Uint8Array, data: Uint8Array): Promise<Uint8Array<ArrayBuffer>> {
	const out = await decrypt(key, new Uint8Array(16), data);
	for (let i = 16; i < out.length; i++) out[i]! ^= data[i - 16]!;
	return out;
}

const bytesOf = (base64 = '') => Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
/** Slow on purpose: it makes trying out passwords expensive. A damaged file could ask for billions of rounds. */
const MAX_ROUNDS = 10_000_000;

/** What's inside, or null if the password is wrong. */
export async function unlock(root: CfbEntry, password: string): Promise<Uint8Array<ArrayBuffer> | null> {
	const read = (name: string) => root.children.find((entry) => entry.name.toLowerCase() === name)?.read?.();
	const [info, content] = [read('encryptioninfo'), read('encryptedpackage')];
	if (!info || !content || info.length < 12 || content.length < 24) throw new Unreadable();
	const view = viewOf(info);
	const [major, minor] = [view.getUint16(0, true), view.getUint16(2, true)];
	const size = viewOf(content).getUint32(0, true);
	// What's locked comes in whole blocks. The size says where it ends.
	const data = content.subarray(8, 8 + Math.floor((content.length - 8) / 16) * 16);
	const newest = major === 4 && minor === 4;
	if (!newest && minor !== 2) throw new Unreadable();
	const opened = await (newest ? agile(textOf(info.subarray(8)), data, password) : standard(info, data, password));
	return opened && opened.subarray(0, Math.min(size, opened.length));
}

/** Since 2010. */
async function agile(xml: string, data: Uint8Array, password: string): Promise<Uint8Array<ArrayBuffer> | null> {
	const tag = (name: string) => attributes(new RegExp(`<(?:\\w+:)?${name}\\b[^>]*>`).exec(xml)?.[0] ?? '');
	const [whole, own] = [tag('keyData'), tag('encryptedKey')];
	const rounds = Number(own.spincount);
	if (whole.cipheralgorithm !== 'AES' || own.cipheralgorithm !== 'AES' || whole.cipherchaining !== 'ChainingModeCBC' || !(rounds <= MAX_ROUNDS)) throw new Unreadable();
	const hash = await hashing(own.hashalgorithm ?? '');
	const salt = bytesOf(own.saltvalue);
	let key = hash(salt, wide(password));
	for (let i = 0; i < rounds; i++) key = hash(count(i), key);
	const open = (purpose: number[], value: string | undefined) => decrypt(fit(hash(key, Uint8Array.from(purpose)), Number(own.keybits) / 8, 0x36), fit(salt, 16, 0x36), bytesOf(value));
	const check = await open([0xfe, 0xa7, 0xd2, 0x76, 0x3b, 0x4b, 0x9e, 0x79], own.encryptedverifierhashinput);
	const expected = await open([0xd7, 0xaa, 0x0f, 0x6d, 0x30, 0x61, 0x34, 0x4e], own.encryptedverifierhashvalue);
	if (!same(hash(check.subarray(0, Number(own.saltsize))), expected)) return null;
	const inner = (await open([0x14, 0x6e, 0x0b, 0xe7, 0xab, 0xac, 0xd0, 0xd6], own.encryptedkeyvalue)).subarray(0, Number(whole.keybits) / 8);
	const start = await hashing(whole.hashalgorithm ?? '');
	const seed = bytesOf(whole.saltvalue);
	const first = (piece: number) => fit(start(seed, count(piece)), 16, 0x36);
	const out = await decrypt(inner, first(0), data);
	// Every 4096 bytes start anew. Read in one go, only the first block of each is wrong, and it's known how.
	for (let at = 4096, piece = 1; at < out.length; at += 4096, piece++) {
		const iv = first(piece);
		for (let i = 0; i < 16; i++) out[at + i]! ^= data[at - 16 + i]! ^ iv[i]!;
	}
	return out;
}

/** Office 2007, and some programs still. */
async function standard(info: Uint8Array, data: Uint8Array, password: string): Promise<Uint8Array<ArrayBuffer> | null> {
	const view = viewOf(info);
	const header = 12;
	const verifier = header + view.getUint32(8, true);
	const [kind, bits] = [view.getUint32(header + 8, true), view.getUint32(header + 16, true)];
	// AES with 128, 192 or 256 bits.
	if (![0x660e, 0x660f, 0x6610].includes(kind) || ![128, 192, 256].includes(bits)) throw new Unreadable();
	const hash = await hashing('SHA1');
	let key = hash(info.subarray(verifier + 4, verifier + 20), wide(password));
	for (let i = 0; i < 50_000; i++) key = hash(count(i), key);
	key = hash(key, count(0));
	const mixed = (value: number) => hash(Uint8Array.from({ length: 64 }, (_, i) => value ^ (key[i] ?? 0)));
	const real = new Uint8Array(40);
	real.set(mixed(0x36));
	real.set(mixed(0x5c), 20);
	const own = real.subarray(0, bits / 8);
	const check = await decryptEach(own, info.subarray(verifier + 20, verifier + 36));
	const expected = await decryptEach(own, info.subarray(verifier + 40, verifier + 72));
	return same(hash(check), expected) ? decryptEach(own, data) : null;
}
