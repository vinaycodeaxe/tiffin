/** The ways others hide data in the bits of a picture, tried one after the other, and the bit planes to look at. */
import { strings } from './hex-strings';
import { cachedPages } from './file-pages';
import { fileParts } from './file-parts';
import type { Raster } from './png-raw';

/** How bits become bytes. Its name is the one that zsteg uses: b1,rgb,lsb,xy. */
export interface BitWay {
	/** How many of the lowest bits of each number. */
	bits: number;
	/** Which colours, in this order. */
	channels: string;
	/** Whether the first bit is the highest one of a byte (`lsb` in zsteg) or its lowest one (`msb`). */
	order: 'lsb' | 'msb';
	/** Row by row, or column by column. */
	path: 'xy' | 'yx';
	/** Every ninth bit isn't part of a byte, but says whether more follows. Many simple scripts use three pixels for a letter. */
	ninth?: boolean;
}
export const wayName = ({ bits, channels, order, path, ninth }: BitWay): string => `b${bits},${channels},${order},${path}${ninth ? ',8/9' : ''}`;

/** Every way that's tried for a picture with these channels. */
export function waysFor(channels: string): BitWay[] {
	const sets = channels === 'rgb' ? ['rgb', 'bgr', 'r', 'g', 'b'] : channels === 'rgba' ? ['rgb', 'bgr', 'r', 'g', 'b', 'a', 'rgba', 'abgr'] : channels === 'la' ? ['l', 'a', 'la'] : [channels];
	const ways: BitWay[] = [1, 2, 3, 4].flatMap((bits) => sets.flatMap((set) => (['lsb', 'msb'] as const).flatMap((order) => (['xy', 'yx'] as const).map((path) => ({ bits, channels: set, order, path })))));
	if (channels.startsWith('rgb')) ways.push({ bits: 1, channels: 'rgb', order: 'lsb', path: 'xy', ninth: true });
	return ways;
}

/** The bytes that come out of a picture one way, up to `most` of them. */
export function bitsOut({ width, height, channels, depth, samples }: Raster, { bits, channels: set, order, path, ninth }: BitWay, most = Infinity): Uint8Array<ArrayBuffer> {
	const each = channels.length;
	const at = Array.from(set, (channel) => channels.indexOf(channel));
	const count = Math.min(bits, depth);
	const out = new Uint8Array(Math.min(most, Math.floor((width * height * set.length * count) / 8)));
	const [outer, inner] = path === 'xy' ? [height, width] : [width, height];
	const [stepOuter, stepInner] = path === 'xy' ? [width * each, each] : [each, width * each];
	let byte = 0;
	let filled = 0;
	let done = 0;
	let skip = false;
	for (let a = 0; a < outer; a++)
		for (let b = 0; b < inner; b++) {
			const pixel = a * stepOuter + b * stepInner;
			for (const channel of at) {
				const value = samples[pixel + channel]!;
				for (let bit = count - 1; bit >= 0; bit--) {
					if (skip) {
						skip = false;
						continue;
					}
					const one = (value >> bit) & 1;
					byte = order === 'lsb' ? (byte << 1) | one : byte | (one << filled);
					if (++filled < 8) continue;
					if (done >= out.length) return out;
					out[done++] = byte;
					byte = filled = 0;
					skip = !!ninth;
				}
			}
		}
	return out;
}

export interface BitFind {
	way: BitWay;
	/** Where in the bytes it starts. */
	at: number;
	/** A readable text, or the name of a known format with how its files end. */
	text?: string;
	format?: { name: string; ext: string; length: number; exact: boolean };
}

/** As much of each way as is looked at. */
const LOOK = 8192;

/** 1 small letters, 2 capitals, 3 digits, 4 signs, 5 letters of other alphabets, and 0 for what stands between words. */
const sortOf = (char: string) => (/[\s_{}]/.test(char) ? 0 : /[a-z]/.test(char) ? 1 : /[A-Z]/.test(char) ? 2 : /\d/.test(char) ? 3 : char < '\x7f' ? 4 : 5);

/** How often the kind of letter changes, other than from a capital to a small one. In words it seldom does, in chance often. */
function turns(text: string): number {
	let count = 0;
	let last = 0;
	for (const char of text) {
		const sort = sortOf(char);
		if (sort && last && sort !== last && !(last === 2 && sort === 1)) count++;
		last = sort;
	}
	return count / text.length;
}

/** Neighbouring pixels are nearly alike, and so are the groups of bits that they make: 0x55 and 0x56, or `U` and `V`. */
function fromPixels(text: string): boolean {
	let fours = 0;
	let twos = 0;
	let steps = 0;
	let same = 0;
	for (let i = 0; i < text.length; i++) {
		const code = text.charCodeAt(i);
		const before = i ? text.charCodeAt(i - 1) : 0;
		steps += i ? Math.abs(code - before) : 0;
		if (code === before) same++;
		if (Math.abs((code >> 4) - (code & 15)) < 2) fours++;
		const pairs = [code >> 6, (code >> 4) & 3, (code >> 2) & 3, code & 3];
		if (Math.max(...pairs) - Math.min(...pairs) < 2) twos++;
	}
	return Math.max(fours, twos) > text.length * 0.55 || steps < text.length * 4 || same > text.length * 0.25;
}

/** Whether most letters are in words that can be spoken: with vowels, without many consonants in a row, and capitals only where a word starts. */
function spoken(text: string): boolean {
	const words = text.match(/[a-z]+/gi) ?? [];
	const good = words.filter((word) => word.length > 1 && /[aeiouy]/i.test(word) && !/[^aeiouy]{6}/i.test(word) && (word.match(/[a-z][A-Z]/g)?.length ?? 0) <= 1 + word.length / 8);
	return good.join('').length >= words.join('').length * 0.6;
}

/** Whether a text is meant to be one. Bits of a picture often happen to be letters. */
function meant(text: string, at: number, ascii: boolean): boolean {
	const { length } = text;
	const start = at <= 8;
	// Bits written as text, and Morse code.
	if (/^[01\s]{16,}$|^[-./\s]{16,}$/.test(text)) return new Set(text.trim()).size > 1;
	if (length < 8 || new Set(text).size < Math.min(9, length * (ascii ? 0.4 : 0.5)) || fromPixels(text) || /(.)\1{5}/.test(text)) return false;
	if (!ascii) return (text.match(/[^\x00-\x7f]/gu)?.length ?? 0) > length / 2 && !/[\u2010-\u203a].*[\u2010-\u203a].*[\u2010-\u203a]/.test(text) && turns(text) < 0.2 && (start || length > 15);
	if (/https?:\/\/|-----BEGIN/i.test(text)) return true;
	// What puzzles are solved with: name{something}. In noise, it stands between more noise.
	const flag = /[a-z]\w{1,15}\{([\w .,!?@$&'+=:/-]{6,100})\}/i.exec(text);
	const rest = flag ? text.replace(flag[0], '') : text;
	if (flag && new Set(flag[1]).size > 4 && (flag[0].match(/[a-z][A-Z]/g)?.length ?? 0) < 4 && (rest.length < 12 || turns(rest) < 0.2)) return true;
	// A bracket without its other half is chance.
	if (/[[\]{}]/.test(text.replace(/\{[^{}]*\}|\[[^[\]]*\]/g, ''))) return false;
	// Codes of letters and digits: Base64 and hex, which have no words.
	const code = /^[\w+/-]+={0,2}$/.test(text) && (/^(?:[\da-f]+|[\dA-F]+)$/.test(text) || (/\d/.test(text) && new Set(text).size > Math.min(64, length) * 0.45));
	if (start) return (turns(text) < 0.25 && spoken(text)) || (code && length > 20);
	return (turns(text) < 0.15 && spoken(text) && (text.match(/[a-z]{3,}/gi)?.length ?? 0) > 2) || (code && length > 60);
}

/** Tries every way, and lists those that give something readable or a known file. */
export async function searchBits(raster: Raster, progress?: (done: number) => void): Promise<BitFind[]> {
	const finds: BitFind[] = [];
	const ways = waysFor(raster.channels);
	for (const [i, way] of ways.entries()) {
		const bytes = bitsOut(raster, way, LOOK);
		const blob = new Blob([bytes]);
		const { at, text, kind } = await strings(blob, 7);
		const first = text.findIndex((words, k) => meant(words.trim(), at[k]!, !kind[k]));
		const { parts } = await fileParts(blob, cachedPages(bytes.length, (from, to) => bytes.slice(from, to)));
		const part = parts.find(({ at: place, sort }) => place <= 8 && sort !== 'rest');
		if (part) finds.push({ way, at: part.at, format: { name: part.name, ext: part.ext, length: part.length, exact: part.exact } });
		else if (first >= 0) finds.push({ way, at: at[first]!, text: text[first]! });
		progress?.((i + 1) / ways.length);
	}
	return finds;
}

/** One bit of one channel as black and white, in the form a canvas takes. */
export function bitPlane({ width, height, channels, samples }: Raster, channel: string, bit: number): Uint8ClampedArray<ArrayBuffer> {
	const out = new Uint8ClampedArray(width * height * 4);
	const each = channels.length;
	const from = channels.indexOf(channel);
	for (let i = 0, p = from; i < out.length; i += 4, p += each) {
		const value = (samples[p]! >> bit) & 1 ? 255 : 0;
		out[i] = out[i + 1] = out[i + 2] = value;
		out[i + 3] = 255;
	}
	return out;
}

/** The picture itself, in the form a canvas takes. */
export function asPicture({ width, height, channels, depth, samples, palette }: Raster): Uint8ClampedArray<ArrayBuffer> {
	const out = new Uint8ClampedArray(width * height * 4);
	const each = channels.length;
	const most = 2 ** depth - 1;
	const scale = (value: number) => (depth === 8 ? value : (value * 255) / most);
	for (let to = 0, from = 0; to < out.length; to += 4, from += each) {
		const first = samples[from]!;
		if (channels === 'p') for (let c = 0; c < 3; c++) out[to + c] = palette?.[first * 3 + c] ?? 0;
		else for (let c = 0; c < 3; c++) out[to + c] = scale(each < 3 ? first : samples[from + c]!);
		out[to + 3] = channels.endsWith('a') ? scale(samples[from + each - 1]!) : 255;
	}
	return out;
}
