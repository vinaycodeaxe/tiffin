/**
 * Recovers what is left of a damaged PDF. The file's own index is only checked, never relied on: objects are
 * found by scanning the bytes, the page list is rebuilt when it has gaps, and every page is then checked for
 * missing, unreadable or altered parts, so that the report never calls a page complete that isn't.
 */
import {
	PDFArray, PDFCatalog, PDFContext, PDFDict, PDFDocument, PDFHexString, PDFInvalidObject, PDFName, PDFNull, PDFNumber, PDFPageLeaf, PDFRawStream,
	PDFRef, PDFStream, PDFString, PDFWriter, type PDFObject
} from '@cantoo/pdf-lib';
import { zlibSync } from 'fflate';
import { phrase, sniffMime, ToolError, uiLabel, type UiMessage } from '@tiffin/core';
import { checkJpeg } from './jpeg-check';
import { closeContent, decodeStream, filtersOf, inflate, isWhite, joinBytes, parseObject, readContent, skipNested, skipSpace, unfilter, type Decoded } from './pdf-content';
import { matchReferences, mayBeSigned, reachable } from './pdf';
import { SIGNED_COPY } from './pdf-review';
import { flattenSignatures } from './pdf-signatures';
import { throwIfAborted, tick } from './util';

const n = PDFName.of;

export interface PageCheck {
	/**
	 * 'doubtful': nothing is known to be missing, but something on it may be, or may be wrong: its data doesn't fit
	 * its checksum, or it can be an older version. 'blank': the page is there, but nothing on it could be read.
	 */
	state: 'whole' | 'doubtful' | 'partial' | 'blank';
	notes: UiMessage[];
}

export interface RepairReport {
	/** 'content': the file opens, but parts of its pages or of the document are gone or may be wrong, and can't be brought back. */
	outcome: 'healthy' | 'content' | 'repaired';
	/** How many pages the file says it has, by its page list or its count of them. Null when the count can't be read. */
	listed: number | null;
	/** How many of those weren't found. */
	missing: number;
	/** One entry per page of the copy, in order. */
	pages: PageCheck[];
	/** What was wrong with the file as a whole and what was done about it. */
	notes: UiMessage[];
	/** What is gone or damaged apart from the pages, such as attachments. */
	losses: UiMessage[];
	/** Pictures of a kind that can't be checked here, only by looking at them. */
	unchecked: number;
	/** The copy has no password, whatever the original had. */
	decrypted: boolean;
}

/** Needs its password, or another one than the one given. */
export class LockedPdfError extends ToolError {}

export interface RepairOptions {
	password?: string;
	signal?: AbortSignal;
	onProgress?: (fraction: number, message: UiMessage) => void;
}

// ── Finding objects ────────────────────────────────────────────────────────

const latin = (text: string) => Uint8Array.from(text, (c) => c.charCodeAt(0));
const STREAM = latin('stream');
const ENDSTREAM = latin('endstream');
const ENDOBJ = latin('endobj');
const TRAILER = latin('trailer');
const XREF = latin('xref');
const STARTXREF = latin('startxref');
const HEADER = latin('%PDF-');
const EOF = latin('%%EOF');
const CATALOG = latin('/Catalog');
/** Only a page has these, so inside one of its entries they show that the entry lost its end. */
const OF_PAGE = ['/Contents', '/Annots', '/MediaBox'].map(latin);
const ZEROS = new Uint8Array(4);
/** Operators that put something on the page. */
const PAINTS = new Set(['f', 'F', 'f*', 'B', 'B*', 'b', 'b*', 'S', 's', 'sh', 'Do', 'BI', 'Tj', 'TJ', "'", '"']);
const isDigit = (byte: number | undefined) => byte !== undefined && byte >= 0x30 && byte <= 0x39;
/** Compressed data always starts in the same way. */
const startsPacked = (bytes: Uint8Array, at = 0) => (bytes[at]! & 0x8f) === 8 && !(bytes[at + 1]! & 0x20) && (bytes[at]! * 256 + bytes[at + 1]!) % 31 === 0;

function matches(bytes: Uint8Array, at: number, word: Uint8Array): boolean {
	for (let i = 0; i < word.length; i++) if (bytes[at + i] !== word[i]) return false;
	return true;
}

function find(bytes: Uint8Array, word: Uint8Array, from: number, to = bytes.length): number {
	// A search for a byte that is rare must not go on to the end of the file every time.
	const part = bytes.subarray(0, to);
	for (let i = part.indexOf(word[0]!, from); i >= 0; i = part.indexOf(word[0]!, i + 1)) if (matches(part, i, word)) return i;
	return -1;
}

interface Head {
	num: number;
	gen: number;
	start: number;
	/** Just past "obj". */
	body: number;
	/** Damage touches the number, so it may have been a longer one: 3 can be the end of 23. */
	torn: boolean;
}

/** Every "12 0 obj" in the file, including any inside stream data. */
function objectHeads(bytes: Uint8Array): Head[] {
	const heads: Head[] = [];
	for (let i = bytes.indexOf(0x6f); i >= 0; i = bytes.indexOf(0x6f, i + 1)) {
		if (bytes[i + 1] !== 0x62 || bytes[i + 2] !== 0x6a) continue;
		let at = i - 1;
		const number = () => {
			while (isWhite(bytes[at])) at--;
			const end = at;
			while (isDigit(bytes[at]) && end - at < 10) at--;
			return end === at ? -1 : Number(String.fromCharCode(...bytes.subarray(at + 1, end + 1)));
		};
		const gen = number();
		if (gen < 0 || gen > 65535 || !isWhite(bytes[at])) continue;
		const num = number();
		const before = bytes[at] ?? 10;
		if (num > 0) heads.push({ num, gen, start: at + 1, body: i + 3, torn: !before || before > 126 });
	}
	return heads;
}

interface Found {
	object: PDFObject;
	/** Order in the file; objects inside a compressed container share its place. */
	place: number;
}

interface Scan {
	context: PDFContext;
	/** The latest definition of each object, as an incremental save appends the new version. */
	objects: Map<PDFRef, Found>;
	/** Where each object number first appears, which is closest to the original page order. */
	first: Map<PDFRef, number>;
	/** Objects by offset, to check the index against. */
	starts: Map<number, PDFRef>;
	/** Compressed indexes by offset: an updated file keeps the older ones too. */
	indexes: Map<number, PDFStream>;
	trailers: PDFDict[];
	/** Streams that stop before their end, or that lost the word that marks it. */
	cut: Set<PDFObject>;
	/** Objects that couldn't be read, or only in part, and where they are. */
	damaged: Map<PDFRef, number>;
	/** Streams with a wrong length or start, which other readers may not get past. */
	misfits: Set<PDFRef>;
	/** Those that are longer or shorter than they say. Only a checksum can still show that their data is right. */
	resized: Set<PDFObject>;
	/** Streams that don't say how long they are, or that lack the one line end behind their data, as if a byte was added or lost. */
	loose: Set<PDFObject>;
	/** Streams whose length is in an object that comes to light later, inside a compressed container. */
	unmeasured: { ref: PDFRef; length: PDFRef; start: number }[];
	/** The original bytes of each readable object, for files that must be decrypted. */
	spans: Map<PDFRef, [number, number]>;
	/** More was added after the file was first saved, so it also holds older versions. */
	updated: boolean;
}

/** Where "endstream" is when it follows data that ends here, or -1. */
function markAfter(bytes: Uint8Array, end: number): number {
	let at = end;
	while (isWhite(bytes[at]) && at < end + 4) at++;
	return matches(bytes, at, ENDSTREAM) ? at : -1;
}

/** Whether one line end, and nothing else, is between two places. */
const isLineEnd = (bytes: Uint8Array, from: number, to: number) => (bytes[from] === 10 || bytes[from] === 13) && to - from === (bytes[from] === 13 && bytes[from + 1] === 10 ? 2 : 1);

const parse = (bytes: Uint8Array, from: number, to: number, context: PDFContext) => parseObject(bytes.subarray(from, to), context);

/** The entries of a dictionary that can still be read, up to `to`, skipping whatever makes no sense. */
function readEntries(bytes: Uint8Array, from: number, to: number, context: PDFContext): PDFDict {
	const entries = new Map<PDFName, PDFObject>();
	let i = from + 2;
	// Trying again costs time, and no damage leaves this many pieces that make no sense.
	let failures = 0;
	const wordEnd = (at: number) => {
		while (at < to && !isWhite(bytes[at]) && !'()<>[]{}/%'.includes(String.fromCharCode(bytes[at]!))) at++;
		return at;
	};
	while ((i = skipSpace(bytes, i)) < to && failures < 40) {
		if (bytes[i] !== 0x2f) {
			// Entries without a name in front are what is left of the next object. Only the main one mustn't get lost.
			const nested = bytes[i] === 0x3c && bytes[i + 1] === 0x3c;
			const close = nested ? skipNested(bytes, i, to) : 0;
			if (close < 0) failures++;
			i = close > 0 && find(bytes, CATALOG, i, close) < 0 ? close : i + (nested ? 2 : 1);
			continue;
		}
		const end = wordEnd(i + 1);
		const value = skipSpace(bytes, end);
		const opens = bytes[value] === 0x5b || bytes[value] === 0x28 || bytes[value] === 0x3c;
		const close = opens ? skipNested(bytes, value, to) : -1;
		const nested = bytes[value] === 0x3c && bytes[value + 1] === 0x3c;
		try {
			if (opens && close < 0) throw new RangeError();
			if (nested && OF_PAGE.some((word) => find(bytes, word, value, close) >= 0)) throw new RangeError();
			const key = parse(bytes, i, end, context);
			const item = parse(bytes, value, close > 0 ? close : to, context);
			if (key instanceof PDFName && item !== PDFNull) entries.set(key, item);
			i = item instanceof PDFRef ? bytes.indexOf(0x52, value) + 1 : close > 0 ? close : Math.max(value + 1, wordEnd(value + 1));
		} catch {
			// Without its end, a list holds everything that comes after it.
			i = nested ? value + 2 : end;
			failures++;
		}
	}
	const type = entries.get(PDFName.Type);
	return type === PDFName.Page ? PDFPageLeaf.fromMapWithContext(entries, context) : PDFDict.fromMapWithContext(entries, context);
}

/** Strings that hold text. In others, such as the colours of a picture, zeros are data. */
const TEXT = /\/(?:Contents|DA|DV|T|TU|Title|URI|V)\s*$/;

/** Whether part of an entry was overwritten with zeros, which count as spaces, or with other bytes that no program writes there. */
function hasGap(bytes: Uint8Array, from: number, to: number): boolean {
	for (let i = from; i < to; i++) {
		if (bytes[i] === 0x28) {
			const close = skipNested(bytes, i, to);
			const end = close < 0 ? to : close;
			if (TEXT.test(String.fromCharCode(...bytes.subarray(Math.max(from, i - 16), i))) && find(bytes, ZEROS, i, end) >= 0) return true;
			i = end - 1;
		} else if (bytes[i]! < 32 && (!isWhite(bytes[i]) || (!bytes[i] && !bytes[i + 1]))) return true;
	}
	return false;
}

/** What a save ends with: where its index is, and whether another object follows, if only the start of its number. */
function saveEnd(bytes: Uint8Array, at: number): { offset: number; more: boolean; after: number } {
	const from = skipSpace(bytes, at + STARTXREF.length);
	let end = from;
	while (isDigit(bytes[end])) end++;
	const after = skipSpace(bytes, end);
	return { offset: end > from ? Number(String.fromCharCode(...bytes.subarray(from, Math.min(end, from + 16)))) : -1, more: isDigit(bytes[after]) && bytes[after] !== 0x30, after };
}

function scanObjects(bytes: Uint8Array): Scan {
	const context = PDFContext.create();
	const heads = objectHeads(bytes);
	const scan: Scan = { context, objects: new Map(), first: new Map(), starts: new Map(), indexes: new Map(), trailers: [], cut: new Set(), damaged: new Map(), misfits: new Set(), resized: new Set(), loose: new Set(), unmeasured: [], spans: new Map(), updated: false };

	// "/Length 12 0 R" points at an object that usually comes after the stream.
	let integers: Map<number, number> | undefined;
	const integer = (num: number) => {
		integers ??= new Map(
			heads.flatMap((head, i) => {
				const part = bytes.subarray(0, heads[i + 1]?.start);
				const at = skipSpace(part, head.body);
				let end = at;
				while (isDigit(part[end])) end++;
				return end > at && end - at < 12 && part[skipSpace(part, end)] === 0x65 ? [[head.num, Number(String.fromCharCode(...part.subarray(at, end)))] as const] : [];
			})
		);
		return integers.get(num);
	};

	/** What can still be read over again because of damage. Without an end to it, a small file could take hours. */
	let allowance = 200_000_000;

	let next = 0;
	let cursor = 0;
	/** What is between two objects: trailers, and the end of a save. */
	function between(end: number) {
		for (let at = find(bytes, STARTXREF, cursor, end); at >= 0 && allowance > 0; at = find(bytes, STARTXREF, at + 9, end)) {
			const { offset, more, after } = saveEnd(bytes, at);
			allowance -= after - at;
			// The first part of a file made for the web ends with a 0. It isn't a save of its own.
			if (offset > 0 && (more || end < bytes.length)) scan.updated = true;
		}
		for (let at = find(bytes, TRAILER, cursor, end); at >= 0 && allowance > 0; at = find(bytes, TRAILER, at + 7, end)) {
			const open = skipSpace(bytes, at + 7);
			const close = bytes[open] === 0x3c ? skipNested(bytes, open) : open;
			allowance -= (close < 0 ? bytes.length : close) - at;
			if (close <= open) continue;
			try {
				const dict = parse(bytes, open, close, context);
				if (dict instanceof PDFDict) scan.trailers.push(dict);
			} catch {
				// Unreadable: another trailer or the objects themselves have to do.
			}
		}
	}

	/** How many streams are as long as they say, and those of them without a line end behind their data. */
	let fitting = 0;
	const bare: PDFObject[] = [];

	/** The first "endstream" after a place. Places only go up, so nothing is searched twice. */
	let ending = 0;
	const endAfter = (start: number) => {
		if (ending >= 0 && ending < start) ending = find(bytes, ENDSTREAM, start);
		return ending;
	};

	/**
	 * Where a value ends. Text in it can quote "3 0 obj", so when it doesn't end before the next object it may end
	 * after that, as long as the object goes on properly there.
	 */
	function closing(from: number, limit: number): number {
		const near = skipNested(bytes.subarray(0, limit), from);
		if (near > 0 || allowance <= 0) return near;
		const reach = Math.min(bytes.length, limit + 1_000_000);
		allowance -= reach - from;
		const far = skipNested(bytes.subarray(0, reach), from);
		const after = far < 0 ? far : skipSpace(bytes, far);
		return after > 0 && (matches(bytes, after, ENDOBJ) || matches(bytes, after, STREAM)) ? far : -1;
	}

	/** The first object that starts after a place in the current one. */
	function headAfter(place: number): number {
		let head = next;
		while (head < heads.length && heads[head]!.start <= place) head++;
		return heads[head]?.start ?? -1;
	}

	interface DataEnd {
		end: number;
		after: number;
		cut?: boolean;
		wrong?: boolean;
		bare?: boolean;
	}

	const endedAt = (start: number, mark: number): DataEnd => {
		const line = bytes[mark - 1] === 10 && bytes[mark - 2] === 13 ? 2 : bytes[mark - 1] === 10 || bytes[mark - 1] === 13 ? 1 : 0;
		return { end: Math.max(start, mark - line), after: mark + 9, wrong: true };
	};

	/** Where the data ends, and where to go on reading. */
	function dataEnd(start: number, size: number | undefined, attached: boolean): DataEnd {
		if (size !== undefined && size >= 0) {
			const mark = markAfter(bytes, start + size);
			if (mark >= 0) return { end: start + size, after: mark + 9, bare: !isLineEnd(bytes, start + size, mark) };
		}
		if (attached) return attachmentEnd(start, size);
		const end = endAfter(start);
		const following = headAfter(start);
		if (end >= 0 && (following < 0 || end < following)) return endedAt(start, end);
		// Another object begins first, so this one's ending was destroyed. Its data may still be all there.
		const stop = following < 0 ? bytes.length : following;
		return { end: size !== undefined && size >= 0 && start + size < stop ? start + size : stop, after: stop, cut: true };
	}

	/** An attached PDF has objects and streams of its own, which must not be taken for the document's. */
	function attachmentEnd(start: number, size: number | undefined): DataEnd {
		const pdf = find(bytes, HEADER, start, Math.min(bytes.length, start + 1024)) >= 0;
		const aim = start + (size ?? 0);
		const reach = Math.min(bytes.length, size === undefined ? bytes.length : aim + 1_000_000);
		let best = -1;
		if (allowance > 0)
			for (let at = find(bytes, ENDSTREAM, start, reach); at >= 0; at = find(bytes, ENDSTREAM, at + 9, reach)) {
				if (best >= 0 && at - aim > Math.abs(best - aim)) break;
				let before = at;
				while (isWhite(bytes[before - 1])) before--;
				// The end that is the file's own comes right after the last line of an attached PDF.
				if (pdf ? !matches(bytes, before - 5, EOF) : !matches(bytes, skipSpace(bytes, at + 9), ENDOBJ)) continue;
				if (best < 0 || Math.abs(at - aim) < Math.abs(best - aim)) best = at;
				if (size === undefined) break;
			}
		allowance -= reach - start;
		if (best >= 0) return endedAt(start, best);
		// Its end is gone. After what is left of its own index, the document goes on.
		const stop = Math.min(bytes.length, size === undefined ? bytes.length : aim);
		let last = -1;
		for (const mark of [XREF, TRAILER, EOF])
			for (let at = find(bytes, mark, start, stop); at >= 0; at = find(bytes, mark, at + mark.length, stop)) {
				last = Math.max(last, at);
				if (size === undefined) break;
			}
		const following = last < 0 ? -1 : headAfter(last);
		const end = following >= 0 && following < stop ? following : stop;
		return { end, after: end, cut: true };
	}

	for (; next < heads.length; next++) {
		const head = heads[next]!;
		// Part of the previous stream's data, for example of an attached PDF.
		if (head.start < cursor) continue;
		between(head.start);
		const from = skipSpace(bytes, head.body);
		cursor = from;
		const limit = heads[next + 1]?.start ?? bytes.length;
		const ref = PDFRef.of(head.num, head.gen);
		// What is left of a longer number must not replace the object that really has this one.
		const stray = head.torn && scan.objects.has(ref);
		let damaged = false;
		scan.starts.set(head.start, ref);
		if (!scan.first.has(ref)) scan.first.set(ref, head.start);
		try {
			let object: PDFObject;
			if (bytes[from] === 0x3c && bytes[from + 1] === 0x3c) {
				let close = closing(from, limit);
				let dict: PDFObject | undefined;
				if (close > 0) {
					try {
						dict = parse(bytes, from, close, context);
					} catch {
						// Read entry by entry below.
					}
				}
				if (!(dict instanceof PDFDict)) {
					const stops = [find(bytes, STREAM, from, limit), find(bytes, ENDOBJ, from, limit), limit].filter((at) => at >= 0);
					close = Math.min(...stops);
					dict = readEntries(bytes, from, close, context);
					damaged = true;
					if (!(dict as PDFDict).keys().length) throw new Error('Nothing readable');
				}
				object = dict as PDFDict;
				let at = skipSpace(bytes, close);
				// Anything but its data or its end was put there by damage. Some programs leave the end out.
				const goesOn = at >= limit || [STREAM, ENDOBJ, XREF, TRAILER].some((word) => matches(bytes, at, word));
				damaged ||= !goesOn || hasGap(bytes, head.body, at);
				cursor = at;
				if (matches(bytes, at, STREAM)) {
					at += 6;
					while (bytes[at] === 0x20) at++;
					if (bytes[at] === 13) at++;
					if (bytes[at] === 10) at++;
					// A program for text can make two line ends of one, and other readers stop at the second.
					const start = at;
					while (bytes[at] === 10 || bytes[at] === 13) at++;
					if (filtersOf(object as PDFDict)[0] !== 'FlateDecode' || !startsPacked(bytes, at)) at = start;
					const length = (object as PDFDict).get(PDFName.Length);
					const size = length instanceof PDFRef ? integer(length.objectNumber) : length instanceof PDFNumber ? length.asNumber() : undefined;
					const attached = !(object as PDFDict).has(n('Filter')) && ((object as PDFDict).get(PDFName.Type) === n('EmbeddedFile') || find(bytes, HEADER, at, Math.min(bytes.length, at + 1024)) >= 0);
					const { end, after, cut, wrong, bare: unended } = dataEnd(at, size, attached);
					const stream = PDFRawStream.of(object as PDFDict, bytes.subarray(at, end));
					if (cut) scan.cut.add(stream);
					if ((wrong && length) || at > start) scan.misfits.add(ref);
					if (wrong) (size === undefined ? scan.loose : scan.resized).add(stream);
					else if (!cut) fitting++;
					if (unended) bare.push(stream);
					if (size === undefined && length instanceof PDFRef && at === start) scan.unmeasured.push({ ref, length, start: at });
					if ((object as PDFDict).get(PDFName.Type) === n('XRef')) scan.indexes.set(head.start, stream);
					object = stream;
					cursor = after;
				}
			} else {
				const close = bytes[from] === 0x5b || bytes[from] === 0x28 ? closing(from, limit) : -1;
				const stop = Math.max(limit, close);
				// "12 0 obj endobj" is an empty object, which counts as null.
				object = matches(bytes, from, ENDOBJ) ? PDFNull : parse(bytes, from, stop, context);
				const end = find(bytes, ENDOBJ, Math.max(from, close), Math.min(bytes.length, stop + 32));
				cursor = end < 0 ? stop : end;
				damaged = hasGap(bytes, head.body, cursor);
			}
			if (!stray) {
				scan.objects.set(ref, { object, place: head.start });
				scan.spans.set(ref, [head.start, cursor]);
			}
		} catch {
			damaged = true;
		}
		if (damaged && !stray) scan.damaged.set(ref, head.start);
	}
	between(bytes.length);
	// Some programs never write that line end.
	if (bare.length * 2 <= fitting) for (const stream of bare) scan.loose.add(stream);
	keepNewest(scan);
	return scan;
}

/**
 * The number of a deleted object can be used again, with a higher generation. Only the newest one counts, and damage
 * to an older one doesn't.
 */
function keepNewest(scan: Scan) {
	const newest = new Map<number, PDFRef>();
	for (const [ref, { place }] of [...scan.objects]) {
		const other = newest.get(ref.objectNumber);
		const old = other && scan.objects.get(other)!.place > place ? ref : other;
		if (old) {
			scan.objects.delete(old);
			scan.spans.delete(old);
		}
		if (old !== ref) newest.set(ref.objectNumber, ref);
	}
	for (const [ref, place] of [...scan.damaged]) if (place < (scan.objects.get(ref)?.place ?? 0)) scan.damaged.delete(ref);
}

/** Objects packed into compressed containers (PDF 1.5 and later). */
function unpackContainers(scan: Scan) {
	for (const [container, { object, place }] of [...scan.objects]) {
		if (!(object instanceof PDFStream) || object.dict.lookup(n('Type')) !== n('ObjStm')) continue;
		const decoded = decodeStream(object, true);
		const count = object.dict.lookup(n('N'));
		const first = object.dict.lookup(n('First'));
		if (!decoded || !(count instanceof PDFNumber) || !(first instanceof PDFNumber)) {
			scan.damaged.set(container, place);
			continue;
		}
		const { bytes, sound, whole } = decoded;
		// Altered data can still unpack, into something else. If it was only cut off, what is left of it is right.
		const altered = scan.damaged.has(container) || (sound === undefined ? hasGap(bytes, 0, bytes.length) : !sound) || (!whole && !scan.cut.has(object));
		const start = first.asNumber();
		const header: number[] = [];
		for (let i = skipSpace(bytes, 0); i < start && header.length < count.asNumber() * 2 && isDigit(bytes[i]); i = skipSpace(bytes, i)) {
			let value = 0;
			while (isDigit(bytes[i])) value = value * 10 + bytes[i++]! - 0x30;
			header.push(value);
		}
		for (let i = 0; i + 1 < header.length; i += 2) {
			const ref = PDFRef.of(header[i]!, 0);
			// A later version of the object, or one saved on its own, wins.
			if ((scan.objects.get(ref)?.place ?? -1) > place) continue;
			const from = start + header[i + 1]!;
			try {
				if (from >= bytes.length) throw new Error('Missing');
				const inner = parse(bytes, from, bytes.length, scan.context);
				scan.objects.set(ref, { object: inner, place });
				if (!scan.first.has(ref)) scan.first.set(ref, place + i / header.length);
				if (altered) scan.damaged.set(ref, place);
			} catch {
				scan.damaged.set(ref, place);
			}
		}
		if (!whole && header.length < count.asNumber() * 2) scan.damaged.set(container, place);
	}
	keepNewest(scan);
	for (const [ref, { object }] of scan.objects) scan.context.assign(ref, object);
}

/** Checks the lengths that were inside compressed containers, now that those are open. */
function measure(bytes: Uint8Array, scan: Scan) {
	for (const { ref, length, start } of scan.unmeasured) {
		const value = scan.context.lookup(length);
		const stream = scan.objects.get(ref)?.object;
		if (!(value instanceof PDFNumber) || !(stream instanceof PDFRawStream)) continue;
		const end = start + value.asNumber();
		const mark = markAfter(bytes, end);
		if (mark < 0) {
			scan.resized.add(stream);
			continue;
		}
		// The data can have the word "endstream" in it, and then goes on after what was found.
		if (stream.contents.buffer === bytes.buffer) stream.contents = bytes.subarray(start, end);
		scan.cut.delete(stream);
		scan.misfits.delete(ref);
		if (isLineEnd(bytes, end, mark)) scan.loose.delete(stream);
	}
}

/** The entry that says how a file is locked, for files that lost what pointed to it. */
function findLock({ objects, context }: Scan): PDFDict | undefined {
	for (const [ref, { object }] of objects) if (object instanceof PDFDict && object.get(n('Filter')) === n('Standard') && ['O', 'U', 'R'].every((key) => object.has(n(key)))) return context.obj({ Encrypt: ref });
	return undefined;
}

/** Words that the data for a page or a font has. */
const WORDS = /(?:^|\s)(?:BT|ET|T[dDfjJm]|re|cm|rg|RG|gs|Do|begincmap)\s/;

/** If no compressed data starts as it should, the file is locked and what says how is gone. */
function isScrambled({ objects }: Scan): boolean {
	let odd = 0;
	const others: Uint8Array[] = [];
	for (const { object } of objects.values()) {
		if (!(object instanceof PDFRawStream) || object.contents.length < 16 || object.dict.get(PDFName.Type) === n('XRef') || filtersOf(object.dict)[0] !== 'FlateDecode') continue;
		if (startsPacked(object.contents)) others.push(object.contents);
		else odd++;
	}
	if (odd + others.length < 3 || others.length > 1 + odd / 50) return false;
	// One in 2,000 locked pieces starts right by chance, and a few of those even seem to unpack. But then the checksum is
	// wrong, and what comes out is noise, and hardly ever much.
	return !others.some((contents) => {
		const { bytes, sound } = inflate(contents, true);
		return sound || bytes.length > 4096 || WORDS.test(new TextDecoder('latin1').decode(bytes));
	});
}

/** Other readers give up at compressed data with a broken start, even if all the rest is fine. */
function mendStarts({ context, objects, misfits, cut }: Scan) {
	for (const [ref, { object }] of objects) {
		if (!(object instanceof PDFRawStream) || !object.contents.length || filtersOf(object.dict)[0] !== 'FlateDecode' || startsPacked(object.contents)) continue;
		const { bytes, sound } = inflate(object.contents, true);
		if (sound) {
			object.contents = context.flateStream(bytes).contents;
			misfits.add(ref);
		}
		// Anything can unpack by chance, but not to something with that checksum.
		else cut.add(object);
	}
}

// ── The file's index ───────────────────────────────────────────────────────

/** Where the index should start, from the end of the file. -1 when that doesn't cover all of its objects. */
function indexOffset(bytes: Uint8Array, scan: Scan): number {
	let at = -1;
	for (let i = find(bytes, STARTXREF, Math.max(0, bytes.length - 2048)); i >= 0; i = find(bytes, STARTXREF, i + 9)) at = i;
	if (at < 0) return -1;
	const { offset, more } = saveEnd(bytes, at);
	// Changes are added at the end with an index of their own. Without it, readers show the version before them.
	return more || [...scan.starts.keys()].some((start) => start > at) ? -1 : offset;
}

/**
 * Whether a reader that trusts the index finds every object where it says. With 'gaps', some of them are gone, but it
 * is right about all others. If it's 'wrong', what was found may not be what it means. `offset` is how far into the
 * file the PDF starts, which some readers count from.
 */
function checkIndex(bytes: Uint8Array, offset: number, scan: Scan, root: PDFRef): 'right' | 'gaps' | 'wrong' {
	const listed = new Set<number>();
	const wrong = new Set<number>();
	const freed = new Set<number>();
	const seen = new Set<number>();
	let proven = true;
	let i = 0;

	const integer = () => {
		i = skipSpace(bytes, i);
		const from = i;
		while (isDigit(bytes[i])) i++;
		return i > from && i - from < 16 ? Number(String.fromCharCode(...bytes.subarray(from, i))) : -1;
	};
	const objectAt = (position: number, num: number) =>
		[position + offset, position].some((from) => {
			const at = skipSpace(bytes, from);
			const ref = scan.starts.get(at);
			// The copy has the last version in the file, which has to be this one.
			return ref?.objectNumber === num && (scan.objects.get(ref)?.place ?? at) === at;
		});
	const numberIn = (dict: PDFDict, key: string) => {
		const value = dict.lookup(n(key));
		return value instanceof PDFNumber ? value.asNumber() : undefined;
	};

	function section(position: number): boolean {
		if (position < 0 || seen.has(position)) return position >= 0;
		seen.add(position);
		i = [position + offset, position].map((p) => skipSpace(bytes, p)).find((p) => matches(bytes, p, XREF) || scan.indexes.has(p)) ?? -1;
		if (i < 0) return false;
		let dict: PDFDict | undefined;
		const rows: { num: number; place: number; kind: number }[] = [];
		if (matches(bytes, i, XREF)) {
			i += 4;
			for (;;) {
				i = skipSpace(bytes, i);
				if (!isDigit(bytes[i])) break;
				const from = integer();
				const count = integer();
				if (count < 0) return false;
				for (let k = 0; k < count; k++) {
					const place = integer();
					const gen = integer();
					i = skipSpace(bytes, i);
					const kind = bytes[i++];
					if (place < 0 || gen < 0 || (kind !== 0x6e && kind !== 0x66)) return false;
					rows.push({ num: from + k, place, kind: kind === 0x6e ? 1 : 0 });
				}
			}
			if (!matches(bytes, i, TRAILER)) return false;
			const open = skipSpace(bytes, i + 7);
			const close = skipNested(bytes, open);
			try {
				const parsed = close < 0 ? undefined : parse(bytes, open, close, scan.context);
				if (parsed instanceof PDFDict) dict = parsed;
			} catch {
				return false;
			}
		} else {
			const stream = scan.indexes.get(i)!;
			dict = stream.dict;
			const widths = dict.lookup(n('W'));
			const decoded = decodeStream(stream, true);
			if (!(widths instanceof PDFArray) || !decoded?.whole || !(decoded.sound ?? !scan.cut.has(stream))) return false;
			proven &&= !!decoded.sound || !filtersOf(dict).length;
			const [a = 0, b = 0, c = 0] = widths.asArray().map((w) => (w instanceof PDFNumber ? Math.max(0, w.asNumber()) : 0));
			// Rows without a place say nothing, and there could be any number of them.
			if (!b) return false;
			const index = dict.lookup(n('Index'));
			const ranges = index instanceof PDFArray ? index.asArray().map((v) => (v instanceof PDFNumber ? v.asNumber() : 0)) : [0, numberIn(dict, 'Size') ?? 0];
			let row = 0;
			const field = (width: number, fallback: number) => {
				if (!width) return fallback;
				let value = 0;
				for (let k = 0; k < width; k++) value = value * 256 + (decoded.bytes[row++] ?? 0);
				return value;
			};
			for (let k = 0; k + 1 < ranges.length; k += 2) {
				for (let num = ranges[k]!; num < ranges[k]! + ranges[k + 1]!; num++) {
					if (row + a + b + c > decoded.bytes.length) return false;
					const kind = field(a, 1);
					const place = field(b, 0);
					field(c, 0);
					rows.push({ num, place, kind });
				}
			}
		}
		if (!dict) return false;
		// Files for old and new readers hide compressed objects from the old: the second index comes first.
		const hybrid = numberIn(dict, 'XRefStm');
		if (hybrid !== undefined && !section(hybrid)) return false;
		for (const { num, place, kind } of rows) {
			// Sections go from new to old: what a newer one says about an object stands. An object in use can't be at 0.
			if (listed.has(num) || freed.has(num) || (kind === 1 && !place)) continue;
			if (!kind) freed.add(num);
			else {
				listed.add(num);
				// In a compressed container, which has the place of all that is in it.
				const container = kind === 2 ? scan.objects.get(PDFRef.of(place, 0)) : undefined;
				if (kind === 2 ? !container || scan.objects.get(PDFRef.of(num, 0))?.place !== container.place : !objectAt(place, num)) wrong.add(num);
			}
		}
		const previous = numberIn(dict, 'Prev');
		return previous === undefined || section(previous);
	}

	if (!section(indexOffset(bytes, scan))) return 'wrong';
	// Only what the document uses matters. An object the index leaves out is missing to a reader, unless it was
	// deleted on purpose, which no document does to its own pages.
	const deleted: PDFRef[] = [];
	let gaps = false;
	for (const ref of reachable(scan.context, [root])) {
		const object = scan.context.lookup(ref);
		if (!object) {
			gaps ||= wrong.has(ref.objectNumber);
			continue;
		}
		if (wrong.has(ref.objectNumber)) return 'wrong';
		if (listed.has(ref.objectNumber)) continue;
		if (!freed.has(ref.objectNumber) || (object instanceof PDFDict && (typeOf(object) || object.has(n('Pages'))))) return 'wrong';
		if (!proven) return 'wrong';
		deleted.push(ref);
	}
	for (const ref of deleted) {
		scan.context.delete(ref);
		scan.objects.delete(ref);
	}
	return gaps ? 'gaps' : 'right';
}

/**
 * Whether an index goes on from an earlier one. In a file made for the web, the first of its two parts does, and in
 * one for old and new readers the second.
 */
function hasUpdate(trailers: PDFDict[], { objects }: Scan): boolean {
	const web = [...objects.values()].some(({ object }) => object instanceof PDFDict && object.has(n('Linearized')));
	return trailers.filter((dict) => dict.has(n('Prev')) && !dict.has(n('XRefStm'))).length > (web ? 1 : 0);
}

// ── The page list ──────────────────────────────────────────────────────────

const typeOf = (dict: PDFDict) => {
	const type = dict.lookup(PDFName.Type);
	if (type === PDFName.Page || type === n('Pages')) return type;
	if (dict.lookup(n('Kids')) instanceof PDFArray) return n('Pages');
	return type !== n('Catalog') && (dict.has(PDFName.MediaBox) || dict.has(PDFName.Contents)) ? PDFName.Page : undefined;
};

interface PageList {
	pages: PDFRef[];
	listed: number | null;
	/** Pages of the list that weren't found. */
	missing: number;
	/** The list is damaged and has to be written again. */
	broken: boolean;
	/** Pages that nothing pointed to any more. */
	found: Set<PDFRef>;
	/** There are more of those than places in the list, so some may have been deleted. */
	crowded: boolean;
}

function listPages(scan: Scan, root: PDFObject | undefined): PageList {
	const { context } = scan;
	const visited = new Set<PDFRef>();
	let broken = false;
	const byParent = new Map<PDFRef, PDFRef[]>();
	const branches: PDFRef[] = [];
	const leaves: PDFRef[] = [];
	for (const [ref, { object }] of scan.objects) {
		const type = object instanceof PDFDict ? object.lookup(PDFName.Type) : undefined;
		if (type !== PDFName.Page && type !== n('Pages')) continue;
		(type === PDFName.Page ? leaves : branches).push(ref);
		const parent = (object as PDFDict).get(PDFName.Parent);
		if (!(parent instanceof PDFRef)) continue;
		const siblings = byParent.get(parent);
		if (siblings) siblings.push(ref);
		else byParent.set(parent, [ref]);
	}
	const place = (ref: PDFRef) => scan.first.get(ref) ?? 0;
	const found = new Set<PDFRef>();
	/** Entries of the list that lead nowhere. */
	let gone = 0;
	/** A page is in the list more than once. */
	let twice = false;

	function walk(item: PDFObject | undefined, depth: number): PDFRef[] {
		// Pages have to be objects of their own, but some files write them inside the list.
		const ref = item instanceof PDFDict ? context.register(item) : item;
		if (item instanceof PDFDict) broken = true;
		const known = ref instanceof PDFRef ? context.lookup(ref) : undefined;
		const repeated = ref instanceof PDFRef && visited.has(ref);
		if (repeated && known instanceof PDFDict && typeOf(known) === PDFName.Page) {
			twice = true;
			return [ref];
		}
		if (!(ref instanceof PDFRef) || repeated || depth > 64) {
			broken = true;
			return [];
		}
		visited.add(ref);
		if (!(known instanceof PDFDict)) {
			broken = true;
			// This branch of the list is gone, but what was in it still names it as its parent.
			const orphans = (byParent.get(ref) ?? []).filter((child) => !visited.has(child)).sort((a, b) => place(a) - place(b));
			const pages = orphans.flatMap((child) => walk(child, depth + 1));
			for (const page of pages) found.add(page);
			// The list as a whole isn't a page.
			if (!pages.length && depth) gone++;
			return pages;
		}
		const type = typeOf(known);
		if (type && known.get(PDFName.Type) !== type) known.set(PDFName.Type, type);
		// Damage ran the main entry and the list together.
		if (known.has(n('Pages'))) broken = true;
		if (type === PDFName.Page) {
			// A single page where the list should be.
			if (!depth) broken = true;
			return [ref];
		}
		const kids = known.lookup(n('Kids'));
		if (type !== n('Pages') || !(kids instanceof PDFArray)) {
			broken = true;
			return [];
		}
		const pages: PDFRef[] = [];
		for (const kid of kids.asArray()) for (const page of walk(kid, depth + 1)) pages.push(page);
		return pages;
	}

	const countIn = (node: PDFObject | undefined) => {
		const count = node instanceof PDFDict ? node.lookup(n('Count')) : undefined;
		return count instanceof PDFNumber && count.asNumber() > 0 ? count.asNumber() : null;
	};
	// The list can outlive what pointed to it. When some page isn't below it, it is only a part of the list.
	const [first, ...others] = branches.filter((ref) => !context.lookup(ref, PDFDict).has(PDFName.Parent));
	const all = first && !others.length && [...branches, ...leaves].every((ref) => ref === first || above(context, ref).includes(first));
	const top = root ?? (all ? first : undefined);
	const pages = top ? walk(top, 0) : [];
	let dead = gone;
	gone = 0;
	let listed = countIn(context.lookup(top));
	// If another page isn't in the list at all, its number was changed to that of the one that is there twice.
	const replaced = twice && leaves.some((ref) => !visited.has(ref));
	// Without its count, some readers show no pages at all.
	if (!root || !pages.length || replaced || listed !== pages.length) broken = true;
	// Without a size, each reader makes up its own.
	if (pages.some((ref) => !inherited(context, context.lookup(ref, PDFDict), PDFName.MediaBox))) broken = true;
	if (!broken) return { pages, listed: pages.length, missing: 0, broken, found, crowded: false };

	// Only now look for pages outside the list: in a healthy file they'd be ones somebody deleted.
	const groups: { place: number; pages: PDFRef[] }[] = [];
	const inside = new Set(
		branches.flatMap((ref) => {
			const kids = context.lookup(ref, PDFDict).lookup(n('Kids'));
			return kids instanceof PDFArray ? kids.asArray() : [];
		})
	);
	for (const ref of branches) {
		if (inside.has(ref) || visited.has(ref)) continue;
		const node = context.lookup(ref, PDFDict);
		if (listed === null && !node.has(PDFName.Parent)) listed = countIn(node);
		const lost = walk(ref, 0);
		if (lost.length) groups.push({ place: Math.min(...lost.map(place)), pages: lost });
	}
	for (const ref of leaves) {
		if (visited.has(ref)) continue;
		visited.add(ref);
		groups.push({ place: place(ref), pages: [ref] });
	}
	const extra = groups.sort((a, b) => a.place - b.place).flatMap((group) => group.pages);
	const rebuilt = !pages.length && (dead || !extra.length) ? rebuildPage(scan, top) : undefined;
	if (rebuilt) {
		pages.push(rebuilt);
		dead = Math.max(0, dead - 1);
	}
	// When the list names every page and all are there, leftovers beside it are deleted pages, not lost ones.
	if (listed !== null && listed <= pages.length && !dead && !replaced) gone = 0;
	else {
		gone += dead;
		for (const page of extra) {
			pages.push(page);
			found.add(page);
		}
	}
	// The list can name more pages than it counts.
	if (listed !== null) listed = Math.max(listed, pages.length - found.size + gone);
	const missing = Math.max(gone, (listed ?? 0) - pages.length);
	return { pages, listed, missing, broken, found, crowded: listed !== null && listed < pages.length + gone };
}

/** What a page's content and its list of fonts and pictures can have in their entries, and nothing else does. */
const CONTENT = new Set(['Length', 'Filter', 'DecodeParms'].map(n));
const LISTS = new Set(['Font', 'XObject', 'ExtGState', 'ColorSpace', 'Pattern', 'Shading', 'Properties', 'ProcSet'].map(n));

/**
 * A page from the only content and the only list of fonts and pictures that nothing else uses. With more of them,
 * there is no telling what belongs together.
 */
function rebuildPage({ context, objects, damaged }: Scan, parent: PDFObject | undefined): PDFRef | undefined {
	const used = new Set<PDFObject>();
	const queue = [...objects.values()].map(({ object }) => object);
	for (let item = queue.pop(); item; item = queue.pop()) {
		const holder = item instanceof PDFStream ? item.dict : item;
		for (const value of holder instanceof PDFDict ? holder.values() : holder instanceof PDFArray ? holder.asArray() : [])
			if (value instanceof PDFRef) used.add(value);
			else queue.push(value);
	}
	const spare = [...objects].filter(([ref]) => !used.has(ref));
	const consists = (dict: PDFDict, names: Set<PDFName>) => dict.keys().length > 0 && dict.keys().every((key) => names.has(key));
	const contents = spare.filter(([, { object }]) => object instanceof PDFStream && consists(object.dict, CONTENT) && draws(decodeStream(object)?.bytes ?? LINE));
	const lists = spare.filter(([, { object }]) => object instanceof PDFDict && consists(object, LISTS));
	const [content] = contents;
	const [list] = lists;
	if (!content || !list || contents.length > 1 || lists.length > 1) return undefined;
	const ref = context.register(context.obj({ Type: 'Page', Contents: content[0], Resources: list[0], Parent: parent }));
	damaged.set(ref, 0);
	return ref;
}

const INHERITED = ['Resources', 'MediaBox', 'CropBox', 'Rotate'].map(n);

/** What is above an entry: the page list for a page, the question for an answer. */
function above(context: PDFContext, item: PDFObject | undefined): PDFObject[] {
	const out: PDFObject[] = [];
	for (let node = context.lookup(item); node instanceof PDFDict && out.length < 64; node = context.lookup(out.at(-1))) {
		const parent = node.get(PDFName.Parent);
		if (!parent) break;
		out.push(parent);
	}
	return out;
}

/** A setting of the page itself or of its place in the list, which may be damaged. */
function inherited(context: PDFContext, page: PDFDict, key: PDFName): PDFObject | undefined {
	for (const node of [page, ...above(context, page)]) {
		const dict = context.lookup(node);
		const value = dict instanceof PDFDict ? dict.get(key) : undefined;
		const object = context.lookup(value);
		if (value && object !== undefined && object !== PDFNull) return value;
	}
	return undefined;
}

/** Pages that take their size or their fonts from a part of the list that is damaged. */
function shakenPages({ context, damaged }: Scan, pages: PDFRef[]): Set<PDFRef> {
	const own = (ref: PDFRef) => [PDFName.Resources, PDFName.MediaBox].every((key) => context.lookup(ref, PDFDict).has(key));
	return new Set(pages.filter((ref) => !own(ref) && above(context, ref).some((node) => node instanceof PDFRef && damaged.has(node))));
}

/** One flat list, with the settings each page used to take from its place in the old one. Returns pages whose size was lost. */
function writePageList(scan: Scan, catalog: PDFDict, pages: PDFRef[]): Set<PDFRef> {
	const { context } = scan;
	const kids = context.obj([]);
	const list = context.obj({ Type: 'Pages', Kids: kids, Count: pages.length });
	const listRef = context.register(list);
	const boxes = new Map<string, { box: PDFObject; uses: number }>();
	const settings = pages.map((ref) => {
		const page = context.lookup(ref, PDFDict);
		return INHERITED.map((key) => {
			const value = inherited(context, page, key);
			if (value && key === PDFName.MediaBox) {
				const text = String(context.lookup(value));
				boxes.set(text, { box: value, uses: (boxes.get(text)?.uses ?? 0) + 1 });
			}
			return value;
		});
	});
	const usual = [...boxes.values()].sort((a, b) => b.uses - a.uses)[0]?.box ?? context.obj([0, 0, 595.28, 841.89]);
	const guessed = new Set<PDFRef>();
	for (const [i, ref] of pages.entries()) {
		const page = context.lookup(ref, PDFDict);
		for (const [k, key] of INHERITED.entries()) {
			const value = settings[i]![k];
			if (value) page.set(key, value);
			else if (key === PDFName.MediaBox) {
				page.set(key, usual);
				guessed.add(ref);
			}
		}
		page.set(PDFName.Type, PDFName.Page);
		page.set(PDFName.Parent, listRef);
		kids.push(ref);
	}
	catalog.set(n('Pages'), listRef);
	return guessed;
}

// ── What each page still has ───────────────────────────────────────────────

const channels: Record<string, number> = { DeviceGray: 1, CalGray: 1, G: 1, Indexed: 1, I: 1, Separation: 1, DeviceRGB: 3, CalRGB: 3, Lab: 3, RGB: 3, DeviceCMYK: 4, CMYK: 4 };

/** Bytes of samples an image should decode to, or undefined when it can't be told. */
function imageBytes(dict: PDFDict): { row: number; height: number } | undefined {
	const value = (key: string) => {
		const item = dict.lookup(n(key));
		return item instanceof PDFNumber ? item.asNumber() : undefined;
	};
	const width = value('Width');
	const height = value('Height');
	const mask = String(dict.lookup(n('ImageMask'))) === 'true';
	const space = dict.lookup(n('ColorSpace'));
	let count = mask ? 1 : space instanceof PDFName ? channels[space.decodeText()] : undefined;
	if (space instanceof PDFArray) {
		const family = space.lookup(0);
		const detail = space.lookup(1);
		if (family === n('ICCBased') && detail instanceof PDFStream) {
			const components = detail.dict.lookup(n('N'));
			count = components instanceof PDFNumber ? components.asNumber() : undefined;
		} else if (family === n('DeviceN') && detail instanceof PDFArray) count = detail.size();
		else if (family instanceof PDFName) count = channels[family.decodeText()];
	}
	if (!width || !height || !count) return undefined;
	return { row: Math.ceil((width * count * (mask ? 1 : (value('BitsPerComponent') ?? 8))) / 8), height };
}

/** The kind of resource that each operator names. */
const RESOURCES: Record<string, string> = { Tf: 'Font', Do: 'XObject', gs: 'ExtGState', cs: 'ColorSpace', CS: 'ColorSpace', scn: 'Pattern', SCN: 'Pattern', sh: 'Shading' };

/** What a page lost, by object: one font often goes by many names. */
interface Losses {
	pictures: Set<unknown>;
	cutPictures: Set<unknown>;
	fonts: Set<unknown>;
	content: boolean;
	/** The entry of the page, or a list of its fonts, pictures and so on. */
	entry: boolean;
	/** Form fields, links and notes, which aren't part of the page's content. */
	annots: Set<unknown>;
	/** Something it names was lost, rather than never there. */
	harm: boolean;
}

const nothing = (): Losses => ({ pictures: new Set(), cutPictures: new Set(), fonts: new Set(), content: false, entry: false, annots: new Set(), harm: false });
const LINE = new Uint8Array([10]);

/** Whether content puts anything on the page. */
function draws(bytes: Uint8Array): boolean {
	let drawn = false;
	readContent(bytes, (op) => (drawn ||= PAINTS.has(op.name)));
	return drawn;
}

/** Whether part of the content was overwritten. Pictures inside it can hold anything. */
function isSpoilt(content: Uint8Array): boolean {
	const zeros = new Uint8Array(16);
	// Text that never ends takes all that follows for a part of it, and so this last operator.
	const bytes = joinBytes([content, latin('\nn')]);
	let from = 0;
	let spoilt = false;
	readContent(bytes, (op) => {
		spoilt ||= /[^!-~]/.test(op.name) || (op.image ? hasGap(bytes, from, op.image.data[0]) : hasGap(bytes, from, op.end) || find(bytes, zeros, from, op.end) >= 0);
		from = op.end;
	});
	return spoilt || from < bytes.length;
}

/** Whether the checksum of packed data was left out or cut off. If anything else is in its place, the data was altered. */
function lacksChecksum(data: Uint8Array): boolean {
	const sum = zlibSync(inflate(data).bytes, { level: 0 }).subarray(-4);
	const left = [3, 2, 1].find((count) => inflate(data.subarray(0, data.length - count)).whole) ?? 0;
	return data.subarray(data.length - left).every((byte, i) => byte === sum[i] || isWhite(byte));
}

class PageChecker {
	/** Whether the data of each stream is all there. */
	private readonly states = new Map<PDFObject, boolean>();
	/** Fonts, pictures, colours…, with everything they consist of. */
	private readonly groups = new Map<PDFObject, { whole: boolean; streams: PDFStream[] }>();
	/** Drawings that were damaged. They are closed properly the first time, so it doesn't show after that. */
	private readonly mended = new Set<PDFObject>();
	/** Whether data fits its checksum, or else its length. Undefined when neither says anything about it. */
	private readonly sums = new Map<PDFObject, boolean | undefined>();
	/** The page being checked. */
	private index = -1;
	/** Streams that pages use. */
	private readonly seen = new Set<PDFObject>();
	/** What is missing and was reported. */
	private readonly named = new Set<PDFObject>();
	private readonly files = new Map<PDFObject, boolean>();
	private readonly numbers: Set<number>;
	/** Pages with data that doesn't fit. */
	readonly doubtful = new Set<number>();
	/** Pages with data that nothing vouches for. That's no reason for doubt in a file without any damage. */
	readonly unproven = new Set<number>();
	/** Pictures that can only be checked by looking at them. */
	readonly unchecked = new Set<PDFObject>();

	/** `intact`: the file's index and page list are fine, so whatever it leaves out was left out on purpose. */
	constructor(
		private readonly scan: Scan,
		private readonly intact: boolean
	) {
		this.numbers = new Set([...scan.objects.keys()].map((ref) => ref.objectNumber));
	}

	/** Remembers whether data is what was written, as far as that can be told. */
	private judge(stream: PDFStream, { sound, rest, large }: Decoded & { rest?: string }) {
		const { resized, loose } = this.scan;
		const [packed] = rest ? [] : filtersOf(stream.dict);
		const altered = () => resized.has(stream) || (packed === 'FlateDecode' && !large && !lacksChecksum(stream.getContents()));
		this.sums.set(stream, sound ?? (altered() ? false : packed || loose.has(stream) ? undefined : true));
	}

	/** Pages share fonts and pictures, so what doesn't fit counts for each of them. */
	private compare(stream: PDFObject) {
		if (!this.sums.has(stream)) return;
		const fits = this.sums.get(stream);
		if (!fits) (fits === false ? this.doubtful : this.unproven).add(this.index);
	}

	private decode(stream: PDFStream): Decoded | null {
		this.seen.add(stream);
		const decoded = decodeStream(stream, true);
		// Without a checksum, only what makes no sense shows damage.
		if (decoded?.whole && decoded.sound === undefined && isSpoilt(decoded.bytes)) decoded.whole = false;
		if (decoded?.whole && !this.sums.has(stream)) this.judge(stream, decoded);
		this.compare(stream);
		return decoded;
	}

	/** Whether data goes on to its end. Without the word that marks it, only the right checksum shows that. */
	private ended(stream: PDFStream, { whole, sound }: Decoded): boolean {
		return whole && (!!sound || !this.scan.cut.has(stream));
	}

	/** Whether something was lost or damaged, rather than deleted or never there. */
	private lost(item: PDFObject | undefined): boolean {
		const { context, damaged } = this.scan;
		if (!(item instanceof PDFRef)) return false;
		// When its number was used again for something else, it was deleted.
		if (!damaged.has(item) && (this.intact || context.lookup(item) !== undefined || this.numbers.has(item.objectNumber))) return false;
		this.named.add(item);
		return true;
	}

	/** Whether all of a stream's data is there, as far as that can be told. */
	private whole(stream: PDFStream): boolean {
		this.seen.add(stream);
		let state = this.states.get(stream);
		if (state === undefined) this.states.set(stream, (state = this.examine(stream)));
		this.compare(stream);
		return state;
	}

	private examine(stream: PDFStream): boolean {
		const { dict } = stream;
		const decoded = unfilter(stream, true);
		const { bytes, rest } = decoded;
		let whole = !!decoded.large || this.ended(stream, decoded);
		if (decoded.large) this.unchecked.add(stream);
		else if (rest) {
			// A name that doesn't exist was damaged, and no reader gets past it.
			const state = rest === 'DCTDecode' ? checkJpeg(bytes) : /^(?:JPX|CCITTFax|JBIG2)Decode$|^Crypt$/.test(rest) ? 'unknown' : 'damaged';
			if (state === 'damaged') whole = false;
			else if (state === 'unknown' && whole) this.unchecked.add(stream);
		} else if (dict.lookup(n('Subtype')) === n('Image')) {
			const size = imageBytes(dict);
			const wanted = size && size.row * size.height;
			// With the right checksum it is as short as it was written.
			if (wanted && bytes.length < wanted && !decoded.sound) whole = false;
			// Complete what is left, so that every reader shows it.
			if (!whole && wanted && wanted < 200_000_000 && stream instanceof PDFRawStream) {
				const filled = new Uint8Array(wanted).fill(255);
				filled.set(bytes.subarray(0, wanted));
				stream.contents = this.scan.context.flateStream(filled).contents;
				dict.set(n('Filter'), n('FlateDecode'));
				dict.delete(n('DecodeParms'));
			}
		}
		// Those of colour profiles are often wrong, and harmless.
		const profile = bytes[36] === 0x61 && bytes[37] === 0x63 && bytes[38] === 0x73 && bytes[39] === 0x70;
		if (whole && !profile) this.judge(stream, decoded);
		return whole;
	}

	/** Whether everything that a font, a picture or a colour consists of is there. */
	private complete(object: PDFObject): boolean {
		let group = this.groups.get(object);
		if (!group) {
			group = { whole: true, streams: object instanceof PDFStream ? [object] : [] };
			this.groups.set(object, group);
			for (const ref of reachable(this.scan.context, [object])) {
				const part = this.scan.context.lookup(ref);
				if (part instanceof PDFStream) group.streams.push(part);
				if (this.lost(ref)) group.whole = false;
			}
			for (const stream of group.streams) if (!this.whole(stream)) group.whole = false;
		}
		for (const stream of group.streams) this.compare(stream);
		return group.whole;
	}

	/** Content that names something its resources no longer have has lost it. */
	private losses(bytes: Uint8Array, resources: PDFDict | undefined, out: Losses, depth: number, forms: Set<PDFObject>) {
		const used = new Map<string, Set<string>>();
		readContent(bytes, (op) => {
			const kind = RESOURCES[op.name];
			const name = kind && op.args.findLast((arg) => typeof arg === 'string');
			if (!name) return;
			const names = used.get(kind);
			if (names) names.add(name);
			else used.set(kind, new Set([name]));
		});
		for (const [kind, names] of used) {
			if (this.lost(resources?.get(n(kind)))) out.entry = true;
			const group = resources?.lookup(n(kind));
			for (const name of names) {
				const entry = group instanceof PDFDict ? group.get(n(name.slice(1))) : undefined;
				const object = this.scan.context.lookup(entry);
				const id = entry ?? name;
				const form = kind === 'XObject' && object instanceof PDFStream && object.dict.lookup(n('Subtype')) !== n('Image') ? object : undefined;
				const whole = !!form || !object || object === PDFNull || this.complete(object);
				const lost = this.lost(entry) || !whole;
				if (lost) out.harm = true;
				if (kind === 'Font') {
					if (lost || !(object instanceof PDFDict)) out.fonts.add(id);
				} else if (kind !== 'XObject' || form) {
					// Colours, patterns and settings. Many have names of their own that aren't in the resources.
					if (lost) out.content = true;
					if (form) this.drawing(form, resources, out, depth, forms);
				} else if (!(object instanceof PDFStream)) out.pictures.add(id);
				else if (lost) out.cutPictures.add(id);
			}
		}
	}

	/** A drawing used by a page, a field or a note, and everything in it. */
	private drawing(form: PDFStream, outer: PDFDict | undefined, out: Losses, depth: number, forms: Set<PDFObject>) {
		if (forms.has(form) || depth >= 16) return;
		forms.add(form);
		const content = this.decode(form);
		if (this.mended.has(form)) out.content = true;
		else if (!content || !this.ended(form, content)) {
			out.content = true;
			this.mended.add(form);
			this.mend(form, content?.bytes);
		}
		if (form.dict.values().filter((value) => this.lost(value)).length) out.entry = true;
		const own = form.dict.lookup(PDFName.Resources);
		if (content) this.losses(content.bytes, own instanceof PDFDict ? own : outer, out, depth + 1, forms);
	}

	/** Fields, links and notes that are gone or damaged. */
	private annotations(page: PDFDict, out: Losses) {
		const { context } = this.scan;
		const entry = page.get(PDFName.Annots);
		if (this.lost(entry)) out.annots.add(entry);
		const list = context.lookup(entry);
		if (!(list instanceof PDFArray)) return;
		const kept: PDFObject[] = [];
		for (const item of list.asArray()) {
			const annot = context.lookup(item);
			if (!(annot instanceof PDFDict)) {
				if (this.lost(item)) out.annots.add(item);
				continue;
			}
			kept.push(item);
			if (annot.has(n('FS'))) this.file(annot.get(n('FS')));
			const reference = annot.get(n('AP'));
			const look = context.lookup(reference);
			const normal = look instanceof PDFDict ? look.get(n('N')) : undefined;
			const drawn = context.lookup(normal);
			// One drawing, or one for each state of a check box.
			const states = drawn instanceof PDFDict ? drawn.values() : [normal];
			const inner = nothing();
			for (const state of states) {
				const form = context.lookup(state);
				if (form instanceof PDFStream) this.drawing(form, undefined, inner, 0, new Set());
			}
			const parts = [item, reference, normal, ...states, annot.get(n('A')), ...above(context, annot)];
			if (parts.filter((part) => this.lost(part)).length || inner.content || inner.entry || inner.harm) out.annots.add(annot);
		}
		if (kept.length < list.size()) page.set(PDFName.Annots, context.obj(kept));
	}

	/** Keep the readable start of damaged content, ended properly. */
	private mend(stream: PDFStream, bytes: Uint8Array | undefined) {
		if (!(stream instanceof PDFRawStream)) return;
		stream.contents = this.scan.context.flateStream(closeContent(bytes ?? new Uint8Array())).contents;
		stream.dict.set(n('Filter'), n('FlateDecode'));
		stream.dict.delete(n('DecodeParms'));
	}

	check(page: PDFDict, index: number, ref: PDFRef): PageCheck {
		const { context } = this.scan;
		this.index = index;
		this.rename(page);
		const out = nothing();
		const declared = page.get(PDFName.Contents);
		const contents = context.lookup(declared);
		const parts: Uint8Array[] = [];
		let incomplete = contents instanceof PDFArray && this.lost(declared);
		for (const item of contents instanceof PDFArray ? contents.asArray() : declared && contents !== PDFNull ? [declared] : []) {
			const stream = context.lookup(item);
			const read = stream instanceof PDFStream ? this.decode(stream) : null;
			if (read) parts.push(read.bytes, LINE);
			const lost = this.lost(item);
			// With its entry damaged, the data can still be proven right.
			if (lost && read?.sound) this.doubtful.add(index);
			else if (lost || !(stream instanceof PDFStream) || !read || !this.ended(stream, read)) incomplete = true;
		}
		const bytes = joinBytes(parts);
		// Not a dictionary: whatever the page names from it is missing.
		const list = inherited(context, page, PDFName.Resources);
		const resources = context.lookup(list);
		// What says which content and pictures belong to the page.
		const damaged = this.lost(ref);
		out.entry = [page.get(PDFName.Resources), list, page.get(n('Group'))].filter((item) => this.lost(item)).length > 0 || damaged;
		this.losses(bytes, resources instanceof PDFDict ? resources : undefined, out, 0, new Set());
		this.annotations(page, out);
		const empty = incomplete && !draws(bytes);
		// Readers can stop at what is left of altered data, so without anything to see none of it is kept.
		if (incomplete) page.set(PDFName.Contents, context.register(context.flateStream(empty ? new Uint8Array() : closeContent(bytes))));
		const annots = context.lookup(page.get(PDFName.Annots));
		if (empty || (damaged && !declared && !(annots instanceof PDFArray && annots.size()))) return { state: 'blank', notes: [uiLabel('Everything on this page is gone. It is blank in the copy.')] };
		const notes: UiMessage[] = [];
		if (out.entry) notes.push(uiLabel('The entry that lists what is on this page is damaged, so something may be missing.'));
		if (incomplete || out.content) notes.push(uiLabel('Part of the page is missing: its content is damaged or stops early.'));
		if (out.pictures.size) notes.push(phrase('{count} picture(s) or drawing(s) are missing.', { count: out.pictures.size }));
		if (out.cutPictures.size) notes.push(phrase('{count} picture(s) are incomplete.', { count: out.cutPictures.size }));
		if (out.fonts.size) notes.push(phrase('{count} font(s) are missing or damaged, so some text may look wrong or not show.', { count: out.fonts.size }));
		if (out.annots.size) notes.push(phrase('{count} form field(s), link(s) or note(s) are missing or damaged.', { count: out.annots.size }));
		return { state: notes.length ? 'partial' : 'whole', notes };
	}

	/** Gives a page's content and its notes their names back. A letter that changed in one would hide all of them. */
	private rename(page: PDFDict) {
		const { context } = this.scan;
		const isContent = (item: PDFObject | undefined) => item instanceof PDFStream && ![PDFName.Type, n('Subtype'), n('Width')].some((key) => item.dict.has(key));
		const isNote = (item: PDFObject | undefined) => item instanceof PDFDict && item.has(n('Subtype')) && item.has(n('Rect'));
		for (const [name, fits] of [[PDFName.Contents, isContent], [PDFName.Annots, isNote]] as const) {
			if (page.has(name)) continue;
			const found = page.entries().find(([, value]) => {
				const item = context.lookup(value);
				const items = item instanceof PDFArray ? item.asArray() : [value];
				return items.length > 0 && items.every((part) => fits(context.lookup(part)));
			});
			if (!found) continue;
			page.delete(found[0]);
			page.set(name, found[1]);
			this.doubtful.add(this.index);
		}
	}

	/** Looks at an attached file. */
	private file(item: PDFObject | undefined) {
		const { context } = this.scan;
		const about = context.lookup(item);
		const key = about ?? item;
		if (!key || this.files.has(key)) return;
		let whole = !this.lost(item);
		if (about instanceof PDFDict) {
			whole = !this.lost(about.get(n('EF')));
			const data = about.lookup(n('EF'));
			for (const entry of data instanceof PDFDict ? data.values() : []) {
				const stream = context.lookup(entry);
				if (this.lost(entry) || (stream instanceof PDFStream && (!this.whole(stream) || this.sums.get(stream) === false))) whole = false;
			}
		}
		this.files.set(key, whole);
	}

	/** What is gone or damaged apart from the pages, once those were checked. */
	document(rootRef: PDFRef): UiMessage[] {
		const { context } = this.scan;
		const root = context.lookup(rootRef, PDFDict);
		const seen = new Set<PDFObject>();
		this.index = -1;
		const names = context.lookup(root.get(n('Names')));
		const visit = (item: PDFObject | undefined) => {
			const node = context.lookup(item);
			if (this.lost(item)) this.files.set(item!, false);
			if (!(node instanceof PDFDict) || seen.has(node)) return;
			seen.add(node);
			const [kids, list] = [node.lookup(n('Kids')), node.lookup(n('Names'))];
			if (kids instanceof PDFArray) for (const kid of kids.asArray()) visit(kid);
			if (list instanceof PDFArray) for (let i = 1; i < list.size(); i += 2) this.file(list.get(i));
		};
		if (names instanceof PDFDict) visit(names.get(n('EmbeddedFiles')));
		const attached = root.lookup(n('AF'));
		if (attached instanceof PDFArray) for (const item of attached.asArray()) this.file(item);

		let bookmarks = false;
		const queue = [root.get(n('Outlines'))];
		while (queue.length) {
			const item = queue.pop();
			const node = context.lookup(item);
			if (!node && this.lost(item)) bookmarks = true;
			if (!(node instanceof PDFDict) || seen.has(node)) continue;
			seen.add(node);
			for (const key of ['First', 'Last', 'Next', 'Prev']) queue.push(node.get(n(key)));
		}

		const out: UiMessage[] = [];
		const files = [...this.files.values()].filter((whole) => !whole).length;
		if (files) out.push(phrase('{count} attached file(s) are missing, incomplete or may be wrong.', { count: files }));
		if (bookmarks) out.push(uiLabel('Some or all of the bookmarks are missing.'));
		let others = 0;
		// Readers can give up at a list of form fields with gaps in it.
		const form = root.lookup(n('AcroForm'));
		const fields = form instanceof PDFDict ? form.lookup(n('Fields')) : undefined;
		for (let i = fields instanceof PDFArray ? fields.size() - 1 : -1; i >= 0; i--) {
			const field = (fields as PDFArray).get(i);
			const known = this.named.has(field);
			if (context.lookup(field) || !this.lost(field)) continue;
			(fields as PDFArray).remove(i);
			if (!known) others++;
		}
		for (const ref of reachable(context, [rootRef])) {
			if (this.named.has(ref)) continue;
			const object = context.lookup(ref);
			if (this.lost(ref) || (object instanceof PDFStream && !this.seen.has(object) && (!this.whole(object) || this.sums.get(object) === false))) others++;
		}
		if (others) out.push(phrase('{count} other part(s) of the document are missing or damaged, such as form data, tags or layers.', { count: others }));
		return out;
	}
}

// ── Putting it together ────────────────────────────────────────────────────

const KINDS: [RegExp, string][] = [
	[/^image\//, uiLabel('a picture')],
	[/^(?:video|audio)\//, uiLabel('a recording')],
	[/zip|officedocument|opendocument/, uiLabel('a ZIP archive or an Office file')],
	[/msword|ms-excel|ms-powerpoint|rtf/, uiLabel('an Office file')]
];

/** Throws for anything that has no PDF in it, saying what it is instead when that can be told. */
function requirePdf(bytes: Uint8Array, heads: number, header: number) {
	const again = uiLabel('The download or copy may not have finished. Get the file again from where it came from.');
	if (!bytes.length) throw new ToolError('This file is empty, so there is nothing to recover.', again);
	if (bytes.every((byte) => byte === 0)) throw new ToolError('This file holds only blank data, so there is nothing to recover.', again);
	if (heads) return;
	const start = String.fromCharCode(...bytes.subarray(0, 1024));
	if (/<!doctype html|<html[\s>]/i.test(start))
		throw new ToolError('This is a web page, not a PDF.', 'The link may have expired or needed a sign-in. Open the page in your browser and download the PDF again.');
	if (header >= 0) throw new ToolError('This PDF is beyond repair.', 'Only its first few bytes are left. Look for another copy in your email, a backup or the app that made it.');
	const kind = KINDS.find(([pattern]) => pattern.test(sniffMime(bytes.subarray(0, 512))))?.[1];
	if (kind) throw new ToolError(phrase('This isn’t a PDF. It looks like {kind}.', { kind: phrase(kind) }), 'Give the file its right ending and open it in an app for that kind of file.');
	throw new ToolError('This isn’t a PDF, or nothing of one is left.', 'There is no PDF header and there are no PDF objects in this file.');
}

/**
 * Whether the file went through a program or a mail server that only handles text. Bytes that aren't text get replaced
 * on the way, which nothing compressed survives.
 */
function isText(bytes: Uint8Array, { objects }: Scan): boolean {
	if (![...objects.values()].some(({ object }) => object instanceof PDFRawStream && object.contents.length > 32 && filtersOf(object.dict)[0] === 'FlateDecode')) return false;
	const decoder = new TextDecoder('utf-8', { fatal: true });
	try {
		for (let at = 0; at < bytes.length; at += 1 << 20) decoder.decode(bytes.subarray(at, at + (1 << 20)), { stream: true });
		return true;
	} catch {
		return false;
	}
}

function beyondRepair(bytes: Uint8Array, scan: Scan): ToolError {
	return new ToolError(
		'This PDF is beyond repair.',
		isText(bytes, scan)
			? 'It was saved or sent as text, which destroys what is inside a PDF. Get another copy from where it came from.'
			: 'The part that describes its pages is gone, so they can’t be put together again. Look for another copy in your email, a backup or the app that made it.'
	);
}

/** Unlocked text would be written as it is, and a bracket in it could end it early. As a hexadecimal string it can't. */
function spellOut(item: PDFObject): PDFObject {
	if (item instanceof PDFString) return PDFHexString.fromBytes(latin(item.asString()));
	const holder = item instanceof PDFStream ? item.dict : item;
	if (holder instanceof PDFDict) for (const [key, value] of holder.entries()) holder.set(key, spellOut(value));
	else if (holder instanceof PDFArray) for (const [i, value] of holder.asArray().entries()) holder.set(i, spellOut(value));
	return item;
}

/** Decrypts by handing pdf-lib only the readable objects and the trailer it needs. */
async function decrypt(bytes: Uint8Array, scan: Scan, trailer: PDFDict, name: string, password: string | undefined) {
	const parts: Uint8Array[] = [latin('%PDF-1.7\n')];
	const encrypt = trailer.get(n('Encrypt'))!;
	// Data that was cut off needs an end, or it wouldn't be read at all.
	for (const [ref, [from, to]] of scan.spans) parts.push(bytes.subarray(from, to), latin(scan.cut.has(scan.objects.get(ref)!.object) ? '\nendstream\nendobj\n' : '\nendobj\n'));
	const id = scan.context.lookup(trailer.get(n('ID')));
	const root = trailer.get(n('Root'));
	parts.push(latin(`trailer\n<< /Size ${scan.context.largestObjectNumber + 1}${root ? ` /Root ${root.toString()}` : ''} /Encrypt ${encrypt.toString()} /ID ${id ? id.toString() : '[<00> <00>]'} >>\nstartxref\n0\n%%EOF`));
	try {
		return (await PDFDocument.load(joinBytes(parts), { password: password ?? '', updateMetadata: false })).context;
	} catch {
		throw new LockedPdfError(
			phrase('“{name}” is password-protected.', { name }),
			password
				? 'That password didn’t work. If you’re sure it’s right, the part of the file needed to unlock it is damaged.'
				: 'Enter its password to repair it. If it opens without one elsewhere, the part needed to unlock it is damaged.'
		);
	}
}

function write(context: PDFContext): Promise<Uint8Array> {
	// What was dropped can have had the highest numbers, and the file says how high they go.
	context.largestObjectNumber = context.enumerateIndirectObjects().reduce((most, [{ objectNumber }]) => Math.max(most, objectNumber), 0);
	return PDFWriter.forContext(context, 200).serializeToBuffer();
}

async function withoutSignatures(bytes: Uint8Array): Promise<Uint8Array> {
	const doc = await PDFDocument.load(bytes, { updateMetadata: false });
	await flattenSignatures(doc);
	return write(doc.context);
}

export async function repairPdf(bytes: Uint8Array, name: string, options: RepairOptions = {}): Promise<{ report: RepairReport; bytes: Uint8Array }> {
	const { signal, password } = options;
	const progress = async (fraction: number, message: UiMessage) => {
		options.onProgress?.(fraction, message);
		await tick();
		if (signal) throwIfAborted(signal);
	};
	await progress(0.02, 'Looking for PDF objects…');
	const header = find(bytes.subarray(0, 1 << 16), latin('%PDF-'), 0);
	const scan = scanObjects(bytes);
	requirePdf(bytes, scan.objects.size, header);

	const trailers = [...scan.trailers, ...[...scan.indexes.values()].map((stream) => stream.dict)];
	const locked =
		trailers.findLast((dict) => {
			const encrypt = dict.get(n('Encrypt'));
			return encrypt instanceof PDFDict || (encrypt instanceof PDFRef && scan.objects.has(encrypt));
		}) ?? (trailers.some((dict) => dict.has(n('Root')) && !dict.has(n('Encrypt'))) ? undefined : findLock(scan));
	const encrypted = !!locked;
	if (!locked && isScrambled(scan) && !isText(bytes, scan))
		throw new ToolError('This PDF is locked, and the part needed to unlock it is gone.', 'Without that part, not even the password opens it. Look for another copy in your email, a backup or the app that made it.');
	await progress(0.2, 'Reading the document’s structure…');
	if (locked) {
		for (const [ref, { object }] of scan.objects) scan.context.assign(ref, object);
		scan.context = await decrypt(bytes, scan, locked, name, password);
		const before = scan.objects;
		scan.objects = new Map(scan.context.enumerateIndirectObjects().map(([ref, object]) => [ref, { object, place: before.get(ref)?.place ?? 0 }]));
		for (const [ref, { object, place }] of before) {
			const unlocked = scan.context.lookup(ref);
			for (const set of [scan.cut, scan.resized, scan.loose]) if (set.has(object) && unlocked) set.add(unlocked);
			// Without compression, nothing tells whether it was unlocked to what it was.
			if (unlocked instanceof PDFStream && !filtersOf(unlocked.dict).length) scan.loose.add(unlocked);
			if (unlocked) spellOut(unlocked);
			if (!(unlocked instanceof PDFInvalidObject)) continue;
			// Text in it was altered, so that it can't be unlocked.
			scan.damaged.set(ref, place);
			scan.context.delete(ref);
			scan.objects.delete(ref);
		}
	}
	unpackContainers(scan);
	mendStarts(scan);
	const misnumbered = matchReferences(scan.context) > 0;
	measure(bytes, scan);
	const { context } = scan;

	const isCatalog = (item: PDFObject | undefined): item is PDFDict => item instanceof PDFDict && (item.lookup(PDFName.Type) === n('Catalog') || item.has(n('Pages')));
	const named = trailers.map((dict) => dict.get(n('Root'))).findLast((item) => isCatalog(context.lookup(item)));
	const trailerWorks = named instanceof PDFRef;
	let rootRef = named instanceof PDFDict ? context.register(named) : (named as PDFRef | undefined);
	rootRef ??= [...scan.objects].sort(([, a], [, b]) => a.place - b.place).findLast(([, { object }]) => isCatalog(object))?.[0];

	const notes: UiMessage[] = [];
	const index = trailerWorks ? checkIndex(bytes, Math.max(0, header), scan, rootRef!) : 'wrong';
	const indexed = index === 'right' && !misnumbered;
	await progress(0.4, 'Checking the page list…');
	const catalog = rootRef ? context.lookup(rootRef, PDFDict) : undefined;
	const list = listPages(scan, catalog?.get(n('Pages')));
	if (!list.pages.length) throw beyondRepair(bytes, scan);

	const root = PDFCatalog.fromMapWithContext(new Map(catalog?.entries()), context);
	root.set(PDFName.Type, n('Catalog'));
	if (rootRef) context.assign(rootRef, root);
	else {
		rootRef = context.register(root);
		// Bookmarks and form settings can outlive the object that pointed to them.
		for (const [ref, { object }] of scan.objects) {
			if (!(object instanceof PDFDict)) continue;
			if (object.lookup(PDFName.Type) === n('Outlines')) root.set(n('Outlines'), ref);
			else if (object.lookup(n('Fields')) instanceof PDFArray && (object.has(n('DR')) || object.has(n('DA')))) root.set(n('AcroForm'), ref);
		}
	}
	const shaken = shakenPages(scan, list.pages);
	const guessed = list.broken ? writePageList(scan, root, list.pages) : new Set<PDFRef>();

	const checker = new PageChecker(scan, indexed && !list.broken);
	const pages: PageCheck[] = [];
	for (const [i, ref] of list.pages.entries()) {
		if (i % 8 === 0) await progress(0.45 + (0.4 * i) / list.pages.length, phrase('Checking page {index} of {count}…', { index: i + 1, count: list.pages.length }));
		pages.push(checker.check(context.lookup(ref, PDFDict), i, ref));
	}
	if (pages.every(({ state }) => state === 'blank') && isText(bytes, scan)) throw beyondRepair(bytes, scan);
	const unchecked = checker.unchecked.size;
	await progress(0.86, 'Checking the rest of the document…');
	const losses = checker.document(rootRef);
	if (!catalog) losses.push(uiLabel('The document’s main entry was lost and written again. Attachments, layers and viewing settings are gone.'));

	if (header < 0) notes.push(uiLabel('The PDF header was missing. A new one was written.'));
	else if (header > 0) notes.push(phrase('{count} stray bytes in front of the PDF were removed.', { count: header }));
	if (!indexed) notes.push(uiLabel('The index that tells readers where everything is was missing or wrong. A new one was written.'));
	// The file holds older versions too, and nothing tells whether the newest of everything was found.
	const older = index === 'wrong' && (scan.updated || hasUpdate(trailers, scan));
	if (older) notes.push(uiLabel('The last changes to this file may be missing, so pages may show an older version. Compare them with another copy if you can.'));
	// Broken leftovers that nothing uses are no loss.
	const used = reachable(context, [rootRef]);
	if (indexed && !list.broken && [...used].some((ref) => scan.cut.has(context.lookup(ref)!))) notes.push(uiLabel('Some data had no proper end.'));
	const damaged = [...scan.damaged.keys()].filter((ref) => used.has(ref)).length;
	const misfits = [...scan.misfits].filter((ref) => used.has(ref)).length;
	if (damaged) notes.push(phrase('{count} object(s) could not be read, or only in part.', { count: damaged }));
	if (misfits) notes.push(phrase('{count} block(s) of data had a wrong length or start. This was corrected.', { count: misfits }));
	if (list.broken) notes.push(uiLabel('The page list was damaged and was written again.'));
	if (list.found.size) notes.push(phrase('{count} page(s) were no longer in the page list and were added back. Check that they belong and are in the right order.', { count: list.found.size }));
	if (guessed.size) notes.push(phrase('The size of {count} page(s) was lost, so a likely size was used.', { count: guessed.size }));
	const structural = notes.length > 0;
	const harmed = structural || losses.length > 0 || checker.doubtful.size > 0 || pages.some((page) => page.state !== 'whole');
	for (const [i, page] of pages.entries()) {
		if (page.state !== 'whole') continue;
		const ref = list.pages[i]!;
		const doubtful = checker.doubtful.has(i) || (harmed && checker.unproven.has(i)) || shaken.has(ref) || guessed.has(ref) || (list.crowded && list.found.has(ref));
		if (doubtful) page.notes.push(uiLabel('Something on this page may be wrong or missing. Compare it with another copy if you can.'));
		if (doubtful || older) page.state = 'doubtful';
	}
	const damagedPages = pages.some((page) => page.state !== 'whole');

	await progress(0.88, 'Writing a clean copy…');
	if (encrypted) notes.push(uiLabel('The copy has no password or restrictions. Protect it again if you need to.'));

	// Keep only what the document uses: no old versions, containers or fragments.
	const info = trailers.map((dict) => dict.get(n('Info'))).findLast((ref) => ref instanceof PDFRef && context.lookup(ref) instanceof PDFDict);
	const keep = reachable(context, [rootRef, info]);
	for (const [ref] of context.enumerateIndirectObjects()) if (!keep.has(ref)) context.delete(ref);
	const id = trailers.map((dict) => context.lookup(dict.get(n('ID')))).findLast((item) => item instanceof PDFArray && item.asArray().every((part) => part instanceof PDFHexString || part instanceof PDFString));
	context.trailerInfo = { Root: rootRef, Info: info, ID: id };
	let out = await write(context);
	const count = (bytes: Uint8Array) => PDFDocument.load(bytes, { updateMetadata: false }).then((copy) => copy.getPageCount()).catch(() => -1);
	if (await count(out) !== pages.length) throw new ToolError('The repaired copy didn’t open again, so it wasn’t saved.', 'This file is damaged in a way Tiffin can’t repair yet.');
	if (mayBeSigned({ context, catalog: root })) {
		notes.unshift(SIGNED_COPY);
		const flat = await withoutSignatures(out).catch(() => undefined);
		// What the signature shows can be damaged itself. It's better to have that than no copy.
		if (flat && await count(flat) === pages.length) out = flat;
	}
	await progress(1, 'Done');
	return {
		bytes: out,
		report: { outcome: structural ? 'repaired' : damagedPages || losses.length ? 'content' : 'healthy', listed: list.listed, missing: list.missing, pages, notes, losses, unchecked, decrypted: encrypted }
	};
}
