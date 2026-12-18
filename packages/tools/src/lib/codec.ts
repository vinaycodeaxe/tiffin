/** Text codecs and helpers for the Encode/decode studio (pure, unit-tested). */
import { phrase, ToolError, uiLabel } from '@tiffin/core';


export function bytesToBase64(bytes: Uint8Array, urlSafe = false): string {
	let bin = '';
	for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
	const b64 = btoa(bin);
	return urlSafe ? b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '') : b64;
}

export function utf8ToBase64(text: string, urlSafe = false): string {
	return bytesToBase64(new TextEncoder().encode(text), urlSafe);
}

export function base64ToBytes(input: string): Uint8Array {
	const clean = input.trim().replace(/^data:[^,]*,/, '').replace(/\s+/g, '').replace(/-/g, '+').replace(/_/g, '/');
	const padded = clean + '==='.slice((clean.length + 3) % 4);
	const bin = atob(padded);
	const out = new Uint8Array(bin.length);
	for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
	return out;
}

export function base64ToUtf8(input: string): string {
	return new TextDecoder('utf-8', { fatal: false }).decode(base64ToBytes(input));
}

const HTML_ESC: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

export function htmlEncode(s: string): string {
	return s.replace(/[&<>"']/g, (c) => HTML_ESC[c]!);
}

const NAMED: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0', copy: '©', reg: '®', trade: '™', hellip: '…', mdash: '—', ndash: '–', euro: '€', pound: '£', yen: '¥' };

export function htmlDecode(s: string): string {
	return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
		if (e[0] === '#') {
			const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
			return Number.isFinite(code) && code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : m;
		}
		return NAMED[e.toLowerCase()] ?? m;
	});
}

export interface JwtParts {
	header: Record<string, unknown>;
	payload: Record<string, unknown>;
	signature: string;
	issuedAt?: Date;
	expiresAt?: Date;
	expired?: boolean;
}

export function decodeJwt(token: string, now = Date.now()): JwtParts {
	const parts = token.trim().replace(/^Bearer\s+/i, '').split('.');
	if (parts.length < 2) throw new Error('A JWT has three parts separated by dots.');
	const parse = (p: string, what: string) => {
		try {
			return JSON.parse(base64ToUtf8(p)) as Record<string, unknown>;
		} catch {
			throw new ToolError(phrase("The {what} isn't valid Base64URL JSON.", { what: phrase(what) }));
		}
	};
	const header = parse(parts[0]!, uiLabel('header'));
	const payload = parse(parts[1]!, uiLabel('payload'));
	const iat = typeof payload.iat === 'number' ? new Date(payload.iat * 1000) : undefined;
	const exp = typeof payload.exp === 'number' ? new Date(payload.exp * 1000) : undefined;
	return { header, payload, signature: parts[2] ?? '', issuedAt: iat, expiresAt: exp, expired: exp ? exp.getTime() < now : undefined };
}

/** Verify an HS256/384/512 signature with a shared secret (Web Crypto). */
export async function verifyJwtHmac(token: string, secret: string): Promise<boolean> {
	const [h, p, s] = token.trim().replace(/^Bearer\s+/i, '').split('.');
	if (!h || !p || !s) return false;
	const { alg } = JSON.parse(base64ToUtf8(h)) as { alg?: string };
	const hash = { HS256: 'SHA-256', HS384: 'SHA-384', HS512: 'SHA-512' }[alg ?? ''];
	if (!hash) throw new ToolError(
		phrase('Only HMAC (HS256/384/512) tokens can be verified with a secret; this one uses {value}.', {
			value: alg ?? uiLabel('no algorithm')
		})
	);
	const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash }, false, ['verify']);
	return crypto.subtle.verify('HMAC', key, base64ToBytes(s) as BufferSource, new TextEncoder().encode(`${h}.${p}`));
}

/** RFC 9562 UUIDv7: 48-bit Unix ms timestamp + randomness (sortable by time). */
export function uuidv7(now = Date.now()): string {
	const b = new Uint8Array(16);
	crypto.getRandomValues(b);
	const ts = BigInt(now);
	for (let i = 0; i < 6; i++) b[i] = Number((ts >> BigInt(8 * (5 - i))) & 0xffn);
	b[6] = (b[6]! & 0x0f) | 0x70;
	b[8] = (b[8]! & 0x3f) | 0x80;
	const hex = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
	return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export const sampleAlphabets = {
	Digits: '0123456789',
	Letters: 'abcdefghijklmnopqrstuvwxyz',
	Readable: 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
};

/** Predictable, fixed-width labels for sample rows. Each batch starts at zero. */
export function sampleIds(count: number, length: number, preset: keyof typeof sampleAlphabets) {
	if (!Number.isInteger(count) || count < 1 || count > 1000) throw new ToolError('Choose a whole number of IDs from 1 to 1,000.');
	if (!Number.isInteger(length) || length < 3 || length > 16) throw new ToolError('Choose a whole length from 3 to 16.');
	const alphabet = sampleAlphabets[preset];
	return Array.from({ length: count }, (_, index) => {
		let label = '';
		for (let i = 0; i < length; i++) {
			label = alphabet[index % alphabet.length]! + label;
			index = Math.floor(index / alphabet.length);
		}
		return label;
	});
}

/** Parse "1700000000", "1700000000000", ISO strings or natural dates. */
export function parseTimestamp(input: string): Date | null {
	const s = input.trim();
	if (!s) return null;
	if (/^-?\d+(\.\d+)?$/.test(s)) {
		const n = Number(s);
		// ≥ 1e11 is almost certainly milliseconds (year 5138 in seconds).
		return new Date(Math.abs(n) >= 1e11 ? n : n * 1000);
	}
	const d = new Date(s);
	return Number.isNaN(d.getTime()) ? null : d;
}

export async function hashText(text: string, algorithm: 'md5' | 'sha1' | 'sha256' | 'sha512'): Promise<string> {
	const h = await import('hash-wasm');
	const fn = { md5: h.md5, sha1: h.sha1, sha256: h.sha256, sha512: h.sha512 }[algorithm];
	return fn(text);
}
