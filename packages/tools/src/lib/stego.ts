/**
 * Text or a small file in the lowest bits of a picture's colours, where nobody sees them.
 *
 * One bit in each of red, green and blue, pixel by pixel from the top left, the highest bit of each byte first. That's how
 * most tools do it (`b1,rgb,lsb,xy` in zsteg), so others can read it too. Pixels that are fully see-through are left alone.
 *
 * What's hidden: "Tifn", a version, flags, the length (4 bytes), then
 *  - without a passphrase a checksum (4 bytes) and the content,
 *  - with one a salt (16), a nonce (12) and the content, encrypted with AES-256-GCM. The key is made of the passphrase with
 *    PBKDF2 (SHA-256, 600,000 rounds), and everything in front of the nonce is protected from changes too.
 * The content is a byte for its kind, for a file its name, and the data, packed with deflate if that makes it smaller.
 */
import { deflateSync, Inflate, strFromU8, strToU8 } from 'fflate';
import { ToolError } from '@tiffin/core';
import { crc32 } from './office-package';
import { joinBytes, type Raster } from './png-raw';

const SIGN = 'Tifn';
const VERSION = 1;
const ENCRYPTED = 1;
const ROUNDS = 600_000;
const HEADER = SIGN.length + 6;
/** In front of the content: with a passphrase, and without one. */
const LOCKED = HEADER + 16 + 12 + 16;
const OPEN = HEADER + 4;
/** Nothing larger comes out, whatever a picture says. */
const UNPACKED_MOST = 200 * 1024 * 1024;
/** As much of a text as is shown. */
const TEXT_MOST = 20_000;

/** Of a text that's too long to be shown, `text` is the start and `data` has all of it. */
export type Hidden = { text: string; data?: Uint8Array<ArrayBuffer> } | { name: string; data: Uint8Array<ArrayBuffer> };

const big = (value: number) => Uint8Array.from([value >>> 24, value >>> 16, value >>> 8, value]);
const readBig = (b: Uint8Array, at: number) => ((b[at]! << 24) | (b[at + 1]! << 16) | (b[at + 2]! << 8) | b[at + 3]!) >>> 0;

/** Where the bits go: a colour of each pixel that can be seen. */
function* places({ samples, channels }: Raster): Generator<number> {
	const each = channels.length;
	for (let i = 0; i < samples.length; i += each) {
		if (each === 4 && !samples[i + 3]) continue;
		yield i;
		yield i + 1;
		yield i + 2;
	}
}

/** How many bytes of content fit, before they're packed. */
export function roomIn({ width, height, samples, channels }: Raster, locked: boolean): number {
	let pixels = width * height;
	if (channels.length === 4) for (let i = 3; i < samples.length; i += 4) if (!samples[i]) pixels--;
	return Math.max(0, Math.floor((pixels * 3) / 8) - (locked ? LOCKED : OPEN) - 1);
}

/** The content as it's hidden: what it is, and its bytes. */
function pack(hidden: Hidden): Uint8Array {
	const text = 'text' in hidden;
	const name = text ? new Uint8Array(0) : strToU8(hidden.name.slice(0, 200));
	const data = text ? strToU8(hidden.text) : hidden.data;
	const packed = deflateSync(data, { level: 9 });
	const smaller = packed.length < data.length;
	return joinBytes([Uint8Array.from([(text ? 0 : 1) | (smaller ? 2 : 0)]), ...(text ? [] : [Uint8Array.from([name.length >> 8, name.length & 255]), name]), smaller ? packed : data]);
}

const damaged = () => new ToolError('What’s hidden here is damaged.', 'The picture was changed or compressed after something was hidden in it. Ask for the original file.');

/** Takes in a little at a time, as each byte can become a thousand, and stops soon after the limit. */
function inflated(data: Uint8Array): Uint8Array<ArrayBuffer> {
	const step = 16_384;
	const parts: Uint8Array[] = [];
	let size = 0;
	const inflate = new Inflate((part) => {
		if ((size += part.length) > UNPACKED_MOST) throw damaged();
		parts.push(part);
	});
	for (let at = 0; at < data.length; at += step) inflate.push(data.subarray(at, at + step), at + step >= data.length);
	return joinBytes(parts);
}

function unpack(content: Uint8Array): Hidden {
	const kind = content[0];
	if (kind === undefined || kind > 3) throw damaged();
	let at = 1;
	let name = '';
	if (kind & 1) {
		const length = (content[1]! << 8) | content[2]!;
		name = strFromU8(content.subarray(3, 3 + length));
		at = 3 + length;
	}
	let data = content.slice(at);
	if (kind & 2)
		try {
			data = inflated(data);
		} catch {
			throw damaged();
		}
	// Only the last part of a path: a name must not point anywhere.
	if (kind & 1) return { name: name.replace(/^.*[\\/]/, '').replace(/[\x00-\x1f\u202a-\u202e\u2066-\u2069]/g, '') || 'hidden.bin', data };
	// No letter takes more than four bytes.
	const text = strFromU8(data.subarray(0, TEXT_MOST * 4));
	return text.length > TEXT_MOST ? { text: text.slice(0, TEXT_MOST), data } : { text };
}

async function keyFor(passphrase: string, salt: Uint8Array): Promise<CryptoKey> {
	const base = await crypto.subtle.importKey('raw', strToU8(passphrase.normalize('NFC')) as BufferSource, 'PBKDF2', false, ['deriveKey']);
	return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt: salt as BufferSource, iterations: ROUNDS }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

/** Hides something in the picture's own numbers. */
export async function hide(raster: Raster, hidden: Hidden, passphrase = ''): Promise<void> {
	const content = pack(hidden);
	const head = (length: number) => joinBytes([strToU8(SIGN), Uint8Array.from([VERSION, passphrase ? ENCRYPTED : 0]), big(length)]);
	let whole: Uint8Array;
	if (passphrase) {
		const [salt, nonce] = [crypto.getRandomValues(new Uint8Array(16)), crypto.getRandomValues(new Uint8Array(12))];
		const start = joinBytes([head(content.length + 16), salt]);
		const sealed = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce as BufferSource, additionalData: start as BufferSource }, await keyFor(passphrase, salt), content as BufferSource);
		whole = joinBytes([start, nonce, new Uint8Array(sealed)]);
	} else whole = joinBytes([head(content.length), big(crc32(content)), content]);

	const { samples } = raster;
	let bit = 0;
	for (const at of places(raster)) {
		if (bit >= whole.length * 8) return;
		samples[at] = (samples[at]! & ~1) | ((whole[bit >> 3]! >> (7 - (bit & 7))) & 1);
		bit++;
	}
	if (bit < whole.length * 8) throw new ToolError('This is too much for the picture.', 'Choose a larger picture or hide less.');
}

/** Reads `count` bytes, or as many as there are. */
function take(bits: Generator<number>, { samples }: Raster, count: number): Uint8Array {
	const out = new Uint8Array(count);
	for (let i = 0; i < count; i++)
		for (let k = 0; k < 8; k++) {
			const { value, done } = bits.next();
			if (done) return out.subarray(0, i);
			out[i] = (out[i]! << 1) | (samples[value]! & 1);
		}
	return out;
}

/** What `hide` put there. `null` if there's nothing of ours, and 'locked' if it needs a passphrase. */
export async function reveal(raster: Raster, passphrase = ''): Promise<Hidden | 'locked' | null> {
	if (!raster.channels.startsWith('rgb') || raster.depth !== 8) return null;
	const bits = places(raster);
	const head = take(bits, raster, HEADER);
	if (strFromU8(head.subarray(0, 4), true) !== SIGN || head[4] !== VERSION) return null;
	const length = readBig(head, 6);
	const most = (raster.width * raster.height * 3) / 8;
	if (length > most) throw damaged();
	if (!(head[5]! & ENCRYPTED)) {
		const sum = readBig(take(bits, raster, 4), 0);
		const content = take(bits, raster, length);
		if (content.length < length || crc32(content) !== sum) throw damaged();
		return unpack(content);
	}
	if (!passphrase) return 'locked';
	const [salt, nonce] = [take(bits, raster, 16), take(bits, raster, 12)];
	const sealed = take(bits, raster, length);
	let content: ArrayBuffer;
	try {
		content = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: nonce as BufferSource, additionalData: joinBytes([head, salt]) as BufferSource }, await keyFor(passphrase, salt), sealed as BufferSource);
	} catch {
		throw new ToolError('This passphrase doesn’t open it.', 'Check capitals and spaces. If it’s right, the picture was changed after something was hidden in it.');
	}
	return unpack(new Uint8Array(content));
}
