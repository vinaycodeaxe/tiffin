/** JSON Web Tokens (RFC 7519): checking and making signatures, and what's weak about one. */
import { phrase, ToolError, uiLabel, type UiMessage } from '@tiffin/core';
import { base64ToBytes, base64ToUtf8, bytesToBase64, decodeJwt, type JwtParts } from '../lib/codec';
import { write } from './der';
import { keyFile, makeKey, named, pem, privateBlocks, readKey, type KeyKind } from './pki/keys';

export type Claims = Record<string, unknown>;
interface How {
	kind: 'HMAC' | 'RSASSA-PKCS1-v1_5' | 'RSA-PSS' | 'ECDSA' | 'Ed25519';
	hash: string;
	/** Bytes of the hash, which a shared secret should have as well. */
	size: number;
	curve?: string;
	/** What to make for it. */
	pair?: KeyKind;
}
const rsa = (kind: How['kind'], size: number): How => ({ kind, hash: `SHA-${size * 8}`, size, pair: 'rsa2048' });
export const ALGORITHMS: Record<string, How> = {
	HS256: { kind: 'HMAC', hash: 'SHA-256', size: 32 }, HS384: { kind: 'HMAC', hash: 'SHA-384', size: 48 }, HS512: { kind: 'HMAC', hash: 'SHA-512', size: 64 },
	RS256: rsa('RSASSA-PKCS1-v1_5', 32), RS384: rsa('RSASSA-PKCS1-v1_5', 48), RS512: rsa('RSASSA-PKCS1-v1_5', 64),
	PS256: rsa('RSA-PSS', 32), PS384: rsa('RSA-PSS', 48), PS512: rsa('RSA-PSS', 64),
	ES256: { kind: 'ECDSA', hash: 'SHA-256', size: 32, curve: 'P-256', pair: 'p256' }, ES384: { kind: 'ECDSA', hash: 'SHA-384', size: 48, curve: 'P-384', pair: 'p384' }, ES512: { kind: 'ECDSA', hash: 'SHA-512', size: 64, curve: 'P-521' },
	EdDSA: { kind: 'Ed25519', hash: '', size: 0, pair: 'ed25519' }, Ed25519: { kind: 'Ed25519', hash: '', size: 0 }
};
const bytes = (text: string) => new TextEncoder().encode(text);
const url = (data: Uint8Array) => bytesToBase64(data, true);
/** Also from a whole header line, or with the quotes around it in a program. */
export const partsOf = (token: string) => token.trim().replace(/^["'`]+|["'`,;]+$/g, '').replace(/^(?:Authorization:\s*)?Bearer\s+/i, '').replace(/\s+/g, '').split('.');

export interface Opened {
	header: Claims;
	/** Missing when the token is encrypted (JWE). Only the first of its five parts is open. */
	parts?: JwtParts;
}
const deep = (value: unknown, left = 100): boolean => value !== null && typeof value === 'object' && (!left || Object.values(value).some((inner) => deep(inner, left - 1)));
/** What everybody can read in a token, or nothing when there is none yet. */
export function openToken(text: string): Opened | null {
	const list = partsOf(text);
	if (!list.some(Boolean)) return null;
	const encrypted = list.length === 5;
	if (list.length > 3 && !encrypted) throw new ToolError('A JWT has three parts separated by dots.');
	const parts = decodeJwt(encrypted ? `${list[0]}.e30` : list.join('.'));
	// Showing thousands of levels would stop the page.
	if (deep(parts.header) || deep(parts.payload)) throw new ToolError('This token has more than 100 levels inside each other. That’s too many to show.');
	return encrypted ? { header: parts.header } : { header: parts.header, parts };
}

const importing = ({ kind, hash, curve }: How) => (kind === 'ECDSA' ? { name: kind, namedCurve: curve! } : { name: kind, hash });
const signing = ({ kind, hash, size }: How) => (kind === 'ECDSA' ? { name: kind, hash } : kind === 'RSA-PSS' ? { name: kind, saltLength: size } : { name: kind });
const unfit = (alg: string) => new ToolError(phrase('This key isn’t of the kind that {alg} needs.', { alg }));

// ── Keys ────────────────────────────────────────────────────────────────

type Key = { jwk: JsonWebKey } | { spki: Uint8Array };
interface Listed extends JsonWebKey {
	kid?: string;
}
function fromJson(text: string): Listed[] | null {
	if (!/^\s*[{[]/.test(text)) return null;
	try {
		const data = JSON.parse(text) as { keys?: Listed[] } & Listed;
		const list = Array.isArray(data) ? (data as Listed[]) : Array.isArray(data.keys) ? data.keys : [data];
		return list.filter((k) => k && typeof k.kty === 'string').slice(0, 100);
	} catch {
		throw new ToolError('This JSON Web Key is damaged. Copy all of it again.');
	}
}
/** All that could have signed: the one that the token names, or else all in a list. */
async function openKeys(text: string, kid: unknown): Promise<Key[]> {
	const list = fromJson(text);
	if (list) {
		const own = list.filter((k) => k.kid !== undefined && k.kid === kid);
		// What a key is meant for would only get in the way of an import.
		return (own.length ? own : list).map(({ kty, n, e, crv, x, y }) => ({ jwk: JSON.parse(JSON.stringify({ kty, n, e, crv, x, y })) as JsonWebKey }));
	}
	if (privateBlocks(text).length) return [{ spki: (await readKey(text)).public }];
	if (/BEGIN CERTIFICATE/.test(text)) {
		// A large reader that few need here.
		const { readCertificates } = await import('./certificate');
		return [{ spki: named(readCertificates(text).items[0]!.key.der) }];
	}
	const [, old, body] = /-----BEGIN (RSA )?PUBLIC KEY-----([\s\S]*?)-----END/.exec(text) ?? [];
	if (!body) throw new ToolError('Paste a public key that starts with -----BEGIN PUBLIC KEY-----, a certificate, a JWK or a JWKS.');
	const der = base64ToBytes(body.replace(/\s/g, ''));
	return [{ spki: old ? write.sequence(write.sequence(write.oid('1.2.840.113549.1.1.1'), write.nothing()), write.bits(der)) : named(der) }];
}
/** The browser knows Ed25519 under its own name, and older ones not at all. */
async function imported(key: Key, how: How, alg: string): Promise<CryptoKey> {
	try {
		return 'jwk' in key
			? await crypto.subtle.importKey('jwk', key.jwk, importing(how), true, ['verify'])
			: await crypto.subtle.importKey('spki', key.spki.slice(), importing(how), true, ['verify']);
	} catch {
		throw unfit(alg);
	}
}

// ── Checking ─────────────────────────────────────────────────────────────

/** From the documentation of many libraries. Only the typed secret is compared with them. */
const EXAMPLES = new Set(['secret', 'your-256-bit-secret', 'your-384-bit-secret', 'your-512-bit-secret', 'a-string-secret-at-least-256-bits-long', 'mysecret', 'changeme', 'supersecret', 'shhhhh', 'jwt-secret', 'your-secret-key']);

export interface Checked {
	fits: boolean;
	notes: UiMessage[];
}
/** `key` is a shared secret for HS256, or a public key in any usual form for the others. */
export async function checkSignature(token: string, key: string): Promise<Checked> {
	const [head = '', body = '', signature = ''] = partsOf(token);
	const { alg = '', kid } = JSON.parse(base64ToUtf8(head)) as { alg?: string; kid?: unknown };
	if (!signature || /^none$/i.test(alg)) throw new ToolError('This token has no signature, so there’s nothing to check.');
	const how = Object.hasOwn(ALGORITHMS, alg) ? ALGORITHMS[alg] : undefined;
	if (!how) throw new ToolError(phrase('Signatures of the kind {alg} can’t be checked here.', { alg }));
	const [data, sum] = [bytes(`${head}.${body}`), base64ToBytes(signature).slice()];
	const notes: UiMessage[] = [];
	if (how.kind === 'HMAC') {
		for (const isBase64 of [false, true]) {
			let secret: Uint8Array;
			try {
				secret = secretOf(key, alg, isBase64);
			} catch (error) {
				if (isBase64) break;
				throw error;
			}
			if (!(await crypto.subtle.verify('HMAC', await hmac(secret, how, 'verify'), sum, data))) continue;
			if (isBase64) notes.push(uiLabel('It fits when the secret is read as Base64. So your program has to decode the secret first, too.'));
			if (EXAMPLES.has(key.trim())) notes.push(uiLabel('This secret stands in many examples, so anybody can sign with it. Make a new one.'));
			else if (secret.length < how.size) notes.push(phrase('The secret has only {count} bytes. {alg} needs at least {least}, or it can be guessed.', { count: secret.length, alg, least: how.size }));
			return { fits: true, notes };
		}
		return { fits: false, notes };
	}
	let fits = false;
	let problem: unknown;
	for (const open of await openKeys(key, kid)) {
		try {
			const ready = await imported(open, how, alg);
			problem = null;
			fits = await crypto.subtle.verify(signing(how), ready, sum, data);
			const size = (ready.algorithm as RsaHashedKeyAlgorithm).modulusLength;
			if (fits && size < 2048) notes.push(phrase('The key has only {count} bits. Take RSA with 2048 or more.', { count: size }));
			if (fits) break;
		} catch (error) {
			// Other keys in a list can be of other kinds.
			if (problem === undefined) problem = error;
		}
	}
	if (problem instanceof Error) throw problem;
	return { fits, notes };
}
function secretOf(key: string, alg: string, isBase64: boolean): Uint8Array {
	const k = fromJsonQuietly(key);
	if (k !== undefined) return base64ToBytes(k);
	if (/-----BEGIN [A-Z ]*KEY-----|-----BEGIN CERTIFICATE-----/.test(key)) throw new ToolError(phrase('{alg} works with one shared secret, not with a pair of keys. Enter that secret.', { alg }));
	if (!isBase64) return bytes(key);
	try {
		const secret = base64ToBytes(key.trim());
		if (secret.length) return secret;
	} catch {
		// Said below.
	}
	throw new ToolError('This secret isn’t valid Base64.');
}
/** A secret can be a JWK, too. But any text can be a secret, also one that looks like JSON. */
function fromJsonQuietly(text: string): string | undefined {
	try {
		return fromJson(text)?.find((k) => k.kty === 'oct')?.k;
	} catch {
		return undefined;
	}
}
const hmac = (secret: Uint8Array, { hash }: How, use: 'sign' | 'verify') => crypto.subtle.importKey('raw', secret.slice(), { name: 'HMAC', hash }, false, [use]);

// ── Making ───────────────────────────────────────────────────────────────

export const strongSecret = (size: number) => url(crypto.getRandomValues(new Uint8Array(size)));

/** A pair for tests, or nothing where the browser doesn't know this kind. */
export async function makePair(alg: string): Promise<{ secret: string; open: string }> {
	const kind = ALGORITHMS[alg]?.pair;
	try {
		const key = await makeKey(kind!);
		return { secret: await keyFile(key), open: pem('PUBLIC KEY', key.public) };
	} catch {
		throw new ToolError(phrase('This browser can’t make keys for {alg}. Choose another method.', { alg }));
	}
}
/** `key` is the shared secret, or the private key in PEM. */
export async function signToken(alg: string, payload: string, key: string, isBase64 = false): Promise<string> {
	const how = ALGORITHMS[alg]!;
	let claims: unknown;
	try {
		claims = JSON.parse(payload);
	} catch {
		// Said below.
	}
	if (!claims || typeof claims !== 'object' || Array.isArray(claims)) throw new ToolError('The payload has to be a JSON object, such as {"sub": "42"}.');
	if (!key.trim()) throw new ToolError(how.kind === 'HMAC' ? uiLabel('Enter a secret first, or make a strong one.') : uiLabel('Enter a private key first, or make a new pair.'));
	const data = `${url(bytes(JSON.stringify({ alg, typ: 'JWT' })))}.${url(bytes(JSON.stringify(claims)))}`;
	if (how.kind === 'HMAC') return `${data}.${url(new Uint8Array(await crypto.subtle.sign('HMAC', await hmac(secretOf(key, alg, isBase64), how, 'sign'), bytes(data))))}`;
	const { private: secret } = await readKey(key);
	let ready: CryptoKey;
	try {
		ready = await crypto.subtle.importKey('pkcs8', secret, importing(how), false, ['sign']);
	} catch {
		throw unfit(alg);
	}
	return `${data}.${url(new Uint8Array(await crypto.subtle.sign(signing(how), ready, bytes(data))))}`;
}

// ── What's weak ──────────────────────────────────────────────────────────

export interface Note {
	/** 3 for what makes it worthless, 2 for what should be changed, 1 for what's good to know. */
	weight: 1 | 2 | 3;
	text: UiMessage;
}
const TIMES = ['exp', 'nbf', 'iat'] as const;
const DAY = 86_400;
/** What others shouldn't read. Everybody who gets the token can. */
const PRIVATE = /^(?:e-?mails?|phone(?:_?number)?|mobile|address|birth_?(?:date|day)|dob|ssn|aadhaar|aadhar|pan|passport|iban|card_?(?:number)?|salary|pass(?:word|wd|phrase)|pwd|secret|client_?secret|api_?key|access_?token|refresh_?token|private_?key)$/i;
function privateNames(value: unknown, depth = 0): string[] {
	if (!value || typeof value !== 'object' || depth > 5) return [];
	return Object.entries(value).slice(0, 1000).flatMap(([name, inner]) => [...(PRIVATE.test(name) && inner !== null && inner !== '' && typeof inner !== 'boolean' ? [name] : []), ...privateNames(inner, depth + 1)]);
}

export function weaknesses(header: Claims, payload: Claims, signature: string, now = Date.now()): Note[] {
	const notes: Note[] = [];
	const alg = typeof header.alg === 'string' ? header.alg : '';
	if (!signature || !alg || /^none$/i.test(alg)) notes.push({ weight: 3, text: uiLabel('It has no signature, so anybody can change it. A server must not accept it.') });
	const given = TIMES.filter((t) => payload[t] !== undefined);
	const wrong = given.filter((t) => typeof payload[t] !== 'number');
	const long = given.filter((t) => typeof payload[t] === 'number' && payload[t] > 1e11);
	if (wrong.length) notes.push({ weight: 2, text: phrase('{names} has to be a number of seconds since 1970, without quotes.', { names: wrong.join(', ') }) });
	if (long.length) notes.push({ weight: 2, text: phrase('{names} is in milliseconds. It has to be in seconds, or the token is good for thousands of years.', { names: long.join(', ') }) });
	const [end, start] = [payload.exp, payload.iat ?? payload.nbf].map((t) => (typeof t === 'number' && t <= 1e11 ? t : null));
	if (payload.exp === undefined) notes.push({ weight: 2, text: uiLabel('It never ends. With an expiry (exp), a stolen token stops working by itself.') });
	else if (end != null && start != null && end - start > 30 * DAY) notes.push({ weight: 2, text: phrase('It’s valid for {count} days. For sign-ins, minutes or hours are better.', { count: Math.round((end - start) / DAY).toLocaleString('en') }) });
	if (typeof payload.nbf === 'number' && payload.nbf <= 1e11 && payload.nbf * 1000 > now) notes.push({ weight: 1, text: uiLabel('It isn’t valid yet (nbf).') });
	const places = ['jku', 'x5u', 'jwk'].filter((name) => header[name] !== undefined);
	if (places.length) notes.push({ weight: 2, text: phrase('The token itself names the key to check it with ({names}). A server must only use keys that it knows already.', { names: places.join(', ') }) });
	const names = [...new Set(privateNames(payload))];
	if (names.length) notes.push({ weight: 2, text: phrase('Anybody who has the token can read {names}, as a JWT is signed but not encrypted. Leave out what others shouldn’t know.', { names: names.slice(0, 8).join(', ') }) });
	return notes.sort((a, b) => b.weight - a.weight);
}
