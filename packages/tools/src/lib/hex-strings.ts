/** Readable text inside a file of any kind, as the program `strings` finds it, and in more alphabets than ASCII. */
import { Places, windows, type PlaceList } from './byte-windows';

export const stringKinds = ['ASCII', 'UTF-8', 'UTF-16 LE', 'UTF-16 BE'] as const;

export interface Strings extends PlaceList {
	/** What they say, up to `STRING_LENGTH` letters of each. */
	text: string[];
	/** All there are. The list ends after the first `STRINGS_MOST`. */
	total: number;
}
export const STRINGS_MOST = 100_000;
export const STRING_LENGTH = 1000;

// What a character is: nothing readable, something that goes with every alphabet, or a letter of one of them.
const [NONE, COMMON, LATIN, ASIAN] = [1, 2, 3, 4];
const kinds = new Uint8Array(0x10000);

function kindOf(code: number): number {
	if (code > 0xffff) return COMMON;
	return (kinds[code] ||= classify(code));
}

/** Greek, Cyrillic, Armenian, Hebrew, Arabic, Ethiopic, Cree and Mongolian. */
const ALPHABETS = [
	[0x370, 0x400, 8], [0x1f00, 0x2000, 8], [0x400, 0x530, 9], [0x530, 0x590, 10], [0x590, 0x600, 11], [0x600, 0x700, 12], [0x750, 0x780, 12], [0x8a0, 0x900, 12],
	[0x1200, 0x13a0, 13], [0x1400, 0x1680, 14], [0x1800, 0x18b0, 15]
] as const;

function classify(code: number): number {
	if (code === 9 || (code >= 32 && code < 127)) return (code | 32) >= 97 && (code | 32) <= 122 ? LATIN : COMMON;
	// Joiners in Hindi and in emoji, and accents that go on any letter.
	if (code === 0x200c || code === 0x200d || (code >= 0x300 && code < 0x370)) return COMMON;
	// Parts of Korean letters, which are always written as one.
	if (code >= 0x1100 && code < 0x1200) return NONE;
	const char = String.fromCharCode(code);
	if (code < 160 || !/[\p{L}\p{M}\p{N}\p{P}\p{S}\p{Zs}]/u.test(char)) return NONE;
	if (!/[\p{L}\p{M}]/u.test(char)) return COMMON;
	if (/\p{Script=Latin}/u.test(char)) return LATIN;
	if (code >= 0x2e80) return ASIAN;
	// From Greek to Mongolian. Most alphabets have half a block of their own, and these are the ones that don't.
	const [, , number] = ALPHABETS.find(([from, to]) => code >= from && code < to) ?? [];
	return number ?? 32 + (code >> 7);
}

/** Where the alphabet changes in the middle of a word, as it does by chance, a new text starts. */
const changes = (from: number, to: number) => from !== to && from > COMMON && to > COMMON && from !== ASIAN && to !== ASIAN;

/** What a text can begin with: 1 for ASCII, 2 for a letter of several bytes in UTF-8. */
const starts = Uint8Array.from({ length: 256 }, (_, byte) => ((byte >= 32 && byte < 127) || byte === 9 ? 1 : byte >= 0xc2 && byte < 0xf5 ? 2 : 0));

/** What two bytes are in UTF-16, for the lower one first and, times 256, for the higher one first. */
let pairs: Uint16Array | undefined;
const NEITHER = NONE * 257;

function pairKinds(most = 0x3100): Uint16Array {
	const table = new Uint16Array(0x10000).fill(NEITHER);
	for (let code = 0; code < most; code++) {
		// Chinese, Japanese and Korean fill most of the numbers there are, so that any bytes look like them.
		if (code >= 0x2100 && code < 0x3000) continue;
		const swapped = ((code & 255) << 8) | (code >> 8);
		table[code] = (table[code]! & 0xff00) | kindOf(code);
		table[swapped] = (table[swapped]! & 0xff) | (kindOf(code) << 8);
	}
	return table;
}

/** A text that's being read. It can begin in one window and end in a later one. */
class Run {
	/** Its letters so far, what the last one belongs to, and whether it has more than ASCII. */
	count = 0;
	last = COMMON;
	more = false;
	/** Where it starts in the file, what earlier windows have of it, and whether that's only its beginning. */
	start = 0;
	text = '';
	cut = false;
	/** Up to where the file has been read. */
	private read = 0;
	private room = true;
	private readonly decoder: TextDecoder;

	constructor(
		readonly encoding: 'utf-8' | 'utf-16le' | 'utf-16be',
		private readonly least: number,
		/** Takes a text that's long enough, and its bytes if the window has all of them. Returns whether there's room for more of them. */
		private readonly found: (run: Run, end: number, bytes?: Uint8Array) => boolean
	) {
		this.decoder = new TextDecoder(encoding, { ignoreBOM: true });
	}

	/** The window ends before the text does. `count` is what it has in all, and its part here goes from `from` to `to`. */
	keep(count: number, last: number, zero: number, bytes: Uint8Array, from: number, to: number): void {
		if (count && !this.count) this.start = zero + from;
		if (count) this.take(bytes, from, to);
		this.count = count;
		this.last = last;
		this.read = zero + to;
	}

	private take(bytes: Uint8Array, from: number, to: number): void {
		const end = this.room && this.text.length < STRING_LENGTH ? Math.min(to, from + STRING_LENGTH * 4) : from;
		this.text += this.decoder.decode(bytes.subarray(from, end));
		this.cut ||= end < to;
	}

	/** It ends at `to`, and its part in this window starts at `from`. */
	end(count: number, zero: number, bytes: Uint8Array, from: number, to: number): void {
		if (count >= this.least) {
			if (!this.count) this.start = zero + from;
			this.take(bytes, from, to);
			this.room = this.found(this, zero + to, this.count ? undefined : bytes.subarray(from, to));
		}
		this.count = 0;
		this.text = '';
		this.cut = false;
	}

	/** The file ends, perhaps with a byte that's too few for a letter. */
	finish(): void {
		if (this.count >= this.least) this.found(this, this.read);
	}
}

/** Latin letters that languages write with today: those of Europe, Vietnam and Turkey, and Pinyin. */
const USUAL = /[\u00c0-\u017f\u01a0\u01a1\u01af\u01b0\u01cd-\u01dc\u0218-\u021b\u1e00-\u1eff]/;

/**
 * Whether text with other letters than ASCII's is more than chance. Single ones turn up in any data, and a program's bytes
 * read as UTF-16 give a mix of many alphabets. So there has to be a word, and not too much that fits nowhere.
 */
function likely(text: string): boolean {
	const alphabets = new Set<number>();
	let strange = 0;
	for (let i = 0; i < text.length; i++) {
		const code = text.charCodeAt(i);
		if (code < 128) continue;
		const kind = kindOf(code);
		if (kind > ASIAN) alphabets.add(kind);
		else if (kind === COMMON ? code > 0xff && (code < 0x2010 || code > 0x203a) : kind === LATIN) strange++;
	}
	if (alphabets.size > 1 || strange > text.length / 2) return false;
	return (text.match(/[\p{L}\p{M}]{2,}/gu) ?? []).some((word) => {
		const other = word.replace(/[\x00-\x7f]/g, '');
		const kinds = new Set(Array.from(other, (char) => kindOf(char.charCodeAt(0))));
		kinds.delete(COMMON);
		const [kind = NONE] = kinds;
		if (kinds.size > 1 || new Set(word).size < Math.min(3, word.length)) return false;
		// Words of Chinese, Japanese and Korean aren't divided, and can be short.
		return kind === ASIAN ? other.length > 1 : kind > ASIAN ? word.length > 2 : kind === LATIN && word.length > 3 && USUAL.test(word);
	});
}

/** Finds text of at least `least` letters. With `ascii`, any other letter ends it. */
export async function strings(blob: Blob, least: number, progress?: (done: number) => void, ascii = false): Promise<Strings> {
	const places = new Places();
	const texts: string[] = [];
	let rest = 0;
	/** Long texts that are only good in parts, and go over the edge of a window or up to the end of the file. */
	const again: [start: number, end: number, wide: boolean][] = [];
	const add = (at: number, length: number, kind: number, text: string) => {
		if (!text.trim()) return;
		places.add(at, length, kind);
		texts.push(text);
	};
	const found = ({ encoding, more, start, text, cut }: Run, end: number, bytes?: Uint8Array): boolean => {
		// Some of them go again below.
		if (texts.length >= STRINGS_MOST * 1.5) {
			rest++;
			return false;
		}
		const wide = encoding !== 'utf-8';
		const plain = wide ? (encoding === 'utf-16le' ? 2 : 3) : 0;
		if (wide ? !/[^\x00-\x7f]/.test(text) : !more) add(start, end - start, plain, text);
		else if (likely(text)) add(start, end - start, wide ? plain : 1, text);
		// Something beside it only looked like a letter. What's ASCII can still be good.
		else if (cut && !bytes) again.push([start, end, wide]);
		else {
			const decoder = new TextDecoder(encoding);
			let at = 0;
			for (const part of (cut ? decoder.decode(bytes) : text).split(/([^\x00-\x7f]+)/)) {
				const size = wide ? part.length * 2 : new TextEncoder().encode(part).length;
				// A piece of a long string would keep all of it in memory.
				if (part.length >= least && part.charCodeAt(0) < 128) add(start + at, size, plain, cut ? decoder.decode(bytes!.subarray(at, at + Math.min(size, STRING_LENGTH * 4))) : part);
				at += size;
			}
		}
		return true;
	};
	const utf8 = new Run('utf-8', least, found);
	// UTF-16 can start at an even and at an odd place, and have its lower byte first or last.
	const wide = [0, 1].map((odd) => ({ odd, little: new Run('utf-16le', least, found), big: new Run('utf-16be', least, found) }));
	/** How far the last letter of a window reaches into the next one. */
	let over = 0;
	const table = ascii ? pairKinds(128) : (pairs ??= pairKinds());

	for await (const { at: zero, bytes, to } of windows(blob, { after: 4, progress })) {
		over = readUtf8(utf8, zero, bytes, over, to, ascii) - to;
		for (const { odd, little, big } of wide) readUtf16(little, big, table, zero, bytes, odd, to);
	}
	for (const run of [utf8, ...wide.flatMap(({ little, big }) => [little, big])]) run.finish();
	for (const [start, end, isWide] of again) {
		const parts = await strings(blob.slice(start, end), least, undefined, true);
		// What else the same bytes can be is known already.
		for (const [i, text] of parts.text.entries()) if (parts.kind[i]! > 1 === isWide) add(start + parts.at[i]!, parts.length[i]!, parts.kind[i]!, text);
		rest += parts.total - parts.text.length;
	}
	return ordered(places, texts, rest);
}

/** Everything that one of them says, also what its `text` leaves out, for a file in UTF-8. */
export async function wholeText(blob: Blob, { at, length, kind, text }: Strings, i: number): Promise<BlobPart> {
	if (text[i]!.length < STRING_LENGTH) return text[i]!;
	const part = blob.slice(at[i], at[i]! + length[i]!);
	return kind[i]! < 2 ? part : new TextDecoder(kind[i] === 2 ? 'utf-16le' : 'utf-16be').decode(await part.arrayBuffer());
}

/** Reads a window, and says where its last letter ends. */
function readUtf8(run: Run, zero: number, bytes: Uint8Array, at: number, to: number, ascii: boolean): number {
	let { count, last } = run;
	let from = at;
	while (at < to) {
		const sort = starts[bytes[at]!]!;
		if (sort === 1) {
			const start = at;
			do at++;
			while (at < to && starts[bytes[at]!] === 1);
			if (!count) from = start;
			else if (run.more && changes(last, kindOf(bytes[start]!))) {
				run.end(count, zero, bytes, from, start);
				count = 0;
				run.more = false;
				from = start;
			}
			count += at - start;
			last = kindOf(bytes[at - 1]!);
			continue;
		}
		let kind = NONE;
		let length = 1;
		if (sort === 2 && !ascii) {
			const byte = bytes[at]!;
			length = byte < 0xe0 ? 2 : byte < 0xf0 ? 3 : 4;
			let code = byte & (0xff >> (length + 1));
			for (let i = 1; i < length && code >= 0; i++) {
				const next = bytes[at + i];
				code = next === undefined || (next & 0xc0) !== 0x80 ? -1 : (code << 6) | (next & 63);
			}
			// Not in more bytes than it needs, nor half of a pair.
			if (code >= (length === 2 ? 0x80 : length === 3 ? 0x800 : 0x10000) && code < 0x110000 && (code < 0xd800 || code > 0xdfff)) kind = kindOf(code);
		}
		if (count && (kind === NONE || changes(last, kind))) {
			run.end(count, zero, bytes, from, at);
			count = 0;
			run.more = false;
		}
		if (kind === NONE) {
			at++;
			continue;
		}
		if (!count++) from = at;
		last = kind;
		run.more = true;
		at += length;
	}
	run.keep(count, last, zero, bytes, from, at);
	return at;
}

/** Reads a window from both ends of its letters at once. */
function readUtf16(little: Run, big: Run, table: Uint16Array, zero: number, bytes: Uint8Array, odd: number, to: number): void {
	const from = bytes.byteOffset + odd;
	const size = Math.max(0, Math.min(to - odd + 1, bytes.length - odd)) >> 1;
	const pairs = from & 1 ? new Uint16Array(bytes.slice(odd, odd + size * 2).buffer) : new Uint16Array(bytes.buffer, from, size);
	let [a, aLast, aFrom] = [little.count, little.last, 0];
	let [b, bLast, bFrom] = [big.count, big.last, 0];
	for (let i = 0; i < size; i++) {
		const both = table[pairs[i]!]!;
		if (both === NEITHER) {
			if (a | b) {
				if (a) little.end(a, zero, bytes, odd + aFrom * 2, odd + i * 2);
				if (b) big.end(b, zero, bytes, odd + bFrom * 2, odd + i * 2);
				a = b = 0;
			}
			continue;
		}
		const first = both & 255;
		const second = both >> 8;
		if (a && (first === NONE || changes(aLast, first))) {
			little.end(a, zero, bytes, odd + aFrom * 2, odd + i * 2);
			a = 0;
		}
		if (first !== NONE) {
			if (!a++) aFrom = i;
			aLast = first;
		}
		if (b && (second === NONE || changes(bLast, second))) {
			big.end(b, zero, bytes, odd + bFrom * 2, odd + i * 2);
			b = 0;
		}
		if (second !== NONE) {
			if (!b++) bFrom = i;
			bLast = second;
		}
	}
	little.keep(a, aLast, zero, bytes, odd + aFrom * 2, odd + size * 2);
	big.keep(b, bLast, zero, bytes, odd + bFrom * 2, odd + size * 2);
}

/** In the order of their places. Where UTF-16 was read from both ends, or from the middle of its letters, only the reading that fits stays. */
function ordered(places: Places, texts: string[], rest: number): Strings {
	const { at, length, kind } = places.listed();
	const order = [...texts.keys()].sort((a, b) => at[a]! - at[b]!);
	// Read wrongly, text has a letter fewer, or one that's hardly ever beside the others.
	const fit = (i: number) => length[i]! / 2 - (texts[i]!.match(/[\x80-\u024f]/g)?.length ?? 0);
	const overlap = (i: number, other: number | undefined) => other !== undefined && at[i]! < at[other]! + length[other]!;
	const wide = order.filter((i) => kind[i]! > 1);
	/** The winners where several overlap. Between zeros both ends fit, and then `big` decides. */
	const best = (big: boolean) => {
		const out: number[] = [];
		for (const i of wide) {
			const last = out.at(-1);
			if (!overlap(i, last)) out.push(i);
			else if (fit(i) > fit(last!) || (fit(i) === fit(last!) && (kind[i] === 3) === big && kind[last!] !== kind[i])) out[out.length - 1] = i;
		}
		return out;
	};
	// The end that most of the clear ones in the file start from, and if there are none, the one that nearly all programs use.
	const count = (big: boolean) => best(big).reduce((sum, i) => sum + (kind[i] === 3 ? 1 : -1), 0);
	const winners = new Set(best(count(false) + count(true) > 0));
	const kept = order.filter((i) => kind[i]! < 2 || winners.has(i));
	const listed = kept.slice(0, STRINGS_MOST);
	return {
		at: Float64Array.from(listed, (i) => at[i]!), length: Float64Array.from(listed, (i) => length[i]!), kind: Uint8Array.from(listed, (i) => kind[i]!),
		text: Array.from(listed, (i) => texts[i]!.slice(0, STRING_LENGTH)), total: kept.length + rest
	};
}
