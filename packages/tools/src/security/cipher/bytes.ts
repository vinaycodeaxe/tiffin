import { gunzipSync, gzipSync, unzlibSync, zlibSync } from 'fflate';

/** Ways to write bytes with printable characters, in both directions. They throw `Unreadable` for what they can't read. */
export class Unreadable extends Error {}

export const BASE58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
export const BASE62 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
const BASE45 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:';
const BASE64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const BASE91 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789!#$%&()*+,./:;<=>?@[]^_`{|}~"';
const printable = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => String.fromCharCode(from + i)).join('');
/** Three alphabets for the same idea: four bytes as five digits. */
export const BASE85 = {
	Ascii85: printable(33, 117),
	Z85: '0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ.-:+=^!/*?&<>()[]{}@%$#',
	'RFC 1924': '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz!#$%&()*+-;<=>?@^_`{|}~'
} as const;
export type Base85 = keyof typeof BASE85;

const packed = (text: string) => text.replace(/\s+/g, '');
function digitsOf(text: string, alphabet: string): number[] {
	return Array.from(text, (sign) => {
		const digit = alphabet.indexOf(sign);
		if (digit < 0) throw new Unreadable();
		return digit;
	});
}

/** Alphabets of 2, 32 or 64 characters, where each stands for a few bits. */
function fromBits(text: string, alphabet: string, bits: number): Uint8Array {
	const out: number[] = [];
	let held = 0;
	let value = 0;
	for (const digit of digitsOf(text, alphabet)) {
		value = ((value << bits) | digit) & 0xffff;
		held += bits;
		if (held >= 8) out.push((value >> (held -= 8)) & 0xff);
	}
	// More than a few bits without a byte means that a character is missing.
	if (held >= bits) throw new Unreadable();
	return Uint8Array.from(out);
}
function toBits(bytes: Uint8Array, alphabet: string, bits: number, block: number): string {
	let out = '';
	let held = 0;
	let value = 0;
	for (const byte of bytes) {
		value = ((value << 8) | byte) & 0xffff;
		for (held += 8; held >= bits; ) out += alphabet[(value >> (held -= bits)) & (2 ** bits - 1)];
	}
	if (held) out += alphabet[(value << (bits - held)) & (2 ** bits - 1)];
	return out.padEnd(Math.ceil(out.length / block) * block, '=');
}

export const fromBase64 = (text: string) => fromBits(packed(text).replace(/=*$/, '').replace(/-/g, '+').replace(/_/g, '/'), BASE64, 6);
export const toBase64 = (bytes: Uint8Array, forLinks = false) => {
	const text = toBits(bytes, BASE64, 6, 4);
	return forLinks ? text.replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_') : text;
};
export const fromBase32 = (text: string) => fromBits(packed(text).replace(/=*$/, '').toUpperCase(), BASE32, 5);
export const toBase32 = (bytes: Uint8Array) => toBits(bytes, BASE32, 5, 8);

/** Base58 and Base62 write all bytes as one large number. Each zero byte at the start is the alphabet's first character. */
const MOST_LARGE = 100_000;
/** So many digits at once are a number below 2^53. One by one, a long text would take half a minute. */
const TOGETHER = 8;
export function fromLarge(text: string, alphabet: string): Uint8Array {
	const digits = digitsOf(packed(text), alphabet);
	if (digits.length > 1.4 * MOST_LARGE) throw new Unreadable();
	const size = alphabet.length;
	let value = 0n;
	for (let i = 0; i < digits.length; i += TOGETHER) {
		const part = digits.slice(i, i + TOGETHER);
		value = value * BigInt(size ** part.length) + BigInt(part.reduce((sum, digit) => sum * size + digit, 0));
	}
	const first = digits.findIndex(Boolean);
	const zeros = first < 0 ? digits.length : first;
	const hex = value ? value.toString(16) : '';
	const length = Math.ceil(hex.length / 2);
	const pairs = hex.padStart(2 * length, '0');
	const out = new Uint8Array(zeros + length);
	for (let i = 0; i < length; i++) out[zeros + i] = parseInt(pairs.slice(2 * i, 2 * i + 2), 16);
	return out;
}
export function toLarge(bytes: Uint8Array, alphabet: string): string {
	if (bytes.length > MOST_LARGE) throw new Unreadable();
	const size = alphabet.length;
	const zero = alphabet[0]!;
	const first = bytes.findIndex(Boolean);
	const value = first < 0 ? 0n : BigInt(`0x${Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')}`);
	// Each of these has twice as many digits as the one before. So the number is cut in halves, and those again.
	const halves = [BigInt(size ** TOGETHER)];
	while (halves.at(-1)! <= value) halves.push(halves.at(-1)! ** 2n);
	const write = (part: bigint, level: number): string => {
		if (!part) return zero.repeat(TOGETHER * 2 ** level);
		if (level) return write(part / halves[level - 1]!, level - 1) + write(part % halves[level - 1]!, level - 1);
		let digits = '';
		for (let rest = Number(part), i = 0; i < TOGETHER; i++, rest = Math.floor(rest / size)) digits = alphabet[rest % size]! + digits;
		return digits;
	};
	const digits = write(value, halves.length - 1);
	let start = 0;
	while (digits[start] === zero) start++;
	return zero.repeat(first < 0 ? bytes.length : first) + digits.slice(start);
}

/** RFC 9285: two bytes as three digits. */
export function fromBase45(text: string): Uint8Array {
	const digits = digitsOf(text.replace(/[\r\n]+/g, ''), BASE45);
	if (digits.length % 3 === 1) throw new Unreadable();
	const out: number[] = [];
	for (let i = 0; i < digits.length; i += 3) {
		const [a, b, c] = digits.slice(i, i + 3) as [number, number, number?];
		const value = a + b * 45 + (c ?? 0) * 2025;
		if (value > (c === undefined ? 0xff : 0xffff)) throw new Unreadable();
		if (c !== undefined) out.push(value >> 8);
		out.push(value & 0xff);
	}
	return Uint8Array.from(out);
}
export function toBase45(bytes: Uint8Array): string {
	let out = '';
	for (let i = 0; i < bytes.length; i += 2) {
		const pair = i + 1 < bytes.length;
		let value = pair ? bytes[i]! * 256 + bytes[i + 1]! : bytes[i]!;
		for (let digit = 0; digit < (pair ? 3 : 2); digit++) {
			out += BASE45[value % 45];
			value = Math.floor(value / 45);
		}
	}
	return out;
}

export function fromBase85(text: string, kind: Base85): Uint8Array {
	let clean = packed(text);
	if (kind === 'Ascii85') clean = clean.replace(/^<~|~>$/g, '').replace(/z/g, '!!!!!');
	const digits = digitsOf(clean, BASE85[kind]);
	if (digits.length % 5 === 1) throw new Unreadable();
	const out: number[] = [];
	for (let i = 0; i < digits.length; i += 5) {
		const five = digits.slice(i, i + 5);
		const given = five.length;
		while (five.length < 5) five.push(84);
		const value = five.reduce((sum, digit) => sum * 85 + digit, 0);
		if (value > 0xffffffff) throw new Unreadable();
		for (let byte = 0; byte < given - 1; byte++) out.push(Math.floor(value / 256 ** (3 - byte)) % 256);
	}
	return Uint8Array.from(out);
}
export function toBase85(bytes: Uint8Array, kind: Base85): string {
	let out = '';
	for (let i = 0; i < bytes.length; i += 4) {
		const four = bytes.slice(i, i + 4);
		let value = 0;
		for (let byte = 0; byte < 4; byte++) value = value * 256 + (four[byte] ?? 0);
		if (kind === 'Ascii85' && !value && four.length === 4) {
			out += 'z';
			continue;
		}
		let five = '';
		for (let digit = 0; digit < 5; digit++) {
			five = BASE85[kind][value % 85] + five;
			value = Math.floor(value / 85);
		}
		out += five.slice(0, four.length + 1);
	}
	return out;
}

/** basE91 by Joachim Henke: 13 or 14 bits as two characters. */
export function fromBase91(text: string): Uint8Array {
	const out: number[] = [];
	let first = -1;
	let value = 0;
	let held = 0;
	for (const digit of digitsOf(packed(text), BASE91)) {
		if (first < 0) {
			first = digit;
			continue;
		}
		first += digit * 91;
		value |= first << held;
		held += (first & 8191) > 88 ? 13 : 14;
		first = -1;
		for (; held > 7; held -= 8) {
			out.push(value & 0xff);
			value >>>= 8;
		}
	}
	if (first >= 0) out.push((value | (first << held)) & 0xff);
	return Uint8Array.from(out);
}
export function toBase91(bytes: Uint8Array): string {
	let out = '';
	let value = 0;
	let held = 0;
	for (const byte of bytes) {
		value |= byte << held;
		held += 8;
		if (held <= 13) continue;
		let part = value & 8191;
		const bits = part > 88 ? 13 : 14;
		if (bits === 14) part = value & 16383;
		value >>>= bits;
		held -= bits;
		out += BASE91[part % 91]! + BASE91[Math.floor(part / 91)]!;
	}
	if (held) {
		out += BASE91[value % 91];
		if (held > 7 || value > 90) out += BASE91[Math.floor(value / 91)];
	}
	return out;
}

/** Numbers that stand for characters, with or without gaps and marks such as 0x. */
export function fromNumbers(text: string, base: 2 | 8 | 10 | 16): Uint8Array | string {
	// \u0928 is a character of its own. Otherwise, four digits are two bytes, as in a hex dump.
	const wide = base === 16 && /^(?:(?:\\u|U\+)[\da-f]{4,6}\s*)+$/i.test(text.trim());
	if (wide) return String.fromCharCode(...text.match(/[\da-f]{4,6}/gi)!.map((part) => parseInt(part, 16)));
	const list = text.trim().replace(/^[[({]|[\])}]$/g, '');
	const marked = list.replace(base === 16 ? /0x|\\x|%|#/gi : base === 2 ? /0b/gi : base === 8 ? /0o|\\/gi : /$^/, ' ');
	const parts = marked.split(/[\s,;:|/-]+/).filter(Boolean);
	const digits = { 2: /^[01]+$/, 8: /^[0-7]+$/, 10: /^\d+$/, 16: /^[\da-f]+$/i }[base];
	if (!parts.length || parts.some((part) => !digits.test(part))) throw new Unreadable();
	const widths = { 2: [8, 7], 8: [3], 10: [], 16: [2] }[base];
	// A group is a character, unless groups are longer than one or all digits are in one piece.
	let numbers = parts;
	if (widths.length) {
		const all = parts.join('');
		const width = widths.find((width) => parts.every((part) => part.length === width));
		if (width && (parts.length > 1 || all.length <= 8)) numbers = parts;
		else if (parts.some((part) => part.length > widths[0]!) || parts.length === 1 || base === 2) {
			const fits = widths.find((width) => all.length % width === 0);
			if (!fits) throw new Unreadable();
			numbers = all.match(new RegExp(`.{${fits}}`, 'g'))!;
		}
	}
	const values = numbers.map((part) => parseInt(part, base));
	if (values.every((value) => value < 256)) return Uint8Array.from(values);
	if (values.some((value) => value > 0x10ffff || (value >= 0xd800 && value < 0xe000))) throw new Unreadable();
	return String.fromCodePoint(...values);
}
export function toNumbers(bytes: Uint8Array, base: 2 | 8 | 10 | 16): string {
	const width = { 2: 8, 8: 3, 10: 1, 16: 2 }[base];
	return Array.from(bytes, (byte) => byte.toString(base).padStart(width, '0')).join(' ');
}

export function fromPercent(text: string): Uint8Array {
	const bytes = new TextEncoder().encode(text.replace(/\+/g, ' '));
	const out: number[] = [];
	let found = false;
	for (let i = 0; i < bytes.length; i++) {
		const code = bytes[i] === 37 ? String.fromCharCode(...bytes.subarray(i + 1, i + 3)) : '';
		if (/^[\da-f]{2}$/i.test(code)) {
			out.push(parseInt(code, 16));
			found = true;
			i += 2;
		} else out.push(bytes[i]!);
	}
	if (!found) throw new Unreadable();
	return Uint8Array.from(out);
}
export const toPercent = (bytes: Uint8Array): string =>
	Array.from(bytes, (byte) => (/[\w.~-]/.test(String.fromCharCode(byte)) && byte < 128 ? String.fromCharCode(byte) : `%${byte.toString(16).toUpperCase().padStart(2, '0')}`)).join('');

export function fromQuoted(text: string): Uint8Array {
	const joined = text.replace(/=[ \t]*\r?\n/g, '');
	if (joined === text && !/=[\da-f]{2}/i.test(text)) throw new Unreadable();
	if (/=(?![\da-f]{2})/i.test(joined)) throw new Unreadable();
	const out: number[] = [];
	for (const part of joined.split(/(=[\da-f]{2})/i))
		if (/^=[\da-f]{2}$/i.test(part)) out.push(parseInt(part.slice(1), 16));
		else for (const byte of new TextEncoder().encode(part)) out.push(byte);
	return Uint8Array.from(out);
}
export function toQuoted(bytes: Uint8Array): string {
	const lines = [''];
	for (const [i, byte] of bytes.entries()) {
		if (byte === 10) {
			lines.push('');
			continue;
		}
		const atEnd = bytes[i + 1] === 10 || i === bytes.length - 1;
		const plain = (byte > 32 && byte < 127 && byte !== 61) || ((byte === 32 || byte === 9) && !atEnd);
		const part = plain ? String.fromCharCode(byte) : `=${byte.toString(16).toUpperCase().padStart(2, '0')}`;
		if (lines.at(-1)!.length + part.length > 75) {
			lines[lines.length - 1] += '=';
			lines.push('');
		}
		lines[lines.length - 1] += part;
	}
	return lines.join('\n');
}

export function fromUu(text: string): Uint8Array {
	const lines = text.replace(/\r/g, '').split('\n');
	const begin = lines.findIndex((line) => /^begin [0-7]{3,4} /.test(line));
	const out: number[] = [];
	for (const line of lines.slice(begin + 1)) {
		if (begin >= 0 && /^end\s*$/.test(line)) break;
		if (!line.trim() || line === '`') continue;
		const codes = Array.from(line, (sign) => sign.charCodeAt(0) - 32);
		if (codes.some((code) => code < 0 || code > 64)) throw new Unreadable();
		const length = codes[0]! & 63;
		const given = codes.slice(1).map((code) => code & 63);
		if (given.length < Math.ceil((length * 4) / 3) || given.length > Math.ceil(length / 3) * 4 + 1) throw new Unreadable();
		const row: number[] = [];
		for (let i = 0; i < given.length; i += 4) {
			const [a = 0, b = 0, c = 0, d = 0] = given.slice(i, i + 4);
			row.push(((a << 2) | (b >> 4)) & 255, ((b << 4) | (c >> 2)) & 255, ((c << 6) | d) & 255);
		}
		out.push(...row.slice(0, length));
	}
	if (!out.length) throw new Unreadable();
	return Uint8Array.from(out);
}
export function toUu(bytes: Uint8Array): string {
	const sign = (code: number) => (code ? String.fromCharCode(code + 32) : '`');
	const lines = ['begin 644 message.txt'];
	for (let i = 0; i < bytes.length; i += 45) {
		const row = bytes.subarray(i, i + 45);
		let line = sign(row.length);
		for (let j = 0; j < row.length; j += 3) {
			const [a, b, c] = [row[j]!, row[j + 1] ?? 0, row[j + 2] ?? 0];
			line += sign(a >> 2) + sign(((a & 3) << 4) | (b >> 4)) + sign(((b & 15) << 2) | (c >> 6)) + sign(c & 63);
		}
		lines.push(line);
	}
	return [...lines, '`', 'end'].join('\n');
}

/** RFC 3492. */
const adapt = (delta: number, count: number, first: boolean) => {
	let rest = first ? Math.floor(delta / 700) : delta >> 1;
	rest += Math.floor(rest / count);
	let k = 0;
	for (; rest > 455; k += 36) rest = Math.floor(rest / 35);
	return k + Math.floor((36 * rest) / (rest + 38));
};
const threshold = (k: number, bias: number) => Math.min(26, Math.max(1, k - bias));
function labelFromPuny(text: string): string {
	const cut = text.lastIndexOf('-');
	const out = Array.from(cut > 0 ? text.slice(0, cut) : '', (sign) => sign.codePointAt(0)!);
	if (out.some((code) => code > 127)) throw new Unreadable();
	let n = 128;
	let bias = 72;
	let i = 0;
	for (let at = cut > 0 ? cut + 1 : 0; at < text.length; ) {
		const before = i;
		for (let weight = 1, k = 36; ; k += 36) {
			const digit = '0123456789abcdefghijklmnopqrstuvwxyz'.indexOf((text[at++] ?? '!').toLowerCase());
			if (digit < 0) throw new Unreadable();
			const value = digit < 10 ? digit + 26 : digit - 10;
			i += value * weight;
			const t = threshold(k, bias);
			if (value < t) break;
			weight *= 36 - t;
			if (i > 0x7fffffff || weight > 0x7fffffff) throw new Unreadable();
		}
		bias = adapt(i - before, out.length + 1, before === 0);
		n += Math.floor(i / (out.length + 1));
		i %= out.length + 1;
		if (n > 0x10ffff || (n >= 0xd800 && n < 0xe000)) throw new Unreadable();
		out.splice(i++, 0, n);
	}
	return String.fromCodePoint(...out);
}
function labelToPuny(label: string): string {
	const codes = Array.from(label, (sign) => sign.codePointAt(0)!);
	let out = codes.filter((code) => code < 128).map((code) => String.fromCharCode(code)).join('');
	const basic = out.length;
	if (basic) out += '-';
	let n = 128;
	let delta = 0;
	let bias = 72;
	for (let done = basic; done < codes.length; delta++, n++) {
		const next = Math.min(...codes.filter((code) => code >= n));
		delta += (next - n) * (done + 1);
		n = next;
		for (const code of codes) {
			if (code < n) delta++;
			if (code !== n) continue;
			let q = delta;
			for (let k = 36; ; k += 36) {
				const t = threshold(k, bias);
				const digit = q < t ? q : t + ((q - t) % (36 - t));
				out += 'abcdefghijklmnopqrstuvwxyz0123456789'[digit];
				if (q < t) break;
				q = Math.floor((q - t) / (36 - t));
			}
			bias = adapt(delta, done + 1, done === basic);
			delta = 0;
			done++;
		}
	}
	return out;
}
export function fromPunycode(text: string): string {
	if (/xn--/i.test(text)) return text.replace(/\bxn--([a-z\d-]+)/gi, (_, label: string) => labelFromPuny(label));
	const label = text.trim();
	if (!/^[\x21-\x7e]+$/.test(label) || !/-?[a-z\d]+$/i.test(label)) throw new Unreadable();
	return labelFromPuny(label);
}
export const toPunycode = (text: string): string => text.replace(/[^\s./:@]*[^\x00-\x7f][^\s./:@]*/g, (label) => `xn--${labelToPuny(label.toLowerCase())}`);

export function xor(bytes: Uint8Array, key: Uint8Array): Uint8Array {
	if (!key.length) throw new Unreadable();
	return bytes.map((byte, i) => byte ^ key[i % key.length]!);
}

/** What comes out of packed data at most, in bytes. */
const MOST = 1 << 20;
/** Packed data shows by its first bytes how it was made. */
export function unpack(data: Uint8Array): Uint8Array {
	const [first = 0, second = 0, third] = data;
	const gzip = first === 0x1f && second === 0x8b && third === 8;
	if (!gzip && ((first & 15) !== 8 || first > 0x78 || (first * 256 + second) % 31 || data.length < 8)) throw new Unreadable();
	try {
		// One byte more than that shows that there's more.
		const out = (gzip ? gunzipSync : unzlibSync)(data, { out: new Uint8Array(MOST + 1) });
		if (out.length <= MOST) return out.slice();
	} catch {
		// Cut off, or no packed data after all
	}
	throw new Unreadable();
}
export const pack = (data: Uint8Array, kind: string): Uint8Array => (kind === 'zlib' ? zlibSync(data) : gzipSync(data, { mtime: 0 }));
