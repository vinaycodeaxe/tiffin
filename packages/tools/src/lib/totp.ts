import { phrase, type UiMessage, MessageError } from '@tiffin/core';
/** One-time passwords (HOTP, RFC 4226 · TOTP, RFC 6238) with Web Crypto — compatible with authenticator apps. */

export type OtpAlgorithm = 'SHA-1' | 'SHA-256' | 'SHA-512';

export interface OtpAccount {
	type: 'totp' | 'hotp';
	/** Raw shared secret. */
	secret: Uint8Array;
	issuer: string;
	/** Account name, e.g. an email address. */
	label: string;
	algorithm: OtpAlgorithm;
	digits: number;
	/** Seconds per code (TOTP). */
	period: number;
	/** Next counter value (HOTP). */
	counter: number;
}

export class OtpError extends MessageError {
	constructor(message: UiMessage) {
		super(message);
		this.name = 'OtpError';
	}
}

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

/** RFC 4648 Base32; spaces, dashes, padding and case are ignored. */
export function base32Decode(input: string): Uint8Array {
	const s = input.replace(/[\s-]/g, '').replace(/=+$/, '').toUpperCase();
	const out: number[] = [];
	let bits = 0;
	let value = 0;
	for (const ch of s) {
		const v = ALPHABET.indexOf(ch);
		if (v < 0) throw new OtpError(phrase("“{ch}” isn't a valid secret-key character (use A–Z and 2–7).", { ch }));
		value = ((value << 5) | v) & 0xffff;
		bits += 5;
		if (bits >= 8) {
			bits -= 8;
			out.push((value >>> bits) & 0xff);
		}
	}
	return new Uint8Array(out);
}

export function base32Encode(bytes: Uint8Array, pad = false): string {
	let out = '';
	let bits = 0;
	let value = 0;
	for (const b of bytes) {
		value = ((value << 8) | b) & 0xffff;
		bits += 8;
		while (bits >= 5) {
			bits -= 5;
			out += ALPHABET[(value >>> bits) & 31];
		}
	}
	if (bits > 0) out += ALPHABET[(value << (5 - bits)) & 31];
	if (pad) while (out.length % 8) out += '=';
	return out;
}

const keyCache = new WeakMap<Uint8Array, Map<string, Promise<CryptoKey>>>();
function hmacKey(secret: Uint8Array, algorithm: OtpAlgorithm): Promise<CryptoKey> {
	let byAlg = keyCache.get(secret);
	if (!byAlg) keyCache.set(secret, (byAlg = new Map()));
	let key = byAlg.get(algorithm);
	if (!key) {
		key = crypto.subtle.importKey('raw', secret as BufferSource, { name: 'HMAC', hash: algorithm }, false, ['sign']);
		byAlg.set(algorithm, key);
	}
	return key;
}

/** HOTP value for one counter (RFC 4226 dynamic truncation). */
export async function hotp(secret: Uint8Array, counter: number, digits = 6, algorithm: OtpAlgorithm = 'SHA-1'): Promise<string> {
	if (!secret.length) throw new OtpError('The secret key is empty.');
	if (!Number.isSafeInteger(counter) || counter < 0) throw new OtpError('Invalid counter.');
	const msg = new Uint8Array(8);
	const view = new DataView(msg.buffer);
	view.setUint32(0, Math.floor(counter / 2 ** 32));
	view.setUint32(4, counter >>> 0);
	const mac = new Uint8Array(await crypto.subtle.sign('HMAC', await hmacKey(secret, algorithm), msg));
	const offset = mac[mac.length - 1]! & 0x0f;
	const bin = ((mac[offset]! & 0x7f) << 24) | (mac[offset + 1]! << 16) | (mac[offset + 2]! << 8) | mac[offset + 3]!;
	return String(bin % 10 ** digits).padStart(digits, '0');
}

/** Time step number for a Unix time in milliseconds. */
export const timeStep = (timeMs: number, period = 30): number => Math.floor(timeMs / 1000 / period);

/** Whole seconds until the current code changes. */
export const secondsLeft = (timeMs: number, period = 30): number => period - (Math.floor(timeMs / 1000) % period);

/** TOTP value at a Unix time in milliseconds (RFC 6238). */
export function totp(secret: Uint8Array, timeMs: number, opts: { period?: number; digits?: number; algorithm?: OtpAlgorithm } = {}): Promise<string> {
	return hotp(secret, timeStep(timeMs, opts.period ?? 30), opts.digits ?? 6, opts.algorithm ?? 'SHA-1');
}

/** The code for an account right now (TOTP) or at its counter (HOTP). */
export function codeFor(account: OtpAccount, timeMs: number): Promise<string> {
	return account.type === 'hotp'
		? hotp(account.secret, account.counter, account.digits, account.algorithm)
		: totp(account.secret, timeMs, account);
}

const ALGORITHMS: Record<string, OtpAlgorithm> = { SHA1: 'SHA-1', 'SHA-1': 'SHA-1', SHA256: 'SHA-256', 'SHA-256': 'SHA-256', SHA512: 'SHA-512', 'SHA-512': 'SHA-512' };

function splitLabel(raw: string): { issuer: string; label: string } {
	const i = raw.indexOf(':');
	return i < 0 ? { issuer: '', label: raw.trim() } : { issuer: raw.slice(0, i).trim(), label: raw.slice(i + 1).trim() };
}

function account(partial: Partial<OtpAccount> & { secret: Uint8Array }): OtpAccount {
	const a: OtpAccount = { type: 'totp', issuer: '', label: '', algorithm: 'SHA-1', digits: 6, period: 30, counter: 0, ...partial };
	if (!a.secret.length) throw new OtpError('The secret key is empty.');
	if (!Number.isInteger(a.digits) || a.digits < 6 || a.digits > 8) throw new OtpError('Codes must have 6, 7 or 8 digits.');
	if (!Number.isInteger(a.period) || a.period < 1 || a.period > 3600) throw new OtpError('The period must be 1–3600 seconds.');
	if (!Number.isSafeInteger(a.counter) || a.counter < 0) throw new OtpError('Invalid counter.');
	return a;
}

/** Parse `otpauth://totp/Issuer:account?secret=…&issuer=…&algorithm=…&digits=…&period=…`. */
export function parseOtpauth(uri: string): OtpAccount {
	let url: URL;
	try {
		url = new URL(uri.trim());
	} catch {
		throw new OtpError('That isn’t a valid otpauth:// link.');
	}
	if (url.protocol !== 'otpauth:') throw new OtpError('That isn’t an otpauth:// link.');
	const type = url.hostname.toLowerCase();
	if (type !== 'totp' && type !== 'hotp') throw new OtpError(phrase('Unsupported code type “{type}”.', { type }));
	const q = url.searchParams;
	const secret = q.get('secret');
	if (!secret) throw new OtpError('The link has no secret.');
	const path = url.pathname.replace(/^\/+/, '');
	let decoded = path;
	try {
		decoded = decodeURIComponent(path);
	} catch {
		/* keep the raw label */
	}
	const { issuer: fromLabel, label } = splitLabel(decoded);
	const algName = (q.get('algorithm') ?? 'SHA1').toUpperCase();
	const algorithm = ALGORITHMS[algName];
	if (!algorithm) throw new OtpError(phrase('Unsupported algorithm “{algName}”.', { algName }));
	if (type === 'hotp' && !q.has('counter')) throw new OtpError('Counter-based (HOTP) links need a counter.');
	return account({
		type,
		secret: base32Decode(secret),
		issuer: q.get('issuer')?.trim() || fromLabel,
		label,
		algorithm,
		digits: q.has('digits') ? Number(q.get('digits')) : 6,
		period: q.has('period') ? Number(q.get('period')) : 30,
		counter: q.has('counter') ? Number(q.get('counter')) : 0
	});
}

/** Build an otpauth:// link (to show as a QR code for another authenticator app). */
export function toOtpauth(a: OtpAccount): string {
	const name = a.issuer ? `${encodeURIComponent(a.issuer)}:${encodeURIComponent(a.label)}` : encodeURIComponent(a.label);
	const q = new URLSearchParams({ secret: base32Encode(a.secret) });
	if (a.issuer) q.set('issuer', a.issuer);
	if (a.algorithm !== 'SHA-1') q.set('algorithm', a.algorithm.replace('-', ''));
	if (a.digits !== 6) q.set('digits', String(a.digits));
	if (a.type === 'totp' && a.period !== 30) q.set('period', String(a.period));
	if (a.type === 'hotp') q.set('counter', String(a.counter));
	return `otpauth://${a.type}/${name}?${q.toString().replace(/\+/g, '%20')}`;
}

// ── Google Authenticator "Transfer accounts" export (otpauth-migration://offline?data=…) ──

class Reader {
	pos = 0;
	constructor(private buf: Uint8Array) {}
	get done() {
		return this.pos >= this.buf.length;
	}
	varint(): number {
		let result = 0;
		let shift = 0;
		for (;;) {
			if (this.pos >= this.buf.length) throw new OtpError('The export data is cut short.');
			const b = this.buf[this.pos++]!;
			result += (b & 0x7f) * 2 ** shift;
			if (!(b & 0x80)) return result;
			shift += 7;
			if (shift > 63) throw new OtpError('The export data is damaged.');
		}
	}
	bytes(): Uint8Array {
		const len = this.varint();
		if (this.pos + len > this.buf.length) throw new OtpError('The export data is cut short.');
		const out = this.buf.subarray(this.pos, this.pos + len);
		this.pos += len;
		return out;
	}
	skip(wire: number) {
		if (wire === 0) this.varint();
		else if (wire === 2) this.bytes();
		else if (wire === 1) this.pos += 8;
		else if (wire === 5) this.pos += 4;
		else throw new OtpError('The export data is damaged.');
	}
}

function fromBase64(s: string): Uint8Array {
	const clean = s.replace(/ /g, '+').replace(/-/g, '+').replace(/_/g, '/');
	const bin = atob(clean + '='.repeat((4 - (clean.length % 4)) % 4));
	return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

/** Accounts from a Google Authenticator export QR code. MD5 accounts are skipped (not supported by browsers). */
export function parseMigration(uri: string): { accounts: OtpAccount[]; skipped: number } {
	let data: string | null = null;
	try {
		data = new URL(uri.trim()).searchParams.get('data');
	} catch {
		/* handled below */
	}
	if (!data) throw new OtpError('That export link has no data.');
	let bytes: Uint8Array;
	try {
		bytes = fromBase64(data);
	} catch {
		throw new OtpError('The export data is damaged.');
	}
	const td = new TextDecoder();
	const outer = new Reader(bytes);
	const accounts: OtpAccount[] = [];
	let skipped = 0;
	while (!outer.done) {
		const tag = outer.varint();
		if (tag >>> 3 !== 1 || (tag & 7) !== 2) {
			outer.skip(tag & 7);
			continue;
		}
		const r = new Reader(outer.bytes());
		let secret = new Uint8Array();
		let name = '';
		let issuer = '';
		let alg = 1;
		let digits = 1;
		let type = 2;
		let counter = 0;
		while (!r.done) {
			const t = r.varint();
			const field = t >>> 3;
			const wire = t & 7;
			if (field === 1 && wire === 2) secret = r.bytes().slice();
			else if (field === 2 && wire === 2) name = td.decode(r.bytes());
			else if (field === 3 && wire === 2) issuer = td.decode(r.bytes());
			else if (field === 4 && wire === 0) alg = r.varint();
			else if (field === 5 && wire === 0) digits = r.varint();
			else if (field === 6 && wire === 0) type = r.varint();
			else if (field === 7 && wire === 0) counter = r.varint();
			else r.skip(wire);
		}
		const algorithm = ({ 0: 'SHA-1', 1: 'SHA-1', 2: 'SHA-256', 3: 'SHA-512' } as Record<number, OtpAlgorithm>)[alg];
		if (!algorithm || !secret.length) {
			skipped++;
			continue;
		}
		const split = splitLabel(name);
		accounts.push(
			account({
				type: type === 1 ? 'hotp' : 'totp',
				secret,
				issuer: issuer || split.issuer,
				label: split.label,
				algorithm,
				digits: digits === 2 ? 8 : 6,
				counter
			})
		);
	}
	return { accounts, skipped };
}

/** Read whatever the user pasted or scanned: an otpauth link, a Google Authenticator export, or a bare secret key. */
export function parseOtpInput(text: string): { accounts: OtpAccount[]; skipped: number } {
	const t = text.trim();
	if (/^otpauth-migration:/i.test(t)) return parseMigration(t);
	if (/^otpauth:/i.test(t)) return { accounts: [parseOtpauth(t)], skipped: 0 };
	if (!t) throw new OtpError('Paste a secret key or an otpauth:// link.');
	return { accounts: [account({ secret: base32Decode(t) })], skipped: 0 };
}

/** "123456" → "123 456", "12345678" → "1234 5678". */
export function groupCode(code: string): string {
	if (code.length === 6) return `${code.slice(0, 3)} ${code.slice(3)}`;
	if (code.length === 8) return `${code.slice(0, 4)} ${code.slice(4)}`;
	return code;
}
