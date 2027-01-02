/**
 * DKIM signatures (RFC 6376 and 8463), checked on the device. The text can always be compared with what was signed. Who signed
 * it needs the key from the domain's DNS. Nothing is looked up here, so people paste it.
 */
import { binaryOf, bytesFrom, type Header, type Mail } from './headers';

export interface Signature {
	/** Number of its header in the mail. */
	at: number;
	/** ARC: servers that pass a mail on write what it was like when it came to them. */
	arc: boolean;
	domain: string;
	selector: string;
	/** rsa-sha256, rsa-sha1 or ed25519-sha256. */
	algorithm: string;
	/** Headers that it covers, in small letters. */
	covers: string[];
	/** Milliseconds. */
	signed: number | null;
	expires: number | null;
	/** Bytes of the text that it covers, if that isn't all of it. What comes after them can be anything. */
	length: number | null;
	/** The name under which the domain keeps its key. */
	record: string;
}

type Tags = Record<string, string>;
export function tagsOf(value: string): Tags {
	const out: Tags = {};
	for (const part of value.split(';')) {
		const [, name, text] = /^\s*(\w+)\s*=([\s\S]*)$/.exec(part) ?? [];
		if (name) out[name] ??= text!.trim();
	}
	return out;
}
const dense = (text = '') => text.replace(/\s+/g, '');
const seconds = (text: string | undefined) => (/^\d{1,12}$/.test(text ?? '') ? Number(text) * 1000 : null);

export function signaturesIn(headers: readonly Header[]): Signature[] {
	return headers.flatMap(({ name, value }, at): Signature[] => {
		const arc = /^arc-message-signature$/i.test(name);
		if (!arc && !/^dkim-signature$/i.test(name)) return [];
		const tags = tagsOf(value);
		const [domain, selector] = [dense(tags.d).toLowerCase(), dense(tags.s)];
		return [{
			at, arc, domain, selector, algorithm: dense(tags.a).toLowerCase(), covers: dense(tags.h).toLowerCase().split(':').filter(Boolean), signed: seconds(tags.t), expires: seconds(tags.x),
			length: /^\d{1,15}$/.test(tags.l ?? '') ? Number(tags.l) : null, record: domain && selector ? `${selector}._domainkey.${domain}` : ''
		}];
	});
}

// ── How it's written before it's counted ──────────────────────────

/** Mail apps save line ends in their own way. Signatures count them as CR LF. */
function withLineEnds(body: Uint8Array): Uint8Array {
	let missing = 0;
	for (let i = 0; i < body.length; i++) if (body[i] === 10 && body[i - 1] !== 13) missing++;
	if (!missing) return body;
	const out = new Uint8Array(body.length + missing);
	let at = 0;
	for (let i = 0; i < body.length; i++) {
		if (body[i] === 10 && body[i - 1] !== 13) out[at++] = 13;
		out[at++] = body[i]!;
	}
	return out;
}

/** "Simple" takes the text as it is, and "relaxed" joins spaces. Empty lines at the end never count. */
export function bodyFor(body: Uint8Array, relaxed: boolean): Uint8Array {
	let out = withLineEnds(body);
	if (relaxed) {
		const own = new Uint8Array(out.length);
		let size = 0;
		let space = false;
		for (const byte of out) {
			if (byte === 32 || byte === 9) space = true;
			else {
				if (space && byte !== 13) own[size++] = 32;
				space = false;
				own[size++] = byte;
			}
		}
		out = own.subarray(0, size);
	}
	let end = out.length;
	while (end >= 4 && out[end - 1] === 10 && out[end - 2] === 13 && out[end - 3] === 10 && out[end - 4] === 13) end -= 2;
	if (end === 2 && out[0] === 13 && out[1] === 10) end = 0;
	// The last line has an end, too, and without any text only "simple" counts one.
	const whole = end >= 2 && out[end - 1] === 10 && out[end - 2] === 13;
	if (whole || (!end && relaxed)) return out.subarray(0, end);
	const closed = new Uint8Array(end + 2);
	closed.set(out.subarray(0, end));
	closed.set([13, 10], end);
	return closed;
}

function headerFor(raw: string, relaxed: boolean): string {
	if (!relaxed) return raw;
	const colon = raw.indexOf(':');
	// Not trim(): one character is one byte here, and that takes the end of a letter for a space.
	return `${raw.slice(0, colon).trim().toLowerCase()}:${raw.slice(colon + 1).replace(/\r\n/g, '').replace(/[ \t]+/g, ' ').replace(/^ | $/g, '')}`;
}

const canon = (tags: Tags): [headers: boolean, body: boolean] => {
	const [headers = 'simple', body = 'simple'] = dense(tags.c).toLowerCase().split('/');
	return [headers === 'relaxed', body === 'relaxed'];
};

/** What the signature is made over: the headers it names, from the last one up, and then itself without its own value. */
export function signedText(headers: readonly Header[], at: number): string {
	const own = headers[at]!;
	const tags = tagsOf(own.value);
	const [relaxed] = canon(tags);
	const left = new Map<string, Header[]>();
	for (const header of headers) {
		const name = header.name.toLowerCase();
		left.set(name, [...(left.get(name) ?? []), header]);
	}
	const lines = dense(tags.h).toLowerCase().split(':').flatMap((name) => {
		const header = left.get(name)?.pop();
		return header ? [headerFor(header.raw, relaxed)] : [];
	});
	const empty = own.raw.replace(/([;:\s]b\s*=)[^;]*/, '$1');
	return [...lines, headerFor(empty, relaxed)].join('\r\n');
}

// ── The checks ────────────────────────────────────────────────────

/** Whether the text is still the one that was signed. Null when that can't be told. */
export async function isSameText({ headers, body }: Mail, { at, algorithm, length }: Signature): Promise<boolean | null> {
	const tags = tagsOf(headers[at]!.value);
	const hash = /-sha(1|256)$/.exec(algorithm)?.[1];
	if (!hash || !tags.bh || !body) return null;
	const text = bodyFor(body, canon(tags)[1]);
	// It was cut: more bytes were signed than there are.
	if (length !== null && length > text.length) return false;
	const digest = await crypto.subtle.digest(`SHA-${hash}`, new Uint8Array(text.subarray(0, length ?? undefined)));
	return btoa(binaryOf(new Uint8Array(digest))) === dense(tags.bh).replace(/[^A-Za-z\d+/=]/g, '');
}

export type Verdict =
	/** The key fits, and everything it covers is as it was signed. */
	| 'yes'
	/** So does this one, but others can work out such a key, and mail providers don't accept it any more (RFC 8301). */
	| 'weak'
	| 'no'
	/** That isn't a key record. */
	| 'record'
	/** The key in it has lost a part, or a letter of it is another. */
	| 'damaged'
	/** The domain took this key back. */
	| 'revoked'
	/** This browser doesn't know the kind of signature. */
	| 'unknown';

/** What people paste can be the whole answer of a DNS tool, with its name and quotes. */
export function recordIn(text: string): Tags | null {
	const quoted = [...text.matchAll(/"([^"]*)"/g)].map(([, own]) => own).join('');
	const own = (quoted || text).replace(/\\;/g, ';').replace(/^[\s\S]*?(?=\b[vkpht]\s*=)/, '');
	const tags = tagsOf(own);
	return tags.p === undefined || (tags.v && !/^DKIM1$/i.test(dense(tags.v))) ? null : tags;
}

/** An RSA key on its own, in the envelope that browsers want: what kind it is, and then the key. */
function enveloped(key: Uint8Array): Uint8Array<ArrayBuffer> {
	const size = (n: number) => (n < 128 ? [n] : n < 256 ? [0x81, n] : [0x82, n >> 8, n & 255]);
	const bits = [3, ...size(key.length + 1), 0, ...key];
	const kind = [0x30, 13, 6, 9, 0x2a, 0x86, 0x48, 0x86, 0xf7, 13, 1, 1, 1, 5, 0];
	return Uint8Array.from([0x30, ...size(kind.length + bits.length), ...kind, ...bits]);
}

/** The whole signature, with the key that somebody looked up. */
export async function isSigned({ headers }: Mail, { at, algorithm }: Signature, record: string): Promise<Verdict> {
	const key = recordIn(record);
	if (!key) return 'record';
	const [, kind, hash] = /^(rsa|ed25519)-sha(1|256)$/.exec(algorithm) ?? [];
	if (!kind) return 'unknown';
	if (!dense(key.p)) return 'revoked';
	if ((dense(key.k).toLowerCase() || 'rsa') !== kind) return 'no';
	const method = kind === 'rsa' ? { name: 'RSASSA-PKCS1-v1_5', hash: `SHA-${hash}` } : { name: 'Ed25519' };
	let own: CryptoKey;
	try {
		const bytes = bytesFrom(atob(dense(key.p)));
		const from = (format: 'raw' | 'spki', data: Uint8Array<ArrayBuffer>) => crypto.subtle.importKey(format, data, method, false, ['verify']);
		own = kind === 'rsa' ? await from('spki', bytes).catch(() => from('spki', enveloped(bytes))) : await from('raw', bytes);
	} catch (error) {
		return (error as Error).name === 'NotSupportedError' ? 'unknown' : 'damaged';
	}
	try {
		const signature = bytesFrom(atob(dense(tagsOf(headers[at]!.value).b)));
		const text = bytesFrom(signedText(headers, at));
		// The newer kind signs the sum of the text, not the text.
		if (!(await crypto.subtle.verify(method.name, own, signature, kind === 'rsa' ? text : await crypto.subtle.digest('SHA-256', text)))) return 'no';
		const { modulusLength } = own.algorithm as RsaHashedKeyAlgorithm;
		return kind === 'rsa' && (hash === '1' || modulusLength < 1024) ? 'weak' : 'yes';
	} catch {
		return 'no';
	}
}
