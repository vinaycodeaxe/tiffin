/** Bytes written as text, and read from it again. */
import { bytesToBase64 } from './codec';

export const hexByte = (byte: number) => byte.toString(16).toUpperCase().padStart(2, '0');

const printable = (byte: number) => byte >= 32 && byte < 127;

/** What a hex view shows beside the numbers. */
export const asciiOf = (bytes: Uint8Array, other = '.') => Array.from(bytes, (b) => (printable(b) ? String.fromCharCode(b) : other)).join('');

const lines = <T>(bytes: Uint8Array, length: number, write: (row: Uint8Array, at: number) => T): T[] =>
	Array.from({ length: Math.ceil(bytes.length / length) }, (_, i) => write(bytes.subarray(i * length, (i + 1) * length), i * length));

/** As `xxd` writes it. `xxd -r` turns it into the file again. */
const dump = (bytes: Uint8Array, start: number) =>
	lines(bytes, 16, (row, at) => {
		const pairs = lines(row, 2, (pair) => Array.from(pair, (b) => b.toString(16).padStart(2, '0')).join('')).join(' ');
		return `${(start + at).toString(16).padStart(8, '0')}: ${pairs.padEnd(39)}  ${asciiOf(row)}`;
	}).join('\n');

const ESCAPES: Record<number, string> = { 9: '\\t', 10: '\\n', 13: '\\r', 39: "\\'", 92: '\\\\' };
const python = (row: Uint8Array) => `b'${Array.from(row, (b) => ESCAPES[b] ?? (printable(b) ? String.fromCharCode(b) : `\\x${b.toString(16).padStart(2, '0')}`)).join('')}'`;

/** Letters in the encoding that fits. What isn't a letter in any shows as a dot. */
function words(bytes: Uint8Array): string {
	try {
		const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
		if (!text.includes('\0')) return text;
	} catch {
		// Another encoding, or no text.
	}
	const zeros = (from: number) => bytes.filter((b, i) => i % 2 === from && b === 0).length;
	for (const [from, name] of [[1, 'utf-16le'], [0, 'utf-16be']] as const)
		if (bytes.length > 1 && zeros(from) > bytes.length / 4) return new TextDecoder(name).decode(bytes.subarray(0, bytes.length & ~1)).replace(/\0/g, '');
	return Array.from(bytes, (b) => (printable(b) || b >= 160 || b === 9 || b === 10 || b === 13 ? String.fromCharCode(b) : '.')).join('');
}

export const byteFormats = ['hex', 'text', 'c', 'python', 'base64', 'dump'] as const;
export type ByteFormat = (typeof byteFormats)[number];

/** `start` is where the bytes are in their file. Only a dump says so. */
export function writeBytes(bytes: Uint8Array, format: ByteFormat, start = 0): string {
	switch (format) {
		case 'hex':
			return Array.from(bytes, hexByte).join(' ');
		case 'text':
			return words(bytes);
		case 'c':
			return `unsigned char data[${bytes.length}] = {\n${lines(bytes, 12, (row) => `\t${Array.from(row, (b) => `0x${b.toString(16).padStart(2, '0')}`).join(', ')}`).join(',\n')}\n};`;
		case 'python':
			return bytes.length > 16 ? `data = (\n${lines(bytes, 16, (row) => `    ${python(row)}`).join('\n')}\n)` : `data = ${python(bytes)}`;
		case 'base64':
			return bytesToBase64(bytes);
		case 'dump':
			return dump(bytes, start);
	}
}

const pairs = (digits: string) => Uint8Array.from({ length: digits.length / 2 }, (_, i) => parseInt(digits.slice(i * 2, i * 2 + 2), 16));

/** The same bytes over and over, `length` of them in all. */
export function repeated(bytes: Uint8Array, length: number): Uint8Array<ArrayBuffer> {
	const out = new Uint8Array(length);
	out.set(bytes.subarray(0, length));
	// What's there already, so twice as many each time.
	for (let done = bytes.length; done && done < length; done *= 2) out.copyWithin(done, 0, done);
	return out;
}

/** A star in a dump stands for any number of lines. A phone can take as many bytes as this. */
const DUMP_MOST = 64 * 1024 * 1024;

/** The bytes in what `xxd` or `hexdump -C` wrote: each line says where it starts, so it's easy to tell. */
function readDump(text: string): Uint8Array | null {
	const parts: Uint8Array[] = [];
	let first: number | undefined;
	let size = 0;
	let last = new Uint8Array(0);
	let again = false;
	for (const line of text.split('\n')) {
		if (!line.trim()) continue;
		if (line.trim() === '*') {
			again = true;
			continue;
		}
		const [, place, colon, rest = ''] = /^\s*([\da-f]{6,16})(:?)(?:\s(.*))?$/i.exec(line) ?? [];
		if (!place) return null;
		const at = parseInt(place, 16);
		first ??= at;
		// Lines like the one before are left out, with a star in their place.
		const missing = at - first - size;
		if (again && missing > 0 && missing % last.length === 0) {
			if (at - first > DUMP_MOST) return null;
			parts.push(repeated(last, missing));
			size += missing;
		}
		again = false;
		if (at !== first + size) return null;
		const digits = (colon ? rest.trimStart().split(/\s\s/)[0]! : rest.split('|')[0]!).replace(/\s/g, '');
		if (!/^([\da-f]{2})*$/i.test(digits)) return null;
		last = pairs(digits);
		parts.push(last);
		size += last.length;
	}
	const out = new Uint8Array(size);
	let to = 0;
	for (const part of parts) {
		out.set(part, to);
		to += part.length;
	}
	return size ? out : null;
}

/** Typed or pasted hex, however it's written: 4D5A, 4d 5a, 0x4D, 0x5A, \x4d\x5a, 4D:5A or a dump. Nothing when it isn't hex. */
export function readHex(text: string): Uint8Array | null {
	// Clearly a dump. When a line is missing, its places would otherwise pass for bytes.
	if (/^\s*[\da-f]{6,16}(: |\s\s.*\|)/i.test(text)) return readDump(text);
	const dumped = text.trim().includes('\n') ? readDump(text) : null;
	if (dumped) return dumped;
	const parts = text.replace(/\\x|%|\b0x|\bb(?=['"])/gi, ' ').split(/[\s,;:{}[\]()'"-]+/).filter(Boolean);
	return parts.length && parts.every((part) => /^([\da-f]{2})+$/i.test(part)) ? pairs(parts.join('')) : null;
}

/** Bytes to look for. Where `mask` has no bits set, anything will do. */
export interface BytePattern {
	bytes: Uint8Array;
	mask: Uint8Array;
}

/** Hex with question marks for digits that can be any: 4D 5A ?? ?? 0?. */
export function readPattern(text: string): BytePattern | null {
	const digits = text.replace(/\\x|%|\b0x/gi, ' ').replace(/[\s,;:-]+/g, '');
	if (!/^([\da-f?]{2})+$/i.test(digits) || /^\?+$/.test(digits)) return null;
	return { bytes: pairs(digits.replace(/\?/g, '0')), mask: pairs(digits.replace(/[^?]/g, 'F').replace(/\?/g, '0')) };
}
