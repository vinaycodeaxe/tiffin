/** Looks for text, bytes or a pattern in a file of any size. */
import { ToolError } from '@tiffin/core';
import { Places, windows, type PlaceList } from './byte-windows';
import { readPattern } from './hex-text';

export type Query =
	| { kind: 'text'; text: string; matchCase: boolean }
	/** Digits can be question marks. */
	| { kind: 'hex'; text: string }
	/** A regular expression over the bytes, each of them a character from \x00 to \xff. */
	| { kind: 'regex'; text: string; matchCase: boolean };

/** What text was found as. Where it's plain bytes, the first stands for all. */
export const textEncodings = ['UTF-8', 'UTF-16 LE', 'UTF-16 BE'] as const;

interface Needle {
	bytes: Uint8Array;
	/** The same in the other case, byte by byte. */
	other: Uint8Array;
	/** The bits that count. */
	mask: Uint8Array;
	kind: number;
}

/** Called for every place. Ends the search when it says so. */
type Hit = (at: number, length: number, kind: number) => boolean | void;
interface Finder {
	before: number;
	after: number;
	/** Looks at the places from `from` to `to`, and says where the last one it found ends. */
	find(bytes: Uint8Array, from: number, to: number, hit: Hit): number;
}

const utf16 = (text: string, little: boolean) => {
	const bytes = new Uint8Array(text.length * 2);
	const view = new DataView(bytes.buffer);
	for (let i = 0; i < text.length; i++) view.setUint16(i * 2, text.charCodeAt(i), little);
	return bytes;
};
const ENCODE = [(text: string) => new TextEncoder().encode(text), (text: string) => utf16(text, true), (text: string) => utf16(text, false)];
const DECODE = ['utf-8', 'utf-16le', 'utf-16be'];

function textNeedles(text: string, matchCase: boolean): Needle[] {
	// One letter of ASCII is the same byte everywhere.
	const encodings = /^[\x00-\x7f]$/.test(text) ? ENCODE.slice(0, 1) : ENCODE;
	return encodings.map((encode, kind): Needle => {
		const bytes: number[] = [];
		const other: number[] = [];
		for (const char of text) {
			const own = encode(char);
			const turned = encode(char === char.toLowerCase() ? char.toUpperCase() : char.toLowerCase());
			bytes.push(...own);
			other.push(...(matchCase || turned.length !== own.length ? own : turned));
		}
		return { bytes: Uint8Array.from(bytes), other: Uint8Array.from(other), mask: new Uint8Array(bytes.length).fill(255), kind };
	});
}

type Look = (bytes: Uint8Array, from: number, to: number, hit: Hit) => number;

/** Finds bytes by looking at the last one first. It says how far the next place can be at least (Boyer, Moore and Horspool). */
function looker({ bytes: needle, other, mask, kind }: Needle, sure?: (bytes: Uint8Array, at: number) => boolean): Look {
	const { length } = needle;
	const last = length - 1;
	const fits = (byte: number, i: number) => (byte & mask[i]!) === needle[i] || (byte & mask[i]!) === other[i];
	const jump = new Uint32Array(256).fill(length);
	const ends = new Uint8Array(256);
	for (let byte = 0; byte < 256; byte++) {
		for (let i = 0; i < last; i++) if (fits(byte, i)) jump[byte] = last - i;
		ends[byte] = Number(fits(byte, last));
	}
	return (bytes, from, to, hit) => {
		const end = Math.min(to + last, bytes.length);
		for (let at = from + last; at < end; ) {
			const byte = bytes[at]!;
			if (ends[byte]) {
				const start = at - last;
				let i = 0;
				while (i < last && fits(bytes[start + i]!, i)) i++;
				if (i === last && (!sure || sure(bytes, start))) {
					if (hit(start, length, kind)) return Infinity;
					from = start + length;
					at += length;
					continue;
				}
			}
			at += jump[byte]!;
		}
		return from;
	};
}

/** Where text with the highest byte first ends, if it goes on from here. */
function endOfBig(bytes: Uint8Array, end: number): number {
	while (bytes[end] === 0 && bytes[end + 1]! >= 32) end += 2;
	return end;
}

function textFinder(text: string, matchCase: boolean): Finder {
	const needles = textNeedles(text, matchCase);
	const folded = text.toLowerCase();
	// Letters outside ASCII have several bytes, and a mix of both cases is another letter.
	const check = !matchCase && /[^\x00-\x7f]/.test(text);
	const looks = needles.map((needle) =>
		looker(needle, check ? (bytes, at) => new TextDecoder(DECODE[needle.kind]).decode(bytes.subarray(at, at + needle.bytes.length)).toLowerCase() === folded : undefined)
	);
	return {
		before: 0,
		after: Math.max(...needles.map(({ bytes }) => bytes.length)),
		find(bytes, from, to, hit) {
			const found: [number, number, number][] = [];
			// UTF-16 text also fits from the other end, one byte later, which can be the first place after these.
			for (const look of looks) look(bytes, from, to + 1, (at, length, kind) => void found.push([at, length, kind]));
			found.sort((a, b) => a[0] - b[0]);
			let end = from;
			/** Where the text ends that the last one was in. Most of the others are in the same. */
			let last = 0;
			for (const [i, [at, length, kind]] of found.entries()) {
				if (at >= to) break;
				if (at < end) continue;
				const next = found[i + 1];
				if (kind === 2 && next?.[2] === 1 && next[0] === at + 1) {
					if (at + length > last || (last - at) % 2) last = endOfBig(bytes, at + length);
					// With the lowest byte first, the last letter has its zero after it, and the one in front belongs to something else. If nothing tells, it's the lowest, as in most files.
					if (bytes[last] === 0) continue;
				}
				if (hit(at, length, kind)) return Infinity;
				end = at + length;
			}
			return end;
		}
	};
}

/** Each byte as the character with its number. Decoding Latin-1 would turn some into others. */
const characters = (bytes: Uint8Array) => new TextDecoder('utf-16le', { ignoreBOM: true }).decode(new Uint16Array(bytes));

function regexFinder(source: string, matchCase: boolean): Finder {
	let regex: RegExp;
	try {
		regex = new RegExp(source, matchCase ? 'gs' : 'gsi');
	} catch (cause) {
		throw new ToolError('This isn’t a valid pattern.', 'Check brackets and backslashes. A byte is written as \\x4D.', { cause });
	}
	return {
		// For what has to stand before a place, and for long matches.
		before: 64,
		after: 65_536,
		find(bytes, from, to, hit) {
			const text = characters(bytes);
			regex.lastIndex = from;
			for (let match = regex.exec(text); match && match.index < to; match = regex.exec(text)) {
				const { length } = match[0];
				if (!length) regex.lastIndex++;
				else if (hit(match.index, length, 0)) return Infinity;
				else from = match.index + length;
			}
			return from;
		}
	};
}

function finderFor(query: Query): Finder {
	if (query.kind === 'text' && query.text) return textFinder(query.text, query.matchCase);
	if (query.kind === 'regex' && query.text) return regexFinder(query.text, query.matchCase);
	const pattern = query.kind === 'hex' ? readPattern(query.text) : null;
	if (!pattern) throw new ToolError('Enter bytes as pairs of hex digits, like 4D 5A. A question mark stands for any digit.');
	return { before: 0, after: pattern.bytes.length, find: looker({ ...pattern, other: pattern.bytes, kind: 0 }) };
}

export interface Found extends PlaceList {
	/** All there are. The list ends after the first `FOUND_MOST`. */
	total: number;
}
export const FOUND_MOST = 100_000;

/** Every place, one after the other: what belongs to one isn't part of the next. */
export async function search(blob: Blob, query: Query, progress?: (done: number) => void): Promise<Found> {
	const finder = finderFor(query);
	const places = new Places();
	let total = 0;
	/** Where the last place ends, which can be in the next window. */
	let end = 0;
	for await (const { at, bytes, from, to } of windows(blob, { ...finder, progress })) {
		const zero = at - from;
		const last = finder.find(bytes, Math.max(from, end - zero), to, (place, length, kind) => {
			if (total++ < FOUND_MOST) places.add(zero + place, length, kind);
		});
		end = Math.max(end, zero + last);
	}
	return { ...places.sorted(), total };
}

/** The next place after one, or the last one before it. Nothing when there's none on that side. */
export async function searchFrom(blob: Blob, query: Query, start: number, back: boolean, progress?: (done: number) => void): Promise<{ at: number; length: number } | null> {
	const finder = finderFor(query);
	let found: { at: number; length: number } | null = null;
	if (!back) {
		for await (const { at, bytes, from, to } of windows(blob, { ...finder, start, progress })) {
			finder.find(bytes, from, to, (place, length) => ((found = { at: at - from + place, length }), true));
			if (found) return found;
		}
		return null;
	}
	const size = 4 * 1024 * 1024;
	for (let to = start; to > 0; to -= size) {
		const at = Math.max(0, to - size);
		const before = Math.min(at, finder.before);
		const bytes = new Uint8Array(await blob.slice(at - before, to + finder.after).arrayBuffer());
		finder.find(bytes, before, before + to - at, (place, length) => void (found = { at: at - before + place, length }));
		if (found) return found;
		progress?.(1 - at / start);
	}
	return null;
}
