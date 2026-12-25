/**
 * Recovers what is left of a damaged PDF. The file's own index is only checked, never relied on: objects are
 * found by scanning the bytes, the page list is rebuilt when it has gaps, and every page is then checked for
 * missing or unreadable parts, so the report can say exactly what didn't survive.
 */
import {
	PDFArray, PDFCatalog, PDFContext, PDFDict, PDFDocument, PDFHexString, PDFName, PDFNull, PDFNumber, PDFPageLeaf, PDFRawStream,
	PDFRef, PDFStream, PDFString, PDFWriter, type PDFObject
} from '@cantoo/pdf-lib';
import { phrase, sniffMime, ToolError, uiLabel, type UiMessage } from '@tiffin/core';
import { checkJpeg } from './jpeg-check';
import { closeContent, contentStreams, decodeStream, filtersOf, isWhite, joinBytes, joinContents, parseObject, readContent, skipNested, skipSpace, unfilter, type Decoded } from './pdf-content';
import { mayBeSigned } from './pdf';
import { throwIfAborted, tick } from './util';

const n = PDFName.of;

export interface PageCheck {
	/**
	 * 'doubtful': nothing is missing, but its data doesn't fit its checksum, so something on it may be wrong.
	 * 'blank': the page is there, but nothing that was on it could be read.
	 */
	state: 'whole' | 'doubtful' | 'partial' | 'blank';
	notes: UiMessage[];
}

export interface RepairReport {
	/** 'content': the file opens, but parts of its pages or of the document are gone or may be wrong, and can't be brought back. */
	outcome: 'healthy' | 'content' | 'repaired';
	/** How many pages the file says it has, when that is still readable. */
	listed: number | null;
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
/** Operators that put something on the page. */
const PAINTS = new Set(['f', 'F', 'f*', 'B', 'B*', 'b', 'b*', 'S', 's', 'sh', 'Do', 'BI', 'Tj', 'TJ', "'", '"']);
const isDigit = (byte: number | undefined) => byte !== undefined && byte >= 0x30 && byte <= 0x39;

function matches(bytes: Uint8Array, at: number, word: Uint8Array): boolean {
	for (let i = 0; i < word.length; i++) if (bytes[at + i] !== word[i]) return false;
	return true;
}

function find(bytes: Uint8Array, word: Uint8Array, from: number, to = bytes.length): number {
	for (let i = bytes.indexOf(word[0]!, from); i >= 0 && i + word.length <= to; i = bytes.indexOf(word[0]!, i + 1)) if (matches(bytes, i, word)) return i;
	return -1;
}

interface Head {
	num: number;
	gen: number;
	start: number;
	/** Just past "obj". */
	body: number;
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
		if (num > 0) heads.push({ num, gen, start: at + 1, body: i + 3 });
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
	/** Object numbers by offset, to check the index against. */
	starts: Map<number, number>;
	/** Compressed indexes by offset: an updated file keeps the older ones too. */
	indexes: Map<number, PDFStream>;
	trailers: PDFDict[];
	/** Streams that stop before their end. */
	cut: Set<PDFObject>;
	/** Objects that couldn't be read, or only in part. */
	damaged: Set<PDFRef>;
	/** Streams that say they are longer or shorter than they are. */
	wrongLengths: Set<PDFRef>;
	/** Those that say they are longer, so some of their data may be missing. */
	short: Set<PDFObject>;
	/** Streams whose length is in an object that comes to light later, inside a compressed container. */
	unmeasured: { ref: PDFRef; length: PDFRef; start: number; end: number }[];
	/** The original bytes of each readable object, for files that must be decrypted. */
	spans: Map<PDFRef, [number, number]>;
}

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
			i++;
			continue;
		}
		const end = wordEnd(i + 1);
		const value = skipSpace(bytes, end);
		const opens = bytes[value] === 0x5b || bytes[value] === 0x28 || bytes[value] === 0x3c;
		const close = opens ? skipNested(bytes, value, to) : -1;
		try {
			if (opens && close < 0) throw new Error('Never closes');
			const key = parse(bytes, i, end, context);
			const item = parse(bytes, value, close > 0 ? close : to, context);
			if (key instanceof PDFName && item !== PDFNull) entries.set(key, item);
			i = item instanceof PDFRef ? bytes.indexOf(0x52, value) + 1 : close > 0 ? close : Math.max(value + 1, wordEnd(value + 1));
		} catch {
			i = end;
			failures++;
		}
	}
	const type = entries.get(PDFName.Type);
	return type === PDFName.Page ? PDFPageLeaf.fromMapWithContext(entries, context) : PDFDict.fromMapWithContext(entries, context);
}

function scanObjects(bytes: Uint8Array): Scan {
	const context = PDFContext.create();
	const heads = objectHeads(bytes);
	const scan: Scan = { context, objects: new Map(), first: new Map(), starts: new Map(), indexes: new Map(), trailers: [], cut: new Set(), damaged: new Set(), wrongLengths: new Set(), short: new Set(), unmeasured: [], spans: new Map() };

	// "/Length 12 0 R" points at an object that usually comes after the stream.
	let integers: Map<number, number> | undefined;
	const integer = (num: number) => {
		integers ??= new Map(
			heads.flatMap((head) => {
				const at = skipSpace(bytes, head.body);
				let end = at;
				while (isDigit(bytes[end])) end++;
				return end > at && end - at < 12 && bytes[skipSpace(bytes, end)] === 0x65 ? [[head.num, Number(String.fromCharCode(...bytes.subarray(at, end)))] as const] : [];
			})
		);
		return integers.get(num);
	};

	let next = 0;
	let cursor = 0;
	function trailersUpTo(end: number) {
		for (let at = find(bytes, TRAILER, cursor, end); at >= 0; at = find(bytes, TRAILER, at + 7, end)) {
			const open = skipSpace(bytes, at + 7);
			const close = skipNested(bytes, open);
			if (bytes[open] !== 0x3c || close < 0) continue;
			try {
				const dict = parse(bytes, open, close, context);
				if (dict instanceof PDFDict) scan.trailers.push(dict);
			} catch {
				// Unreadable: another trailer or the objects themselves have to do.
			}
		}
	}

	/** What can still be read over again because of damage. Without an end to it, a small file could take hours. */
	let allowance = 200_000_000;

	/**
	 * Where a value ends. Text in it can quote "3 0 obj", so when it doesn't end before the next object it may end
	 * after that, as long as the object goes on properly there.
	 */
	function closing(from: number, limit: number): number {
		const near = skipNested(bytes, from, limit);
		if (near > 0 || allowance <= 0) return near;
		const reach = Math.min(bytes.length, limit + 1_000_000);
		allowance -= reach - from;
		const far = skipNested(bytes, from, reach);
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
		/** Its length says there should be more. */
		short?: boolean;
	}

	const endedAt = (start: number, mark: number, size: number | undefined): DataEnd => {
		const line = bytes[mark - 1] === 10 && bytes[mark - 2] === 13 ? 2 : bytes[mark - 1] === 10 || bytes[mark - 1] === 13 ? 1 : 0;
		const end = Math.max(start, mark - line);
		return { end, after: mark + 9, wrong: true, short: size !== undefined && size > end - start + 2 };
	};

	/** Where the data ends, and where to go on reading. */
	function dataEnd(start: number, size: number | undefined, attached: boolean): DataEnd {
		if (size !== undefined && size >= 0 && start + size <= bytes.length) {
			let at = start + size;
			while (isWhite(bytes[at]) && at < start + size + 4) at++;
			if (matches(bytes, at, ENDSTREAM)) return { end: start + size, after: at + 9 };
		}
		if (attached) return attachmentEnd(start, size);
		const end = find(bytes, ENDSTREAM, start);
		const following = headAfter(start);
		// Another object begins first, so this one's ending was destroyed.
		if (following >= 0 && (end < 0 || following < end)) return { end: following, after: following, cut: true };
		return end < 0 ? { end: bytes.length, after: bytes.length, cut: true } : endedAt(start, end, size);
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
		if (best >= 0) return endedAt(start, best, size);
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
		trailersUpTo(head.start);
		cursor = head.body;
		const from = skipSpace(bytes, head.body);
		const limit = heads[next + 1]?.start ?? bytes.length;
		const ref = PDFRef.of(head.num, head.gen);
		scan.starts.set(head.start, head.num);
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
					scan.damaged.add(ref);
					if (!(dict as PDFDict).keys().length) throw new Error('Nothing readable');
				}
				object = dict as PDFDict;
				let at = skipSpace(bytes, close);
				cursor = at;
				if (matches(bytes, at, STREAM)) {
					at += 6;
					while (bytes[at] === 0x20) at++;
					if (bytes[at] === 13) at++;
					if (bytes[at] === 10) at++;
					const length = (object as PDFDict).get(PDFName.Length);
					const size = length instanceof PDFRef ? integer(length.objectNumber) : length instanceof PDFNumber ? length.asNumber() : undefined;
					const attached = !(object as PDFDict).has(n('Filter')) && ((object as PDFDict).get(PDFName.Type) === n('EmbeddedFile') || find(bytes, HEADER, at, Math.min(bytes.length, at + 1024)) >= 0);
					const { end, after, cut, wrong, short } = dataEnd(at, size, attached);
					const stream = PDFRawStream.of(object as PDFDict, bytes.subarray(at, end));
					if (cut) scan.cut.add(stream);
					if (wrong) scan.wrongLengths.add(ref);
					if (short) scan.short.add(stream);
					if (size === undefined && length instanceof PDFRef) scan.unmeasured.push({ ref, length, start: at, end });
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
			}
			scan.objects.set(ref, { object, place: head.start });
			scan.spans.set(ref, [head.start, cursor]);
		} catch {
			scan.damaged.add(ref);
		}
	}
	trailersUpTo(bytes.length);
	keepNewest(scan);
	return scan;
}

/** The number of a deleted object can be used again, with a higher generation. Only the newest one counts. */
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
}

/** Objects packed into compressed containers (PDF 1.5 and later). */
function unpackContainers(scan: Scan) {
	for (const [container, { object, place }] of [...scan.objects]) {
		if (!(object instanceof PDFStream) || object.dict.lookup(n('Type')) !== n('ObjStm')) continue;
		const decoded = decodeStream(object);
		const count = object.dict.lookup(n('N'));
		const first = object.dict.lookup(n('First'));
		if (!decoded || !(count instanceof PDFNumber) || !(first instanceof PDFNumber)) {
			scan.damaged.add(container);
			continue;
		}
		const { bytes } = decoded;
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
			} catch {
				scan.damaged.add(ref);
			}
		}
		if (!decoded.whole && header.length < count.asNumber() * 2) scan.damaged.add(container);
	}
	keepNewest(scan);
	for (const [ref, { object }] of scan.objects) scan.context.assign(ref, object);
}

/** Checks the lengths that were inside compressed containers, now that those are open. */
function measure(bytes: Uint8Array, scan: Scan) {
	for (const { ref, length, start, end } of scan.unmeasured) {
		const value = scan.context.lookup(length);
		const stream = scan.objects.get(ref)?.object;
		if (!(value instanceof PDFNumber) || !(stream instanceof PDFRawStream)) continue;
		const size = value.asNumber();
		if (Math.abs(size - (end - start)) <= 2) scan.wrongLengths.delete(ref);
		else if (size > end - start) scan.short.add(stream);
		if (stream.contents.buffer !== bytes.buffer || size <= end - start || start + size > bytes.length) continue;
		// The data has the word "endstream" in it, so it goes on after what was found.
		if (matches(bytes, skipSpace(bytes, start + size), ENDSTREAM)) {
			stream.contents = bytes.subarray(start, start + size);
			for (const set of [scan.cut, scan.short]) set.delete(stream);
			scan.wrongLengths.delete(ref);
		}
	}
}

/** The entry that says how a file is locked, for files that lost what pointed to it. */
function findLock({ objects, context }: Scan): PDFDict | undefined {
	for (const [ref, { object }] of objects) if (object instanceof PDFDict && object.get(n('Filter')) === n('Standard') && ['O', 'U', 'R'].every((key) => object.has(n(key)))) return context.obj({ Encrypt: ref });
	return undefined;
}

/** Compressed data always starts in the same way. If none of it does, the file is locked and what says how is gone. */
function isScrambled({ objects }: Scan): boolean {
	let streams = 0;
	for (const { object } of objects.values()) {
		if (!(object instanceof PDFRawStream) || object.contents.length < 16 || object.dict.get(PDFName.Type) === n('XRef') || filtersOf(object.dict)[0] !== 'FlateDecode') continue;
		const [first = 0, second = 0] = object.contents;
		if ((first & 15) === 8 && (first * 256 + second) % 31 === 0) return false;
		streams++;
	}
	return streams >= 3;
}

// ── The file's index ───────────────────────────────────────────────────────

/** Where the index should start, from the end of the file. -1 when that doesn't cover all of its objects. */
function indexOffset(bytes: Uint8Array, scan: Scan): number {
	let at = -1;
	for (let i = find(bytes, STARTXREF, Math.max(0, bytes.length - 2048)); i >= 0; i = find(bytes, STARTXREF, i + 9)) at = i;
	const from = at < 0 ? bytes.length : skipSpace(bytes, at + 9);
	let end = from;
	while (isDigit(bytes[end])) end++;
	// Changes are added at the end with an index of their own. Without it, readers show the version before them.
	if (end === from || [...scan.starts.keys()].some((start) => start > at)) return -1;
	return Number(String.fromCharCode(...bytes.subarray(from, Math.min(end, from + 16))));
}

/**
 * True when a reader that trusts the index finds every object where it says. `offset` is how far into the file
 * the PDF starts, which some readers count from.
 */
function indexWorks(bytes: Uint8Array, offset: number, scan: Scan, root: PDFRef): boolean {
	const listed = new Set<number>();
	const wrong = new Set<number>();
	const freed = new Set<number>();
	const seen = new Set<number>();
	let i = 0;

	const integer = () => {
		i = skipSpace(bytes, i);
		const from = i;
		while (isDigit(bytes[i])) i++;
		return i > from && i - from < 16 ? Number(String.fromCharCode(...bytes.subarray(from, i))) : -1;
	};
	const objectAt = (position: number, num: number) =>
		[position + offset, position].some((place) => scan.starts.get(skipSpace(bytes, place)) === num);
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
					rows.push({ num: from + k, place, kind: kind === 0x6e && place ? 1 : 0 });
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
			const decoded = decodeStream(stream);
			if (!(widths instanceof PDFArray) || !decoded?.whole) return false;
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
					rows.push({ num, place, kind: kind === 1 && !place ? 0 : kind });
				}
			}
		}
		if (!dict) return false;
		// Files for old and new readers hide compressed objects from the old: the second index comes first.
		const hybrid = numberIn(dict, 'XRefStm');
		if (hybrid !== undefined && !section(hybrid)) return false;
		for (const { num, place, kind } of rows) {
			// Sections go from new to old: what a newer one says about an object stands.
			if (listed.has(num) || freed.has(num)) continue;
			if (!kind) freed.add(num);
			else {
				listed.add(num);
				if (kind === 2 ? !(scan.context.lookup(PDFRef.of(place, 0)) instanceof PDFStream) : !objectAt(place, num)) wrong.add(num);
			}
		}
		const previous = numberIn(dict, 'Prev');
		return previous === undefined || section(previous);
	}

	if (!section(indexOffset(bytes, scan))) return false;
	// Only what the document uses matters. An object the index leaves out is missing to a reader, unless it was
	// deleted on purpose, which no document does to its own pages.
	const deleted: PDFRef[] = [];
	for (const ref of reachable(scan.context, [root])) {
		if (wrong.has(ref.objectNumber)) return false;
		const object = scan.context.lookup(ref);
		if (listed.has(ref.objectNumber) || !object) continue;
		if (!freed.has(ref.objectNumber) || (object instanceof PDFDict && (typeOf(object) || object.has(n('Pages'))))) return false;
		deleted.push(ref);
	}
	for (const ref of deleted) {
		scan.context.delete(ref);
		scan.objects.delete(ref);
	}
	return true;
}

/** Everything the document still refers to. */
function reachable(context: PDFContext, from: (PDFObject | undefined)[]): Set<PDFRef> {
	const refs = new Set<PDFRef>();
	const seen = new Set<PDFObject>();
	const queue = from.filter((item) => item !== undefined);
	while (queue.length) {
		let item: PDFObject | undefined = queue.pop();
		if (item instanceof PDFRef) {
			if (refs.has(item)) continue;
			refs.add(item);
			item = context.lookup(item);
		}
		if (item instanceof PDFStream) item = item.dict;
		if (!item || seen.has(item)) continue;
		if (!(item instanceof PDFArray || item instanceof PDFDict)) continue;
		seen.add(item);
		for (const value of item instanceof PDFArray ? item.asArray() : item.values()) queue.push(value);
	}
	return refs;
}

// ── The page list ──────────────────────────────────────────────────────────

const typeOf = (dict: PDFDict) => {
	const type = dict.lookup(PDFName.Type);
	if (type === PDFName.Page || type === n('Pages')) return type;
	if (dict.lookup(n('Kids')) instanceof PDFArray) return n('Pages');
	return dict.has(PDFName.MediaBox) || dict.has(PDFName.Contents) ? PDFName.Page : undefined;
};

interface PageList {
	pages: PDFRef[];
	listed: number | null;
	/** The list is damaged and has to be written again. */
	broken: boolean;
	/** Pages that nothing pointed to any more. */
	found: number;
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
	let found = 0;

	function walk(item: PDFObject | undefined, depth: number): PDFRef[] {
		// Pages have to be objects of their own, but some files write them inside the list.
		const ref = item instanceof PDFDict ? context.register(item) : item;
		if (item instanceof PDFDict) broken = true;
		const known = ref instanceof PDFRef ? context.lookup(ref) : undefined;
		const repeated = ref instanceof PDFRef && visited.has(ref);
		if (repeated && known instanceof PDFDict && typeOf(known) === PDFName.Page) return [ref];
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
			found += pages.length;
			return pages;
		}
		const type = typeOf(known);
		if (type && known.get(PDFName.Type) !== type) known.set(PDFName.Type, type);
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
	const pages = root ? walk(root, 0) : [];
	let listed = countIn(context.lookup(root));
	if (!pages.length || (listed !== null && listed !== pages.length)) broken = true;
	if (!broken) return { pages, listed, broken, found };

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
		// The top of the list, when only what pointed to it was lost.
		if (listed === null && !node.has(PDFName.Parent)) listed = countIn(node);
		const lost = walk(ref, 0);
		if (lost.length) groups.push({ place: Math.min(...lost.map(place)), pages: lost });
	}
	for (const ref of leaves) {
		if (visited.has(ref)) continue;
		visited.add(ref);
		groups.push({ place: place(ref), pages: [ref] });
	}
	const missing = listed === null ? Infinity : listed - pages.length;
	const extra = groups.sort((a, b) => a.place - b.place).flatMap((group) => group.pages);
	// A complete list with leftovers beside it: the leftovers are deleted pages, not lost ones.
	if (missing > 0 && extra.length) {
		if (root) found += extra.length;
		for (const page of extra) pages.push(page);
	}
	return { pages, listed, broken, found };
}

const INHERITED = ['Resources', 'MediaBox', 'CropBox', 'Rotate'].map(n);

/** A setting of the page itself or of its place in the list, which may be damaged. */
function inherited(context: PDFContext, page: PDFDict, key: PDFName): PDFObject | undefined {
	let node: PDFObject | undefined = page;
	for (let depth = 0; node instanceof PDFDict && depth < 64; depth++) {
		const value = node.get(key);
		const object = context.lookup(value);
		if (value && object !== undefined && object !== PDFNull) return value;
		node = node.lookup(PDFName.Parent);
	}
	return undefined;
}

/** One flat list, with the settings each page used to take from its place in the old one. */
function writePageList(scan: Scan, catalog: PDFDict, pages: PDFRef[]): number {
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
	let guessed = 0;
	for (const [i, ref] of pages.entries()) {
		const page = context.lookup(ref, PDFDict);
		for (const [k, key] of INHERITED.entries()) {
			const value = settings[i]![k];
			if (value) page.set(key, value);
			else if (key === PDFName.MediaBox) {
				page.set(key, usual);
				guessed++;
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
	/** Form fields, links and notes, which aren't part of the page's content. */
	annots: Set<unknown>;
	/** Those that are still there but can't be drawn as they were. */
	looks: Set<unknown>;
}

const nothing = (): Losses => ({ pictures: new Set(), cutPictures: new Set(), fonts: new Set(), content: false, annots: new Set(), looks: new Set() });

class PageChecker {
	/** Whether the data of each stream is all there. */
	private readonly states = new Map<PDFObject, boolean>();
	/** Fonts, pictures, colours…, with everything they consist of. */
	private readonly groups = new Map<PDFObject, { whole: boolean; streams: PDFStream[] }>();
	/** Drawings that were damaged. They are closed properly the first time, so it doesn't show after that. */
	private readonly mended = new Set<PDFObject>();
	/** Data with a checksum or a length to compare: whether it fits. */
	private readonly sums = new Map<PDFObject, boolean>();
	/** What doesn't fit on the page being checked. */
	private doubts = new Set<PDFObject>();
	/** Streams that pages use. */
	private readonly seen = new Set<PDFObject>();
	/** What is missing and was reported. */
	private readonly named = new Set<PDFObject>();
	private readonly files = new Map<PDFObject, boolean>();
	private readonly numbers: Set<number>;
	/** The pages whose data doesn't fit. */
	readonly doubtful = new Set<number>();
	/** Pictures that can only be checked by looking at them. */
	readonly unchecked = new Set<PDFObject>();

	/** `intact`: the file's index and page list are fine, so whatever it leaves out was left out on purpose. */
	constructor(
		private readonly scan: Scan,
		private readonly intact: boolean
	) {
		this.numbers = new Set([...scan.objects.keys()].map((ref) => ref.objectNumber));
	}

	/** Some programs write wrong checksums or lengths throughout. That is their mistake, not damage. */
	get sloppy(): boolean {
		const wrong = [...this.sums.values()].filter((fits) => !fits).length;
		return this.sums.size > 3 && wrong > this.sums.size / 2;
	}

	/** Remembers whether data fits its checksum. Pages share fonts and pictures, so it counts for each of them. */
	private compare(source: PDFObject, decoded?: Decoded | null) {
		if (decoded?.whole && decoded.sound !== undefined && !this.sums.has(source)) this.sums.set(source, decoded.sound);
		if (this.sums.get(source) === false) this.doubts.add(source);
	}

	private decode(stream: PDFStream): Decoded | null {
		this.seen.add(stream);
		const decoded = decodeStream(stream, !this.sums.has(stream));
		this.compare(stream, decoded);
		return decoded;
	}

	/** Whether something was lost, rather than deleted or never there. */
	private lost(item: PDFObject | undefined): boolean {
		if (!(item instanceof PDFRef) || this.scan.context.lookup(item) !== undefined) return false;
		// Its number was used again for something else, so this was deleted.
		if (this.numbers.has(item.objectNumber) || (this.intact && !this.scan.damaged.has(item))) return false;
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
		const { cut, short, context } = this.scan;
		const decoded = unfilter(stream, true);
		const { bytes, rest } = decoded;
		let whole = (decoded.whole || !!decoded.large) && !cut.has(stream);
		if (decoded.large) this.unchecked.add(stream);
		else if (rest) {
			const state = rest === 'DCTDecode' ? checkJpeg(bytes) : 'unknown';
			if (state === 'damaged' || (state === 'unknown' && short.has(stream))) whole = false;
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
				stream.contents = context.flateStream(filled).contents;
				dict.set(n('Filter'), n('FlateDecode'));
				dict.delete(n('DecodeParms'));
			}
		}
		// Without a checksum there is only its length to go by. Those of colour profiles are often wrong, and harmless.
		const profile = bytes[36] === 0x61 && bytes[37] === 0x63 && bytes[38] === 0x73 && bytes[39] === 0x70;
		const fits = profile ? undefined : (decoded.sound ?? (rest || !filtersOf(dict).length ? !short.has(stream) : undefined));
		if (whole && fits !== undefined) this.sums.set(stream, fits);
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
				else if (this.lost(ref)) group.whole = false;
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
			this.lost(resources?.get(n(kind)));
			const group = resources?.lookup(n(kind));
			for (const name of names) {
				const entry = group instanceof PDFDict ? group.get(n(name.slice(1))) : undefined;
				const object = this.scan.context.lookup(entry);
				const id = entry ?? name;
				const lost = this.lost(entry);
				if (kind === 'Font') {
					if (!(object instanceof PDFDict) || !this.complete(object)) out.fonts.add(id);
				} else if (kind !== 'XObject') {
					// Colours, patterns and settings. Many have names of their own that aren't in the resources.
					if (lost || (object && object !== PDFNull && !this.complete(object))) out.content = true;
				} else if (!(object instanceof PDFStream)) out.pictures.add(id);
				else if (object.dict.lookup(n('Subtype')) === n('Image')) {
					if (!this.complete(object)) out.cutPictures.add(id);
				} else this.drawing(object, resources, out, depth, forms);
			}
		}
	}

	/** A drawing used by a page, a field or a note, and everything in it. */
	private drawing(form: PDFStream, outer: PDFDict | undefined, out: Losses, depth: number, forms: Set<PDFObject>) {
		if (forms.has(form) || depth >= 16) return;
		forms.add(form);
		const content = this.decode(form);
		if (this.mended.has(form)) out.content = true;
		else if (!content?.whole || this.scan.cut.has(form)) {
			out.content = true;
			this.mended.add(form);
			this.mend(form, content?.bytes);
		}
		const own = form.dict.lookup(PDFName.Resources);
		if (content) this.losses(content.bytes, own instanceof PDFDict ? own : outer, out, depth + 1, forms);
	}

	/** Fields, links and notes that are gone, or whose drawing is. */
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
			if (inner.content || [reference, ...states].some((part) => this.lost(part))) out.looks.add(annot);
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
		const declared = page.get(PDFName.Contents);
		const contents = context.lookup(declared);
		this.doubts = new Set();
		const read = joinContents(contents === PDFNull ? undefined : contents, true);
		this.compare(contents ?? page, read);
		for (const item of [declared, ...(contents instanceof PDFArray ? contents.asArray() : []), page.get(PDFName.Resources)]) this.lost(item);
		const out = nothing();
		let cut = false;
		for (const stream of contentStreams(contents)) {
			if (!stream) continue;
			this.seen.add(stream);
			cut ||= this.scan.cut.has(stream);
			if (!filtersOf(stream.dict).length) this.sums.set(stream, !this.scan.short.has(stream));
			this.compare(stream);
		}
		const incomplete = !!declared && (!contents || read.missing > 0 || !read.whole || cut);
		// What says which content and pictures belong to the page.
		const damaged = this.scan.damaged.has(ref);
		// Not a dictionary: whatever the page names from it is missing.
		const resources = context.lookup(inherited(context, page, PDFName.Resources));
		this.losses(read.bytes, resources instanceof PDFDict ? resources : undefined, out, 0, new Set());
		this.annotations(page, out);
		if (this.doubts.size) this.doubtful.add(index);
		let drawn = false;
		readContent(read.bytes, (op) => (drawn ||= PAINTS.has(op.name)));
		if (incomplete) page.set(PDFName.Contents, context.register(context.flateStream(closeContent(read.bytes))));
		if ((incomplete && !drawn) || (damaged && !declared && !page.has(PDFName.Annots))) return { state: 'blank', notes: [uiLabel('Everything on this page is gone. It is blank in the copy.')] };
		const notes: UiMessage[] = [];
		if (damaged) notes.push(uiLabel('The entry that lists what is on this page is damaged, so something may be missing.'));
		if (incomplete || out.content) notes.push(uiLabel('Part of the page is missing: its content is damaged or stops early.'));
		if (out.pictures.size) notes.push(phrase('{count} picture(s) or drawing(s) are missing.', { count: out.pictures.size }));
		if (out.cutPictures.size) notes.push(phrase('{count} picture(s) are incomplete.', { count: out.cutPictures.size }));
		if (out.fonts.size) notes.push(phrase('{count} font(s) are missing or damaged, so some text may look wrong or not show.', { count: out.fonts.size }));
		if (out.annots.size) notes.push(phrase('{count} form field(s), link(s) or note(s) are missing.', { count: out.annots.size }));
		if (out.looks.size) notes.push(phrase('{count} form field(s) or note(s) may not show properly.', { count: out.looks.size }));
		return { state: notes.length ? 'partial' : 'whole', notes };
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
				if (this.lost(entry) || (stream instanceof PDFStream && (!this.whole(stream) || (this.sums.get(stream) === false && !this.sloppy)))) whole = false;
			}
		}
		this.files.set(key, whole);
	}

	/** What is gone or damaged apart from the pages, once those were checked. */
	document(root: PDFDict): UiMessage[] {
		const { context } = this.scan;
		const seen = new Set<PDFObject>();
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
			if (this.lost(item)) bookmarks = true;
			const node = context.lookup(item);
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
			if (!this.lost(field)) continue;
			(fields as PDFArray).remove(i);
			if (!known) others++;
		}
		const doubtful: PDFObject[] = [];
		for (const ref of reachable(context, [root])) {
			const object = context.lookup(ref);
			if (object instanceof PDFStream && !this.seen.has(object)) {
				if (!this.whole(object)) others++;
				else if (this.sums.get(object) === false) doubtful.push(object);
			} else if (!this.named.has(ref) && this.lost(ref)) others++;
		}
		if (!this.sloppy) others += doubtful.length;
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
	if (!locked && isScrambled(scan))
		throw new ToolError('This PDF is locked, and the part needed to unlock it is gone.', 'Without that part, not even the password opens it. Look for another copy in your email, a backup or the app that made it.');
	await progress(0.2, 'Reading the document’s structure…');
	if (locked) {
		for (const [ref, { object }] of scan.objects) scan.context.assign(ref, object);
		scan.context = await decrypt(bytes, scan, locked, name, password);
		const before = scan.objects;
		scan.objects = new Map(scan.context.enumerateIndirectObjects().map(([ref, object]) => [ref, { object, place: before.get(ref)?.place ?? 0 }]));
		for (const [ref, { object }] of before) {
			const unlocked = scan.context.lookup(ref);
			for (const set of [scan.cut, scan.short]) if (set.has(object) && unlocked) set.add(unlocked);
		}
	} else unpackContainers(scan);
	measure(bytes, scan);
	const { context } = scan;

	const isCatalog = (item: PDFObject | undefined): item is PDFDict => item instanceof PDFDict && (item.lookup(PDFName.Type) === n('Catalog') || item.has(n('Pages')));
	const named = trailers.map((dict) => dict.get(n('Root'))).findLast((item) => isCatalog(context.lookup(item)));
	const trailerWorks = named instanceof PDFRef;
	let rootRef = named instanceof PDFDict ? context.register(named) : (named as PDFRef | undefined);
	rootRef ??= [...scan.objects].sort(([, a], [, b]) => a.place - b.place).findLast(([, { object }]) => isCatalog(object))?.[0];

	const notes: UiMessage[] = [];
	const offset = Math.max(0, header);
	const indexed =
		trailerWorks &&
		(encrypted
			? // Locked files name compressed objects in a locked form, so only the start of the index is checked.
				[indexOffset(bytes, scan) + offset, indexOffset(bytes, scan)].map((p) => skipSpace(bytes, Math.max(0, p))).some((p) => matches(bytes, p, XREF) || scan.indexes.has(p))
			: indexWorks(bytes, offset, scan, rootRef!));
	await progress(0.4, 'Checking the page list…');
	const catalog = rootRef ? context.lookup(rootRef, PDFDict) : undefined;
	const list = listPages(scan, catalog?.get(n('Pages')));
	if (!list.pages.length)
		throw new ToolError('This PDF is beyond repair.', 'None of its pages survived: only loose parts such as fonts or settings are left. Look for another copy in your email, a backup or the app that made it.');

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
	const guessed = list.broken ? writePageList(scan, root, list.pages) : 0;

	const checker = new PageChecker(scan, indexed && !list.broken);
	const pages: PageCheck[] = [];
	for (const [i, ref] of list.pages.entries()) {
		if (i % 8 === 0) await progress(0.45 + (0.4 * i) / list.pages.length, phrase('Checking page {index} of {count}…', { index: i + 1, count: list.pages.length }));
		pages.push(checker.check(context.lookup(ref, PDFDict), i, ref));
	}
	const unchecked = checker.unchecked.size;
	await progress(0.86, 'Checking the rest of the document…');
	const losses = checker.document(root);
	if (!checker.sloppy)
		for (const i of checker.doubtful) {
			const page = pages[i]!;
			page.notes.push(uiLabel('Some of its data doesn’t fit the size or checksum stored with it, so details on this page may be wrong. Compare it with another copy if you can.'));
			if (page.state === 'whole') page.state = 'doubtful';
		}

	if (header < 0) notes.push(uiLabel('The PDF header was missing. A new one was written.'));
	else if (header > 0) notes.push(phrase('{count} stray bytes in front of the PDF were removed.', { count: header }));
	if (!indexed) notes.push(uiLabel('The index that tells readers where everything is was missing or wrong. A new one was written.'));
	// Broken leftovers that nothing uses are no loss.
	const used = reachable(context, [rootRef]);
	if (indexed && !list.broken && [...used].some((ref) => scan.cut.has(context.lookup(ref)!))) notes.push(uiLabel('Some data had no proper end.'));
	const damaged = [...scan.damaged].filter((ref) => used.has(ref)).length;
	const lengths = [...scan.wrongLengths].filter((ref) => used.has(ref)).length;
	if (damaged) notes.push(phrase('{count} object(s) could not be read, or only in part.', { count: damaged }));
	if (lengths) notes.push(phrase('{count} block(s) of data had the wrong length. It was corrected.', { count: lengths }));
	if (!catalog) notes.push(uiLabel('The document’s main entry was lost and written again. Attachments, layers and viewing settings are gone.'));
	if (list.broken) notes.push(uiLabel('The page list was damaged and was written again.'));
	if (list.found) notes.push(phrase('{count} page(s) were no longer in the page list and were added back. Check that they belong and are in the right order.', { count: list.found }));
	if (guessed) notes.push(phrase('The size of {count} page(s) was lost, so a likely size was used.', { count: guessed }));
	const structural = notes.length > 0;
	const damagedPages = pages.some((page) => page.state !== 'whole');

	await progress(0.88, 'Writing a clean copy…');
	if ((structural || damagedPages || losses.length) && mayBeSigned({ context, catalog: root })) notes.push(uiLabel('Digital signatures don’t stay valid in a repaired copy. Keep the original too.'));
	if (encrypted) notes.push(uiLabel('The copy has no password or restrictions. Protect it again if you need to.'));

	// Keep only what the document uses: no old versions, containers or fragments.
	const info = trailers.map((dict) => dict.get(n('Info'))).findLast((ref) => ref instanceof PDFRef && context.lookup(ref) instanceof PDFDict);
	const keep = reachable(context, [rootRef, info]);
	for (const [ref] of context.enumerateIndirectObjects()) if (!keep.has(ref)) context.delete(ref);
	const id = trailers.map((dict) => context.lookup(dict.get(n('ID')))).findLast((item) => item instanceof PDFArray && item.asArray().every((part) => part instanceof PDFHexString || part instanceof PDFString));
	context.trailerInfo = { Root: rootRef, Info: info, ID: id };
	const out = await PDFWriter.forContext(context, 200).serializeToBuffer();
	const reopened = await PDFDocument.load(out, { updateMetadata: false });
	if (reopened.getPageCount() !== pages.length) throw new ToolError('The repaired copy didn’t open again, so it wasn’t saved.', 'This file is damaged in a way Tiffin can’t repair yet.');
	await progress(1, 'Done');
	return {
		bytes: out,
		report: { outcome: structural ? 'repaired' : damagedPages || losses.length ? 'content' : 'healthy', listed: list.listed, pages, notes, losses, unchecked, decrypted: encrypted }
	};
}
