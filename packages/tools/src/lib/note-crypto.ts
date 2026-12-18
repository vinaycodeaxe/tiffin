import { phrase, type UiMessage, MessageError } from '@tiffin/core';
/**
 * Encrypted note links: AES-256-GCM via Web Crypto, carried entirely in the URL #fragment (which browsers never
 * send to servers). Either a random key travels in the link itself, or the key is derived from a passphrase with
 * Argon2id (hash-wasm) and the passphrase is shared separately.
 *
 * Payload (v1, base64url): version · kdf · [memoryKiB(4) iterations(1) parallelism(1) salt(16)] · iv(12) · ciphertext+tag
 * The header (everything before the IV) is authenticated as additional data. The plaintext starts with a flags
 * byte (bit 0: deflate-raw compressed).
 */

export class NoteError extends MessageError {
	constructor(
		message: UiMessage,
		readonly code: 'format' | 'passphrase' | 'damaged' | 'unsupported'
	) {
		super(message);
		this.name = 'NoteError';
	}
}

export interface ArgonParams {
	memoryKiB: number;
	iterations: number;
	parallelism: number;
}

/** OWASP-grade defaults; ~0.5–2 s depending on the device. */
export const DEFAULT_ARGON: ArgonParams = { memoryKiB: 65_536, iterations: 3, parallelism: 1 };

const VERSION = 1;
const KDF_KEY = 0;
const KDF_ARGON2ID = 1;
const IV_BYTES = 12;
const SALT_BYTES = 16;
/** Keeps links usable in chat apps and address bars. */
export const MAX_NOTE_CHARS = 100_000;

export function toBase64Url(bytes: Uint8Array): string {
	let bin = '';
	for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
	return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function fromBase64Url(s: string): Uint8Array {
	if (!/^[A-Za-z0-9_-]*$/.test(s) || s.length % 4 === 1) throw new NoteError('This link has been changed or cut short.', 'format');
	const b64 = s.replace(/-/g, '+').replace(/_/g, '/');
	const bin = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4));
	return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

async function pipe(data: Uint8Array, stream: CompressionStream | DecompressionStream): Promise<Uint8Array> {
	const out = new Response(new Blob([data as BlobPart]).stream().pipeThrough(stream));
	return new Uint8Array(await out.arrayBuffer());
}

async function argonKey(passphrase: string, salt: Uint8Array, p: ArgonParams): Promise<CryptoKey> {
	const { argon2id } = await import('hash-wasm');
	const raw = await argon2id({
		password: passphrase.normalize('NFC'),
		salt,
		parallelism: p.parallelism,
		iterations: p.iterations,
		memorySize: p.memoryKiB,
		hashLength: 32,
		outputType: 'binary'
	});
	return crypto.subtle.importKey('raw', raw as BufferSource, 'AES-GCM', false, ['encrypt', 'decrypt']);
}

const rawKey = (bytes: Uint8Array) => crypto.subtle.importKey('raw', bytes as BufferSource, 'AES-GCM', false, ['encrypt', 'decrypt']);

export interface SealOptions {
	/** Require this passphrase to open the note (shared separately). Without it, the key is in the link. */
	passphrase?: string;
	argon?: ArgonParams;
}

/** Encrypt a note; returns the text to put after `#` in the link. */
export async function sealNote(text: string, opts: SealOptions = {}): Promise<string> {
	if (!text.trim()) throw new NoteError('Write a note first.', 'format');
	if (text.length > MAX_NOTE_CHARS) throw new NoteError(
		phrase('Notes can be up to {MAX_NOTE_CHARS} characters.', {
			MAX_NOTE_CHARS: MAX_NOTE_CHARS.toLocaleString('en-IN')
		}),
		'format'
	);
	const utf8 = new TextEncoder().encode(text);
	let body: Uint8Array = utf8;
	let flags = 0;
	if (utf8.length > 64 && typeof CompressionStream === 'function') {
		const packed = await pipe(utf8, new CompressionStream('deflate-raw'));
		if (packed.length < utf8.length) {
			body = packed;
			flags = 1;
		}
	}
	const plain = new Uint8Array(body.length + 1);
	plain[0] = flags;
	plain.set(body, 1);

	let header: Uint8Array;
	let key: CryptoKey;
	let linkKey: Uint8Array | null = null;
	if (opts.passphrase) {
		const p = opts.argon ?? DEFAULT_ARGON;
		const salt = crypto.getRandomValues(new Uint8Array(SALT_BYTES));
		header = new Uint8Array(8 + SALT_BYTES);
		const view = new DataView(header.buffer);
		header[0] = VERSION;
		header[1] = KDF_ARGON2ID;
		view.setUint32(2, p.memoryKiB);
		header[6] = p.iterations;
		header[7] = p.parallelism;
		header.set(salt, 8);
		key = await argonKey(opts.passphrase, salt, p);
	} else {
		header = new Uint8Array([VERSION, KDF_KEY]);
		linkKey = crypto.getRandomValues(new Uint8Array(32));
		key = await rawKey(linkKey);
	}
	const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
	const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: header as BufferSource }, key, plain));
	const blob = new Uint8Array(header.length + IV_BYTES + sealed.length);
	blob.set(header, 0);
	blob.set(iv, header.length);
	blob.set(sealed, header.length + IV_BYTES);
	return linkKey ? `${toBase64Url(blob)}.${toBase64Url(linkKey)}` : toBase64Url(blob);
}

interface Parsed {
	header: Uint8Array;
	iv: Uint8Array;
	sealed: Uint8Array;
	kdf: number;
	argon?: ArgonParams;
	salt?: Uint8Array;
	linkKey?: Uint8Array;
}

function parse(fragment: string): Parsed {
	const [data = '', keyPart] = fragment.replace(/^#/, '').trim().split('.');
	const blob = fromBase64Url(data);
	if (blob.length < 2 || blob[0] !== VERSION) throw new NoteError('This isn’t a Tiffin note link, or it was made by a newer version.', 'unsupported');
	const kdf = blob[1]!;
	let offset = 2;
	const out: Partial<Parsed> = { kdf };
	if (kdf === KDF_ARGON2ID) {
		if (blob.length < 8 + SALT_BYTES) throw new NoteError('This link has been changed or cut short.', 'damaged');
		const view = new DataView(blob.buffer, blob.byteOffset, blob.byteLength);
		const argon = { memoryKiB: view.getUint32(2), iterations: blob[6]!, parallelism: blob[7]! };
		// Refuse absurd costs a tampered link could use to freeze the page.
		if (argon.memoryKiB < 8 || argon.memoryKiB > 1_048_576 || argon.iterations < 1 || argon.iterations > 20 || argon.parallelism < 1 || argon.parallelism > 8)
			throw new NoteError('This link has been changed or cut short.', 'damaged');
		out.argon = argon;
		out.salt = blob.slice(8, 8 + SALT_BYTES);
		offset = 8 + SALT_BYTES;
	} else if (kdf === KDF_KEY) {
		if (!keyPart) throw new NoteError('The key is missing from this link — copy the whole link, including everything after “#”.', 'format');
		out.linkKey = fromBase64Url(keyPart);
		if (out.linkKey.length !== 32) throw new NoteError('This link has been changed or cut short.', 'damaged');
	} else {
		throw new NoteError('This note uses a format this version can’t open.', 'unsupported');
	}
	if (blob.length < offset + IV_BYTES + 17) throw new NoteError('This link has been changed or cut short.', 'damaged');
	out.header = blob.slice(0, offset);
	out.iv = blob.slice(offset, offset + IV_BYTES);
	out.sealed = blob.slice(offset + IV_BYTES);
	return out as Parsed;
}

/** Does this link need a passphrase to open? (Throws NoteError for links that aren't notes.) */
export function needsPassphrase(fragment: string): boolean {
	return parse(fragment).kdf === KDF_ARGON2ID;
}

/** Looks like a note payload (cheap check before showing the "open" view). */
export function isNoteFragment(fragment: string): boolean {
	try {
		parse(fragment);
		return true;
	} catch {
		return false;
	}
}

/** Decrypt a note link's fragment. */
export async function openNote(fragment: string, passphrase?: string): Promise<string> {
	const p = parse(fragment);
	let key: CryptoKey;
	if (p.kdf === KDF_ARGON2ID) {
		if (!passphrase) throw new NoteError('Enter the passphrase to open this note.', 'passphrase');
		key = await argonKey(passphrase, p.salt!, p.argon!);
	} else {
		key = await rawKey(p.linkKey!);
	}
	let plain: Uint8Array;
	try {
		plain = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: p.iv as BufferSource, additionalData: p.header as BufferSource }, key, p.sealed as BufferSource));
	} catch {
		throw p.kdf === KDF_ARGON2ID
			? new NoteError('Wrong passphrase — or the link was changed.', 'passphrase')
			: new NoteError('This link has been changed or cut short.', 'damaged');
	}
	const flags = plain[0]!;
	let body = plain.subarray(1);
	if (flags & 1) body = await pipe(body, new DecompressionStream('deflate-raw'));
	return new TextDecoder('utf-8', { fatal: false }).decode(body);
}
