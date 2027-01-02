/** SSH keys: making them, and their files for OpenSSH and for programs that read PEM. */
import { ToolError, uiLabel } from '@tiffin/core';
import { base64ToBytes, bytesToBase64 } from '../../lib/codec';
import { BITS, bits, concat, expect, inside, INTEGER, OCTETS, oid, readNode, SEQUENCE, write, type Bytes } from '../der';
import { keyFile, Locked, makeKey, readKey, type KeyPair } from '../pki/keys';
import { bcryptPbkdf } from './bcrypt';
import { ed25519Public } from './ed25519';
import { damaged, plain, put, Reader, utf8 } from './wire';

export type SshKind = 'ed25519' | 'rsa3072' | 'rsa4096' | 'p256' | 'p384';
type Curve = 'nistp256' | 'nistp384' | 'nistp521';
/** Everything a private key consists of. The public half can be worked out from it. */
export type Secret =
	| { kind: 'ed25519'; seed: Bytes; open: Bytes }
	| { kind: 'rsa'; n: Bytes; e: Bytes; d: Bytes; p: Bytes; q: Bytes; qi: Bytes }
	| { kind: 'ecdsa'; curve: Curve; point: Bytes; d: Bytes };
export interface SshKey {
	secret: Secret;
	comment: string;
}

export const UNKNOWN = uiLabel('This kind of private key can’t be used here. RSA, ECDSA and Ed25519 keys work.');
export const WRONG = uiLabel('The passphrase doesn’t fit this key.');
const CURVES: Record<string, { curve: Curve; size: number }> = {
	'1.2.840.10045.3.1.7': { curve: 'nistp256', size: 32 }, '1.3.132.0.34': { curve: 'nistp384', size: 48 }, '1.3.132.0.35': { curve: 'nistp521', size: 66 }
};

export async function makeSecret(kind: SshKind): Promise<Secret> {
	if (kind !== 'ed25519') return fromPair(await makeKey(kind));
	const seed = crypto.getRandomValues(new Uint8Array(32));
	return { kind, seed, open: await ed25519Public(seed) };
}

// ── The public half ─────────────────────────────────────────────────────

export const typeOf = (s: Secret) => (s.kind === 'ecdsa' ? `ecdsa-sha2-${s.curve}` : `ssh-${s.kind}`);
export function publicBlob(s: Secret): Bytes {
	if (s.kind === 'ed25519') return concat(put.string(typeOf(s)), put.string(s.open));
	if (s.kind === 'rsa') return concat(put.string(typeOf(s)), put.big(s.e), put.big(s.n));
	return concat(put.string(typeOf(s)), put.string(s.curve), put.string(s.point));
}
/** One line, as servers want it. */
export const publicLine = ({ secret, comment }: SshKey) => [typeOf(secret), bytesToBase64(publicBlob(secret)), comment].filter(Boolean).join(' ');
export const sha256Print = async (blob: Uint8Array) => `SHA256:${bytesToBase64(new Uint8Array(await crypto.subtle.digest('SHA-256', blob.slice()))).replace(/=+$/, '')}`;
/** How older programs show it. */
export async function md5Print(blob: Uint8Array): Promise<string> {
	const { md5 } = await import('hash-wasm');
	return `MD5:${(await md5(blob)).match(/../g)!.join(':')}`;
}

// ── From and to the files of other programs ──────────────────────────────

/** From PKCS #8 and the public half beside it. */
export function fromPair({ private: secret, public: open }: KeyPair): Secret {
	const [, algorithm, octets] = inside(readNode(secret), SEQUENCE);
	const [type, params] = inside(algorithm, SEQUENCE);
	const inner = readNode(expect(octets, OCTETS).body);
	const point = bits(expect(inside(readNode(open), SEQUENCE)[1], BITS)).slice();
	if (oid(type) === '1.3.101.112') return { kind: 'ed25519', seed: expect(inner, OCTETS).body.slice(), open: point };
	if (oid(type) === '1.2.840.113549.1.1.1') {
		const [, n, e, d, p, q, , , qi] = inside(inner, SEQUENCE).map((node) => plain(expect(node, INTEGER).body));
		return { kind: 'rsa', n: n!, e: e!, d: d!, p: p!, q: q!, qi: qi! };
	}
	const found = CURVES[oid(params)];
	if (!found) throw new ToolError(UNKNOWN);
	return { kind: 'ecdsa', curve: found.curve, point, d: plain(expect(inside(inner, SEQUENCE)[1], OCTETS).body) };
}
const big = (bytes: Uint8Array) => BigInt(`0x${[...bytes].map((b) => b.toString(16).padStart(2, '0')).join('') || '0'}`);
const bytesOf = (n: bigint) => {
	const hex = n.toString(16);
	return Uint8Array.from(hex.padStart(hex.length + (hex.length % 2), '0').match(/../g)!, (b) => parseInt(b, 16));
};
function toPair(s: Secret): KeyPair {
	const file = (algorithm: Bytes, key: Bytes): KeyPair => ({ private: write.sequence(write.integer(0), algorithm, write.octets(key)), public: new Uint8Array(0) });
	if (s.kind === 'ed25519') return file(write.sequence(write.oid('1.3.101.112')), write.octets(s.seed));
	if (s.kind === 'rsa') {
		const [d, p, q] = [big(s.d), big(s.p), big(s.q)];
		if (p < 2n || q < 2n) throw damaged();
		const numbers = [s.n, s.e, s.d, s.p, s.q, bytesOf(d % (p - 1n)), bytesOf(d % (q - 1n)), s.qi];
		return file(write.sequence(write.oid('1.2.840.113549.1.1.1'), write.nothing()), write.sequence(write.integer(0), ...numbers.map((n) => write.integer(n))));
	}
	const [id, { size }] = Object.entries(CURVES).find(([, c]) => c.curve === s.curve)!;
	const number = new Uint8Array(size);
	number.set(s.d, size - s.d.length);
	return file(write.sequence(write.oid('1.2.840.10045.2.1'), write.oid(id)), write.sequence(write.integer(1), write.octets(number), write.tagged(1, write.bits(s.point))));
}
/** PKCS #8 in PEM, for programs that don't know OpenSSH's own form. */
export const pemFile = ({ secret }: SshKey, passphrase = '') => keyFile(toPair(secret), passphrase);

// ── OpenSSH's own form (PROTOCOL.key) ────────────────────────────────────

const MAGIC = 'openssh-key-v1\0';
/** As many as ssh-keygen takes by default since version 9.4. */
const ROUNDS = 24;
const MOST_ROUNDS = 5000;

export async function opensshFile({ secret: s, comment }: SshKey, passphrase = '', rounds = ROUNDS): Promise<string> {
	const check = crypto.getRandomValues(new Uint8Array(4));
	const fields = s.kind === 'ed25519' ? [put.string(s.open), put.string(concat(s.seed, s.open))]
		: s.kind === 'rsa' ? [s.n, s.e, s.d, s.qi, s.p, s.q].map((n) => put.big(n))
		: [put.string(s.curve), put.string(s.point), put.big(s.d)];
	const list = concat(check, check, put.string(typeOf(s)), ...fields, put.string(comment));
	const size = passphrase ? 16 : 8;
	// Filled up with 1, 2, 3 … so that a wrong passphrase shows.
	const secret = concat(list, Uint8Array.from({ length: (size - (list.length % size)) % size }, (_, i) => i + 1));
	const salt = crypto.getRandomValues(new Uint8Array(16));
	const sealed = passphrase ? await ctr(await bcryptPbkdf(utf8(passphrase), salt, rounds, 48), 32, secret) : secret;
	const file = concat(
		utf8(MAGIC), put.string(passphrase ? 'aes256-ctr' : 'none'), put.string(passphrase ? 'bcrypt' : 'none'),
		put.string(passphrase ? concat(put.string(salt), put.number(rounds)) : ''), put.number(1), put.string(publicBlob(s)), put.string(sealed)
	);
	return `-----BEGIN OPENSSH PRIVATE KEY-----\n${bytesToBase64(file).replace(/.{1,70}/g, '$&\n')}-----END OPENSSH PRIVATE KEY-----\n`;
}
/** The key and the first counter come in a row. Locking and opening are the same. */
async function ctr(made: Uint8Array, size: number, data: Uint8Array): Promise<Bytes> {
	const key = await crypto.subtle.importKey('raw', made.slice(0, size), 'AES-CTR', false, ['encrypt']);
	return new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-CTR', counter: made.slice(size, size + 16), length: 128 }, key, data.slice()));
}
async function gcm(made: Uint8Array, size: number, data: Uint8Array): Promise<Bytes> {
	const key = await crypto.subtle.importKey('raw', made.slice(0, size), 'AES-GCM', false, ['decrypt']);
	try {
		return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: made.slice(size) }, key, data.slice()));
	} catch {
		throw new ToolError(WRONG);
	}
}
/** AES-CBC without the filling that browsers add and expect: put on for them, taken off again. */
export async function cbc(made: Uint8Array, size: number, data: Uint8Array, usage: 'encrypt' | 'decrypt'): Promise<Bytes> {
	const key = await crypto.subtle.importKey('raw', made.slice(0, size), 'AES-CBC', false, ['encrypt', 'decrypt']);
	const run = async (how: 'encrypt' | 'decrypt', iv: Uint8Array, bytes: Uint8Array) => new Uint8Array(await crypto.subtle[how]({ name: 'AES-CBC', iv: iv.slice() }, key, bytes.slice()));
	const iv = made.subarray(size, size + 16);
	if (usage === 'encrypt') return (await run('encrypt', iv, data)).slice(0, data.length);
	if (!data.length || data.length % 16) throw damaged();
	const end = await run('encrypt', data.subarray(-16), new Uint8Array(0));
	return run('decrypt', iv, concat(data, end));
}

export interface Opened {
	key: SshKey | null;
	/** The public half, which is readable even while the key is locked. */
	blob: Bytes;
	locked: boolean;
}
/** Gives the public half without a passphrase. Throws `Locked` only when `need` says that the key itself is wanted. */
export async function readOpenssh(pem: string, passphrase = ''): Promise<Opened> {
	const body = /-----BEGIN OPENSSH PRIVATE KEY-----([\s\S]*?)-----END OPENSSH PRIVATE KEY-----/.exec(pem)?.[1];
	let bytes: Uint8Array;
	try {
		bytes = base64ToBytes((body ?? '').replace(/\s/g, ''));
	} catch {
		throw damaged();
	}
	const file = new Reader(bytes);
	if (new TextDecoder().decode(file.take(Math.min(MAGIC.length, file.left))) !== MAGIC) throw damaged();
	const [cipher, kdf, options] = [file.text(), file.text(), file.string()];
	if (file.number() !== 1) throw damaged();
	const [blob, sealed] = [file.string(), file.string()];
	const locked = cipher !== 'none';
	if (locked && !passphrase) return { key: null, blob, locked };
	let list = sealed;
	if (locked) {
		const [, bitsOf, mode] = /^aes(128|256)-(ctr|cbc|gcm@openssh\.com)$/.exec(cipher) ?? [];
		if (!bitsOf || kdf !== 'bcrypt') throw new ToolError(UNKNOWN);
		const size = Number(bitsOf) / 8;
		const settings = new Reader(options);
		const [salt, rounds] = [settings.string(), settings.number()];
		if (!rounds || rounds > MOST_ROUNDS) throw damaged();
		const made = await bcryptPbkdf(utf8(passphrase), salt, rounds, size + (mode!.startsWith('gcm') ? 12 : 16));
		if (mode === 'ctr') list = await ctr(made, size, sealed);
		else if (mode === 'cbc') list = await cbc(made, size, sealed, 'decrypt');
		// Its proof comes after the list, without a length.
		else list = await gcm(made, size, concat(sealed, file.take(file.left)));
	}
	const inner = new Reader(list);
	if (inner.number() !== inner.number()) throw new ToolError(locked ? WRONG : damaged().detail);
	const type = inner.text();
	const big6 = () => Array.from({ length: 6 }, () => inner.big()) as [Bytes, Bytes, Bytes, Bytes, Bytes, Bytes];
	let secret: Secret;
	if (type === 'ssh-ed25519') {
		const [open, both] = [inner.string(), inner.string()];
		secret = { kind: 'ed25519', open, seed: both.slice(0, 32) };
	} else if (type === 'ssh-rsa') {
		const [n, e, d, qi, p, q] = big6();
		secret = { kind: 'rsa', n, e, d, p, q, qi };
	} else if (/^ecdsa-sha2-nistp(256|384|521)$/.test(type)) secret = { kind: 'ecdsa', curve: inner.text() as Curve, point: inner.string(), d: inner.big() };
	else throw new ToolError(UNKNOWN);
	return { key: { secret, comment: inner.text() }, blob, locked };
}

/** PEM from OpenSSL and older versions of ssh-keygen. It has no comment. */
export async function readPem(pem: string, passphrase = ''): Promise<SshKey> {
	return { secret: fromPair(await readKey(pem, passphrase)), comment: '' };
}
export { Locked };
