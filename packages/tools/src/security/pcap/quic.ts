/**
 * The first packets of QUIC are encrypted with a key that follows from their own header, so everybody can read which
 * server was asked for. It's meant as a protection against middleboxes, not against readers (RFC 9001, section 5.2).
 */
import { ecb, gcm } from '@noble/ciphers/aes.js';
import { expand, extract } from '@noble/hashes/hkdf.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { u16, u32 } from './bytes';

export const QUIC_VERSIONS: Record<number, string> = { 0: 'Version negotiation', 1: 'QUIC 1', 0x6b3343cf: 'QUIC 2' };
export const quicVersion = (n: number): string => QUIC_VERSIONS[n] ?? (n >>> 8 === 0xff0000 ? `QUIC draft ${n & 255}` : /^[QT]0\d\d$/.test(tag(n)) ? `Google QUIC ${tag(n)}` : `0x${n.toString(16).padStart(8, '0')}`);
const tag = (n: number) => String.fromCharCode(n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255);

const fromHex = (text: string) => Uint8Array.from(text.match(/../g)!, (pair) => parseInt(pair, 16));
const SALTS = { one: fromHex('38762cf7f55934b34d179ae6a4c80cadccbb7f0a'), two: fromHex('0dede3def700a6db819381be6e269dcbf9bd2ed9'), d29: fromHex('afbfec289993d24c9e9786f19c6111e04390a899'), d23: fromHex('c3eef712c72ebb5a11a7d2432bb46365bef9f502') };
const saltOf = (version: number) => {
	if (version === 1 || version === 0xff000021 || version === 0xff000022) return SALTS.one;
	if (version === 0x6b3343cf) return SALTS.two;
	// Facebook's apps used a number of their own for the 27th draft.
	return version >= 0xff00001d && version <= 0xff000020 ? SALTS.d29 : (version >= 0xff000017 && version <= 0xff00001c) || version === 0xfaceb002 ? SALTS.d23 : undefined;
};

export interface QuicHeader {
	version: number;
	/** 0: initial. 1: early data. 2: handshake. 3: retry. Of whatever version. */
	kind: number;
	at: number;
	dcid: Uint8Array;
	scid: Uint8Array;
	/** Where the packet number starts, and where the packet ends. Several packets can share one datagram. */
	number: number;
	end: number;
}

/** A number of 1, 2, 4 or 8 bytes. Returns it and where it ends. */
export function varint(b: Uint8Array, at: number): [value: number, next: number] {
	const size = 1 << (b[at]! >> 6);
	let value = b[at]! & 0x3f;
	for (let i = 1; i < size; i++) value = value * 256 + b[at + i]!;
	return [value, at + size];
}

/** Packets with a long header, which are those at the start. */
export function readQuic(b: Uint8Array, at: number, end: number): QuicHeader | undefined {
	if (end - at < 7 || !(b[at]! & 0x80)) return undefined;
	const version = u32(b, at + 1);
	const dcidEnd = at + 6 + b[at + 5]!;
	if (b[at + 5]! > 20 || dcidEnd + 1 > end) return undefined;
	const scidEnd = dcidEnd + 1 + b[dcidEnd]!;
	if (b[dcidEnd]! > 20 || scidEnd > end) return undefined;
	const header: QuicHeader = { version, kind: -1, at, dcid: b.slice(at + 6, dcidEnd), scid: b.slice(dcidEnd + 1, scidEnd), number: scidEnd, end };
	if (!version) return header;
	if (!(b[at]! & 0x40)) return undefined;
	const bits = (b[at]! >> 4) & 3;
	header.kind = version === 0x6b3343cf ? (bits + 3) & 3 : bits;
	if (header.kind === 3) return header;
	let p = scidEnd;
	if (!header.kind) {
		const [size, next] = varint(b, p);
		p = next + size;
	}
	if (p + 2 > end) return undefined;
	const [size, next] = varint(b, p);
	header.number = next;
	header.end = Math.min(end, next + size);
	return size < 20 ? undefined : header;
}

/** Whether this can be the first packet of a connection. */
export const looksLikeQuic = (b: Uint8Array, at: number, end: number): boolean => {
	if (end - at < 20 || !(b[at]! & 0x80)) return false;
	const version = u32(b, at + 1);
	return b[at + 5]! <= 20 && (!!saltOf(version) || !version || /^[QT]0\d\d$/.test(tag(version)) || version >>> 8 === 0xff0000);
};

interface Keys {
	key: Uint8Array;
	iv: Uint8Array;
	head: Uint8Array;
}
const ascii = new TextEncoder();
function label(secret: Uint8Array, name: string, length: number): Uint8Array {
	const text = ascii.encode(`tls13 ${name}`);
	return expand(sha256, secret, Uint8Array.of(0, length, text.length, ...text, 0), length);
}
/** `dcid`: the address the client chose for the server in its very first packet. */
export function initialKeys(version: number, dcid: Uint8Array, client: boolean): Keys | undefined {
	const salt = saltOf(version);
	if (!salt) return undefined;
	const secret = label(extract(sha256, dcid, salt), client ? 'client in' : 'server in', 32);
	const prefix = version === 0x6b3343cf ? 'quicv2' : 'quic';
	return { key: label(secret, `${prefix} key`, 16), iv: label(secret, `${prefix} iv`, 12), head: label(secret, `${prefix} hp`, 16) };
}

/** What an initial packet carries, or undefined when the key doesn't fit. */
export function openInitial(b: Uint8Array, header: QuicHeader, keys: Keys): { number: number; data: Uint8Array } | undefined {
	const { at, number, end } = header;
	if (number + 20 > end) return undefined;
	const mask = ecb(keys.head, { disablePadding: true }).encrypt(b.slice(number + 4, number + 20));
	const first = b[at]! ^ (mask[0]! & 0x0f);
	const size = (first & 3) + 1;
	const head = b.slice(at, number + size);
	head[0] = first;
	let count = 0;
	for (let i = 0; i < size; i++) count = count * 256 + (head[number - at + i]! ^= mask[1 + i]!);
	const nonce = keys.iv.slice();
	for (let i = 0; i < size; i++) nonce[11 - i]! ^= (count / 256 ** i) & 255;
	try {
		return { number: count, data: gcm(keys.key, nonce, head).decrypt(b.slice(number + size, end)) };
	} catch {
		return undefined;
	}
}

export const QUIC_FRAMES: Record<number, string> = { 0: 'PADDING', 1: 'PING', 2: 'ACK', 3: 'ACK', 6: 'CRYPTO', 0x1c: 'CONNECTION_CLOSE' };
export interface QuicFrame {
	type: number;
	at: number;
	end: number;
	/** For CRYPTO: where this piece belongs. */
	offset: number;
	dataAt: number;
}
/** The frames that can be in an initial packet. */
export function framesIn(b: Uint8Array): QuicFrame[] {
	const frames: QuicFrame[] = [];
	for (let p = 0; p < b.length && frames.length < 500; ) {
		const at = p;
		const type = b[p++]!;
		let offset = 0;
		let dataAt = p;
		let size = 0;
		if (!type) while (p < b.length && !b[p]) p++;
		else if (type === 2 || type === 3) {
			let count = 0;
			for (let i = 0; i < 4; i++) {
				let value;
				[value, p] = varint(b, p);
				if (i === 2) count = value;
			}
			for (let i = Math.min(count * 2, b.length) + (type === 3 ? 3 : 0); i > 0 && p < b.length; i--) [, p] = varint(b, p);
		} else if (type === 6) {
			[offset, p] = varint(b, p);
			[size, dataAt] = varint(b, p);
			p = dataAt + size;
		} else if (type === 0x1c) {
			[, p] = varint(b, p);
			[, p] = varint(b, p);
			[size, dataAt] = varint(b, p);
			p = dataAt + size;
		} else if (type !== 1) break;
		if (p > b.length || !Number.isSafeInteger(p)) break;
		frames.push({ type, at, end: p, offset, dataAt });
	}
	return frames;
}

/** Puts the pieces of the first message in order. Browsers mix them up on purpose. */
export class Crypto {
	private pieces: { offset: number; data: Uint8Array }[] = [];
	private size = 0;
	add(offset: number, data: Uint8Array): void {
		if (this.size + data.length > 65_536 || offset > 65_536 || this.pieces.length > 400) return;
		this.size += data.length;
		this.pieces.push({ offset, data });
	}
	/** Everything from the start up to the first gap. */
	get start(): Uint8Array {
		this.pieces.sort((a, b) => a.offset - b.offset);
		let end = 0;
		for (const { offset, data } of this.pieces) if (offset <= end) end = Math.max(end, offset + data.length);
		const out = new Uint8Array(end);
		for (const { offset, data } of this.pieces) if (offset < end) out.set(data.subarray(0, end - offset), offset);
		return out;
	}
	/** The first handshake message, once it's complete. */
	get message(): Uint8Array | undefined {
		const start = this.start;
		const size = 4 + (start[1]! << 16) + u16(start, 2);
		return start.length >= 4 && start.length >= size ? start.subarray(0, size) : undefined;
	}
}
