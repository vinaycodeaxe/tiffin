/** Private keys for certificates: making them, writing them with or without a passphrase, and finding the public key that belongs to one. */
import { ToolError, uiLabel } from '@tiffin/core';
import { base64ToBytes, bytesToBase64 } from '../../lib/codec';
import { bits, BITS, children, concat, expect, hex, inside, INTEGER, OCTETS, oid, readNode, SEQUENCE, write, type Bytes, type Node } from '../der';

export type KeyKind = 'p256' | 'p384' | 'rsa2048' | 'rsa3072' | 'rsa4096' | 'ed25519';
export interface KeyPair {
	/** PKCS #8, and the public half as certificates have it. */
	private: Bytes;
	public: Bytes;
}

const RSA = '1.2.840.113549.1.1';
const EC = '1.2.840.10045.2.1';
const ED25519 = '1.3.101.112';
const CURVES: Record<string, { name: string; hash: string; signature: string; size: number }> = {
	'1.2.840.10045.3.1.7': { name: 'P-256', hash: 'SHA-256', signature: '1.2.840.10045.4.3.2', size: 32 },
	'1.3.132.0.34': { name: 'P-384', hash: 'SHA-384', signature: '1.2.840.10045.4.3.3', size: 48 },
	'1.3.132.0.35': { name: 'P-521', hash: 'SHA-512', signature: '1.2.840.10045.4.3.4', size: 66 }
};
const MAKE: Record<KeyKind, RsaHashedKeyGenParams | EcKeyGenParams | Algorithm> = {
	p256: { name: 'ECDSA', namedCurve: 'P-256' }, p384: { name: 'ECDSA', namedCurve: 'P-384' }, ed25519: { name: 'Ed25519' },
	...Object.fromEntries([2048, 3072, 4096].map((modulusLength) => [`rsa${modulusLength}`, { name: 'RSASSA-PKCS1-v1_5', modulusLength, publicExponent: Uint8Array.of(1, 0, 1), hash: 'SHA-256' }])) as Record<'rsa2048' | 'rsa3072' | 'rsa4096', RsaHashedKeyGenParams>
};

export async function makeKey(kind: KeyKind): Promise<KeyPair> {
	const pair = (await crypto.subtle.generateKey(MAKE[kind], true, ['sign', 'verify'])) as CryptoKeyPair;
	const [secret, open] = await Promise.all([crypto.subtle.exportKey('pkcs8', pair.privateKey), crypto.subtle.exportKey('spki', pair.publicKey)]);
	return { private: new Uint8Array(secret), public: new Uint8Array(open) };
}
/** Older browsers don't have this kind. */
export const canEd25519 = () => crypto.subtle.generateKey({ name: 'Ed25519' }, false, ['sign', 'verify']).then(() => true, () => false);

export const pem = (label: string, der: Uint8Array) => `-----BEGIN ${label}-----\n${bytesToBase64(der).replace(/.{1,64}/g, '$&\n')}-----END ${label}-----\n`;

// ── Signing ─────────────────────────────────────────────────────────

export interface Signer {
	/** How it signs, as certificates name it. */
	algorithm: Bytes;
	sign(bytes: Uint8Array): Promise<Bytes>;
}
export async function signer({ private: secret, public: open }: KeyPair): Promise<Signer> {
	const [algorithm] = inside(readNode(open), SEQUENCE);
	const [type, params] = inside(algorithm, SEQUENCE);
	const id = oid(type);
	const use = async (importing: AlgorithmIdentifier | EcKeyImportParams | RsaHashedImportParams, signing: AlgorithmIdentifier | EcdsaParams, bytes: Uint8Array) =>
		new Uint8Array(await crypto.subtle.sign(signing, await crypto.subtle.importKey('pkcs8', secret, importing, false, ['sign']), bytes.slice()));
	if (id === `${RSA}.1`) return { algorithm: write.sequence(write.oid(`${RSA}.11`), write.nothing()), sign: (bytes) => use({ name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, 'RSASSA-PKCS1-v1_5', bytes) };
	if (id === ED25519) return { algorithm: write.sequence(write.oid(ED25519)), sign: (bytes) => use('Ed25519', 'Ed25519', bytes) };
	const curve = id === EC ? CURVES[oid(params)] : undefined;
	if (!curve) throw new ToolError(UNKNOWN);
	return {
		algorithm: write.sequence(write.oid(curve.signature)),
		async sign(bytes) {
			// Browsers give two numbers in a row. Certificates want each as an element.
			const both = await use({ name: 'ECDSA', namedCurve: curve.name }, { name: 'ECDSA', hash: curve.hash }, bytes);
			return write.sequence(write.integer(both.subarray(0, curve.size)), write.integer(both.subarray(curve.size)));
		}
	};
}

// ── With a passphrase ────────────────────────────────────────────────

const PBES2 = '1.2.840.113549.1.5.13';
const PBKDF2 = '1.2.840.113549.1.5.12';
const HMACS: Record<string, string> = { '1.2.840.113549.2.7': 'SHA-1', '1.2.840.113549.2.9': 'SHA-256', '1.2.840.113549.2.10': 'SHA-384', '1.2.840.113549.2.11': 'SHA-512' };
const AES: Record<string, number> = { '2.16.840.1.101.3.4.1.2': 16, '2.16.840.1.101.3.4.1.22': 24, '2.16.840.1.101.3.4.1.42': 32 };

async function derive(passphrase: string, salt: Uint8Array, iterations: number, hash: string, bytes: number, usage: 'encrypt' | 'decrypt') {
	const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(passphrase), 'PBKDF2', false, ['deriveKey']);
	return crypto.subtle.deriveKey({ name: 'PBKDF2', salt: salt.slice(), iterations, hash }, base, { name: 'AES-CBC', length: bytes * 8 }, false, [usage]);
}
/** AES-256 with a key from PBKDF2, as OpenSSL 3 does it by default, but with more rounds. Returns how, and the locked bytes. */
export async function lock(bytes: Uint8Array, passphrase: string, iterations = 600_000): Promise<{ how: Bytes; locked: Bytes }> {
	const salt = crypto.getRandomValues(new Uint8Array(16));
	const iv = crypto.getRandomValues(new Uint8Array(16));
	const key = await derive(passphrase, salt, iterations, 'SHA-256', 32, 'encrypt');
	return {
		how: write.sequence(
			write.oid(PBES2),
			write.sequence(
				write.sequence(write.oid(PBKDF2), write.sequence(write.octets(salt), write.integer(iterations), write.sequence(write.oid('1.2.840.113549.2.9'), write.nothing()))),
				write.sequence(write.oid('2.16.840.1.101.3.4.1.42'), write.octets(iv))
			)
		),
		locked: new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-CBC', iv }, key, bytes.slice()))
	};
}
export async function keyFile(key: KeyPair, passphrase = ''): Promise<string> {
	if (!passphrase) return pem('PRIVATE KEY', key.private);
	const { how, locked } = await lock(key.private, passphrase);
	return pem('ENCRYPTED PRIVATE KEY', write.sequence(how, write.octets(locked)));
}

const UNKNOWN = uiLabel('This kind of private key can’t be used here. RSA, ECDSA and Ed25519 keys work.');
const DAMAGED = uiLabel('This private key is damaged or cut short. Copy the whole block again.');
export const WRONG = uiLabel('The passphrase doesn’t fit this key.');
/** The key has a passphrase, and none was given. */
export class Locked extends ToolError {
	constructor() {
		super(uiLabel('This key has a passphrase. Enter it to go on.'));
	}
}

async function unlock(node: Node, passphrase: string): Promise<Uint8Array> {
	const [how, locked] = inside(node, SEQUENCE);
	const [scheme, settings] = inside(how, SEQUENCE);
	const [derivation, cipher] = oid(scheme) === PBES2 ? inside(settings, SEQUENCE) : [];
	const [kdf, params] = derivation ? inside(derivation, SEQUENCE) : [];
	const [type, iv] = cipher ? inside(cipher, SEQUENCE) : [];
	const size = type && AES[oid(type)];
	const fields = kdf && oid(kdf) === PBKDF2 ? inside(params, SEQUENCE) : [];
	const prf = fields.find((f) => f.tag === SEQUENCE);
	const hash = HMACS[prf ? oid(children(prf)[0]) : '1.2.840.113549.2.7'];
	if (!fields.length || !size || !hash) throw new ToolError(UNKNOWN);
	if (!passphrase) throw new Locked();
	const rounds = expect(fields[1], INTEGER).body.reduce((n, b) => n * 256 + b, 0);
	if (!(rounds > 0 && rounds <= 20_000_000)) throw new ToolError(DAMAGED);
	const key = await derive(passphrase, expect(fields[0], OCTETS).body, rounds, hash, size, 'decrypt');
	return opened({ name: 'AES-CBC', iv: expect(iv, OCTETS).body.slice() }, key, expect(locked, OCTETS).body);
}
async function opened(how: AesCbcParams, key: CryptoKey, bytes: Uint8Array): Promise<Uint8Array> {
	try {
		return new Uint8Array(await crypto.subtle.decrypt(how, key, bytes.slice()));
	} catch {
		throw new ToolError(WRONG);
	}
}
/** "Proc-Type: 4,ENCRYPTED", as OpenSSL wrote it until version 1.1. The key comes from a single round of MD5. */
async function unlockOld(text: string, passphrase: string): Promise<Uint8Array> {
	const [, size, iv] = /DEK-Info:\s*AES-(128|192|256)-CBC,([\dA-F]{32})/i.exec(text) ?? [];
	if (!size) throw new ToolError(UNKNOWN);
	if (!passphrase) throw new Locked();
	const { createMD5 } = await import('hash-wasm');
	const md5 = await createMD5();
	const start = Uint8Array.from(iv!.match(/../g)!, (b) => parseInt(b, 16));
	const word = new TextEncoder().encode(passphrase);
	let made: Uint8Array = new Uint8Array(0);
	for (let last: Uint8Array = made; made.length < Number(size) / 8; made = concat(made, last)) last = md5.init().update(concat(last, word, start.subarray(0, 8))).digest('binary');
	const key = await crypto.subtle.importKey('raw', made.slice(0, Number(size) / 8), 'AES-CBC', false, ['decrypt']);
	return opened({ name: 'AES-CBC', iv: start }, key, base64ToBytes(text.slice(text.indexOf('\n', text.indexOf('DEK-Info'))).replace(/[^A-Za-z\d+/=]/g, '')));
}

// ── Reading ─────────────────────────────────────────────────────────

export interface Block {
	at: number;
	/** With its first and last line. */
	text: string;
	body: string;
	start: RegExpExecArray;
}
/**
 * What's between each beginning and its end in a text. `end` is an expression for the end that belongs to a beginning. The
 * text is gone through once, whatever it holds. A beginning with another one before its end is cut short, and left out.
 */
export function blocks(text: string, begin: RegExp, end: (start: RegExpExecArray) => string): Block[] {
	const found: Block[] = [];
	const starts = new RegExp(begin, `${begin.flags}g`);
	const stops = new Map<string, RegExpExecArray | null>();
	for (let start = starts.exec(text), next; start; start = next) {
		const from = start.index + start[0].length;
		const close = end(start);
		let stop = stops.get(close);
		if (stop === undefined || (stop && stop.index < from)) {
			const ends = new RegExp(close, `${begin.flags}g`);
			ends.lastIndex = from;
			stops.set(close, (stop = ends.exec(text)));
		}
		next = starts.exec(text);
		if (stop && !(next && next.index < stop.index)) found.push({ at: start.index, start, body: text.slice(from, stop.index), text: text.slice(start.index, stop.index + stop[0].length) });
	}
	return found;
}
/** The private keys in a text. */
export const privateBlocks = (text: string): Block[] => blocks(text, /-----BEGIN ((?:RSA |EC |ENCRYPTED |DSA |OPENSSH )?PRIVATE KEY)-----/, ([, label]) => `-----END ${label}-----`);
export const withoutPrivate = (text: string): string => without(text, privateBlocks(text));
/** The same text, with something else in place of each block. */
export function without(text: string, list: Block[], instead: (block: string) => string = () => ''): string {
	const parts: string[] = [];
	let from = 0;
	for (const block of list) {
		if (block.at < from) continue;
		parts.push(text.slice(from, block.at), instead(block.text));
		from = block.at + block.text.length;
	}
	return [...parts, text.slice(from)].join('');
}

/** The first private key in a text, or in the bytes of a .key or .der file. */
export async function readKey(input: string | Uint8Array, passphrase = ''): Promise<KeyPair> {
	try {
		if (typeof input !== 'string') return await fromBytes(input, passphrase);
		const [block] = privateBlocks(input);
		if (!block) throw new ToolError(DAMAGED);
		const { body, start: [, label] } = block;
		if (label!.startsWith('OPENSSH')) {
			const { pemFile, readOpenssh } = await import('../ssh/keys');
			const { key } = await readOpenssh(block.text, passphrase);
			if (!key) throw new Locked();
			return await readKey(await pemFile(key));
		}
		if (/Proc-Type:\s*4,\s*ENCRYPTED/.test(body)) return await fromBytes(await unlockOld(body, passphrase), '');
		return await fromBytes(base64ToBytes(body.replace(/\s/g, '')), passphrase);
	} catch (error) {
		throw error instanceof Locked || (error instanceof ToolError && (error.detail === UNKNOWN || error.detail === WRONG)) ? error : new ToolError(DAMAGED);
	}
}
async function fromBytes(bytes: Uint8Array, passphrase: string): Promise<KeyPair> {
	const node = readNode(bytes);
	const parts = inside(node, SEQUENCE);
	if (parts[0]?.tag === SEQUENCE) return fromBytes(await unlock(node, passphrase), '');
	// PKCS #1: a version, then nine numbers of RSA. SEC 1: a version, the number itself, the curve and the public point.
	if (parts[1]?.tag === INTEGER && parts.length >= 9) return wrap(write.sequence(write.oid(`${RSA}.1`), write.nothing()), node.all);
	if (parts[1]?.tag === OCTETS) return wrap(write.sequence(write.oid(EC), children(expect(parts.find((p) => p.tag === 0xa0), 0xa0))[0]!.all), node.all);
	const [type, params] = inside(parts[1], SEQUENCE);
	if (oid(type) !== EC) return { private: node.all.slice(), public: await publicOf(parts) };
	// Browsers want the name of the curve, and only there.
	const id = curveOf(params);
	const open = await publicOf(parts);
	const [, number] = inside(readNode(expect(parts[2], OCTETS).body), SEQUENCE);
	const point = write.tagged(1, write.bits(bits(inside(readNode(open), SEQUENCE)[1])));
	return { private: write.sequence(write.integer(0), write.sequence(write.oid(EC), write.oid(id)), write.octets(write.sequence(write.integer(1), expect(number, OCTETS).all, point))), public: open };
}
/** The name of a curve, also where a program has written down all its numbers, as OpenSSL on a Mac does. */
function curveOf(params: Node | undefined): string {
	if (params?.tag !== SEQUENCE) return oid(params);
	const [, field, curve, base] = children(params);
	const number = (node: Node | undefined) => BigInt(`0x${hex(expect(node, node?.tag === OCTETS ? OCTETS : INTEGER).body, '') || '0'}`);
	const prime = number(inside(field, SEQUENCE)[1]);
	const size = Math.ceil(prime.toString(16).length / 2);
	const found = Object.entries(CURVES).find(([, c]) => {
		const [p, x, y] = POINTS[c.name]!;
		return prime === p && number(inside(curve, SEQUENCE)[0]) === p - 3n && number(base) === (4n << BigInt(size * 16)) + (x << BigInt(size * 8)) + y;
	});
	if (!found) throw new ToolError(UNKNOWN);
	return found[0];
}
/** A public key as certificates have it, with the name of its curve. */
export function named(open: Uint8Array): Uint8Array {
	try {
		const [algorithm, key] = inside(readNode(open), SEQUENCE);
		const [type, params] = inside(algorithm, SEQUENCE);
		return oid(type) === EC && params?.tag === SEQUENCE ? write.sequence(write.sequence(write.oid(EC), write.oid(curveOf(params))), key!.all) : open;
	} catch {
		return open;
	}
}
const wrap = async (algorithm: Bytes, key: Uint8Array): Promise<KeyPair> => fromBytes(write.sequence(write.integer(0), algorithm, write.octets(key)), '');

async function publicOf([, algorithm, secret]: Node[]): Promise<Bytes> {
	const [type, params] = inside(algorithm, SEQUENCE);
	const { body } = expect(secret, OCTETS);
	switch (oid(type)) {
		case `${RSA}.1`: {
			const [, modulus, exponent] = inside(readNode(body), SEQUENCE);
			return write.sequence(write.sequence(write.oid(`${RSA}.1`), write.nothing()), write.bits(write.sequence(expect(modulus, INTEGER).all, expect(exponent, INTEGER).all)));
		}
		case EC: {
			const id = curveOf(params);
			const curve = CURVES[id];
			if (!curve) throw new ToolError(UNKNOWN);
			const fields = inside(readNode(body), SEQUENCE);
			const point = fields.find((f) => f.tag === 0xa1);
			if (expect(fields[1], OCTETS).body.length > curve.size) throw new ToolError(DAMAGED);
			// Java leaves the public point out.
			const open = point ? bits(expect(children(point)[0], BITS)) : pointOf(expect(fields[1], OCTETS).body, curve.name, curve.size);
			return write.sequence(write.sequence(write.oid(EC), write.oid(id)), write.bits(open));
		}
		case ED25519: {
			const key = await crypto.subtle.importKey('pkcs8', write.sequence(write.integer(0), algorithm!.all, secret!.all), 'Ed25519', true, ['sign']);
			const { x = '' } = await crypto.subtle.exportKey('jwk', key);
			return write.sequence(write.sequence(write.oid(ED25519)), write.bits(base64ToBytes(x.replace(/-/g, '+').replace(/_/g, '/'))));
		}
		default: throw new ToolError(UNKNOWN);
	}
}

/** The prime of each curve, and the point that all others are multiples of (FIPS 186-5). */
const POINTS: Record<string, [p: bigint, x: bigint, y: bigint]> = {
	'P-256': [0xffffffff00000001000000000000000000000000ffffffffffffffffffffffffn, 0x6b17d1f2e12c4247f8bce6e563a440f277037d812deb33a0f4a13945d898c296n, 0x4fe342e2fe1a7f9b8ee7eb4a7c0f9e162bce33576b315ececbb6406837bf51f5n],
	'P-384': [0xfffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffeffffffff0000000000000000ffffffffn, 0xaa87ca22be8b05378eb1c71ef320ad746e1d3b628ba79b9859f741e082542a385502f25dbf55296c3a545e3872760ab7n, 0x3617de4a96262c6f5d9e98bf9292dc29f8f41dbd289a147ce9da3113b5f0b8c00a60b1ce1d7e819d7a431d7c90ea0e5fn],
	'P-521': [2n ** 521n - 1n, 0x00c6858e06b70404e9cd9e3ecb662395b4429c648139053fb521f828af606b4d3dbaa14b5e77efe75928fe1dc127a2ffa8de3348b3c1856a429bf97e7e31c2e5bd66n, 0x011839296a789a3bc0045c8a5fb42c7d1bd998f54449579b446817afbd17273e662c97ee72995ef42640c550b9013fad0761353c7086a272c24088be94769fd16650n]
};
/** The public point of a private number, for a key that somebody already has. */
function pointOf(secret: Uint8Array, name: string, size: number): Bytes {
	const [p, gx, gy] = POINTS[name]!;
	const mod = (n: bigint) => ((n % p) + p) % p;
	const inverse = (n: bigint) => {
		let [a, b, x, y] = [mod(n), p, 1n, 0n];
		while (a > 1n) {
			const q = b / a;
			[a, b, x, y] = [b - q * a, a, y - q * x, x];
		}
		return mod(x);
	};
	type Point = [bigint, bigint] | null;
	const add = (a: Point, b: Point): Point => {
		if (!a || !b) return a ?? b;
		if (a[0] === b[0] && a[1] !== b[1]) return null;
		const slope = mod(a[0] === b[0] ? (3n * a[0] * a[0] - 3n) * inverse(2n * a[1]) : (b[1] - a[1]) * inverse(b[0] - a[0]));
		const x = mod(slope * slope - a[0] - b[0]);
		return [x, mod(slope * (a[0] - x) - a[1])];
	};
	let sum: Point = null;
	let double: Point = [gx, gy];
	for (let n = BigInt(`0x${[...secret].map((b) => b.toString(16).padStart(2, '0')).join('')}`); n; n >>= 1n) {
		if (n & 1n) sum = add(sum, double);
		double = add(double, double);
	}
	if (!sum) throw new ToolError(DAMAGED);
	return Uint8Array.from(`04${sum.map((n) => n.toString(16).padStart(size * 2, '0')).join('')}`.match(/../g)!, (b) => parseInt(b, 16));
}
