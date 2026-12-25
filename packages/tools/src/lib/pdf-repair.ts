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
import { closeContent, contentStreams, decodeStream, filtersOf, isWhite, joinBytes, joinContents, parseObject, readContent, skipNested, skipSpace, type Decoded } from './pdf-content';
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
	/** 'content': the file opens, but parts of its pages are gone or may be wrong, and can't be brought back. */
	outcome: 'healthy' | 'content' | 'repaired';
	/** How many pages the file says it has, when that is still readable. */
	listed: number | null;
	/** One entry per page of the copy, in order. */
	pages: PageCheck[];
	/** What was wrong with the file as a whole and what was done about it. */
	notes: UiMessage[];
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
	/** The original bytes of each readable object, for files that must be decrypted. */
	spans: Map<PDFRef, [number, number]>;
}

const parse = (bytes: Uint8Array, from: number, to: number, context: PDFContext) => parseObject(bytes.subarray(from, to), context);

/** The entries of a dictionary that can still be read, up to `to`, skipping whatever makes no sense. */
function readEntries(bytes: Uint8Array, from: number, to: number, context: PDFContext): PDFDict {
	const entries = new Map<PDFName, PDFObject>();
	let i = from + 2;
	const wordEnd = (at: number) => {
		while (at < to && !isWhite(bytes[at]) && !'()<>[]{}/%'.includes(String.fromCharCode(bytes[at]!))) at++;
		return at;
	};
	while ((i = skipSpace(bytes, i)) < to) {
		if (bytes[i] !== 0x2f) {
			i++;
			continue;
		}
		const end = wordEnd(i + 1);
		const value = skipSpace(bytes, end);
		try {
			const key = parse(bytes, i, end, context);
			const item = parse(bytes, value, to, context);
			if (key instanceof PDFName && item !== PDFNull) entries.set(key, item);
			const nested = bytes[value] === 0x5b || (bytes[value] === 0x3c && bytes[value + 1] === 0x3c) ? skipNested(bytes, value) : -1;
			i = item instanceof PDFRef ? bytes.indexOf(0x52, value) + 1 : nested > 0 ? nested : Math.max(value + 1, wordEnd(value + 1));
		} catch {
			i = end;
		}
	}
	const type = entries.get(PDFName.Type);
	return type === PDFName.Page ? PDFPageLeaf.fromMapWithContext(entries, context) : PDFDict.fromMapWithContext(entries, context);
}

function scanObjects(bytes: Uint8Array): Scan {
	const context = PDFContext.create();
	const heads = objectHeads(bytes);
	const scan: Scan = { context, objects: new Map(), first: new Map(), starts: new Map(), indexes: new Map(), trailers: [], cut: new Set(), damaged: new Set(), wrongLengths: new Set(), spans: new Map() };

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

	/** Where the data ends, and where to go on reading. */
	function dataEnd(start: number, length: PDFObject | undefined): { end: number; after: number; cut?: boolean; wrong?: boolean } {
		const size = length instanceof PDFRef ? integer(length.objectNumber) : length instanceof PDFNumber ? length.asNumber() : undefined;
		if (size !== undefined && size >= 0 && start + size <= bytes.length) {
			let at = start + size;
			while (isWhite(bytes[at]) && at < start + size + 4) at++;
			if (matches(bytes, at, ENDSTREAM)) return { end: start + size, after: at + 9 };
		}
		const end = find(bytes, ENDSTREAM, start);
		let head = next;
		while (head < heads.length && heads[head]!.start <= start) head++;
		const following = heads[head]?.start ?? -1;
		// Another object begins first, so this one's ending was destroyed.
		if (following >= 0 && (end < 0 || following < end)) return { end: following, after: following, cut: true };
		if (end < 0) return { end: bytes.length, after: bytes.length, cut: true };
		const line = bytes[end - 1] === 10 && bytes[end - 2] === 13 ? 2 : bytes[end - 1] === 10 || bytes[end - 1] === 13 ? 1 : 0;
		return { end: Math.max(start, end - line), after: end + 9, wrong: true };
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
				let close = skipNested(bytes, from);
				let dict: PDFObject | undefined;
				if (close > 0 && close <= limit) {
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
					const { end, after, cut, wrong } = dataEnd(at, (object as PDFDict).get(PDFName.Length));
					const stream = PDFRawStream.of(object as PDFDict, bytes.subarray(at, end));
					if (cut) scan.cut.add(stream);
					if (wrong) scan.wrongLengths.add(ref);
					if ((object as PDFDict).get(PDFName.Type) === n('XRef')) scan.indexes.set(head.start, stream);
					object = stream;
					cursor = after;
				}
			} else {
				// "12 0 obj endobj" is an empty object, which counts as null.
				object = matches(bytes, from, ENDOBJ) ? PDFNull : parse(bytes, from, limit, context);
				const end = find(bytes, ENDOBJ, from, limit);
				cursor = end < 0 ? limit : end;
			}
			scan.objects.set(ref, { object, place: head.start });
			scan.spans.set(ref, [head.start, cursor]);
		} catch {
			scan.damaged.add(ref);
		}
	}
	trailersUpTo(bytes.length);
	return scan;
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
	for (const [ref, { object }] of scan.objects) scan.context.assign(ref, object);
}

// ── The file's index ───────────────────────────────────────────────────────

/** Where the index should start, from the end of the file. */
function indexOffset(bytes: Uint8Array): number {
	let at = -1;
	for (let i = find(bytes, STARTXREF, Math.max(0, bytes.length - 2048)); i >= 0; i = find(bytes, STARTXREF, i + 9)) at = i;
	const from = at < 0 ? bytes.length : skipSpace(bytes, at + 9);
	let end = from;
	while (isDigit(bytes[end])) end++;
	return end > from ? Number(String.fromCharCode(...bytes.subarray(from, Math.min(end, from + 16)))) : -1;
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

	if (!section(indexOffset(bytes))) return false;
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

/** Whether a JPEG has its parts in order up to the picture data. The data itself is only decoded by readers. */
function startsLikeJpeg(bytes: Uint8Array): boolean {
	let at = bytes.indexOf(0xff);
	if (at < 0 || at > 16 || bytes[at + 1] !== 0xd8) return false;
	at += 2;
	for (let size = false; at + 4 < bytes.length; ) {
		if (bytes[at] !== 0xff) return false;
		const kind = bytes[at + 1]!;
		if (kind === 0xff) {
			at++;
			continue;
		}
		if (kind === 0xda) return size;
		if (kind >= 0xc0 && kind <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(kind)) size = true;
		at += 2 + bytes[at + 2]! * 256 + bytes[at + 3]!;
	}
	return false;
}

class PageChecker {
	private readonly pictures = new Map<PDFObject, boolean>();
	private readonly fonts = new Map<PDFObject, { whole: boolean; files: PDFStream[] }>();
	/** Drawings that were damaged. They are closed properly the first time, so it doesn't show after that. */
	private readonly mended = new Set<PDFObject>();
	/** Data with a checksum: whether it fits. */
	private readonly sums = new Map<PDFObject, boolean>();
	/** What doesn't fit its checksum on the page being checked. */
	private doubts = new Set<PDFObject>();
	/** The pages whose data doesn't fit. */
	readonly doubtful = new Set<number>();

	/** `intact`: the file's index and page list are fine, so whatever it leaves out was left out on purpose. */
	constructor(
		private readonly scan: Scan,
		private readonly intact: boolean
	) {}

	/** Some programs write wrong checksums throughout. That is their mistake, not damage. */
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
		const decoded = decodeStream(stream, !this.sums.has(stream));
		this.compare(stream, decoded);
		return decoded;
	}

	/** Whether something the page points to was lost, rather than deleted or never there. */
	private lost(item: PDFObject | undefined): boolean {
		return item instanceof PDFRef && this.scan.context.lookup(item) === undefined && (!this.intact || this.scan.damaged.has(item));
	}

	/** False when part of the picture is gone. What is left is completed so that every reader shows it. */
	private picture(stream: PDFStream): boolean {
		const known = this.pictures.get(stream);
		if (known !== undefined) {
			this.compare(stream);
			return known;
		}
		let whole = !this.scan.cut.has(stream);
		const decoded = this.decode(stream);
		if (!decoded && filtersOf(stream.dict).join() === 'DCTDecode') whole &&= startsLikeJpeg(stream.getContents());
		if (decoded) {
			const size = imageBytes(stream.dict);
			const wanted = size && size.row * size.height;
			whole = decoded.whole && !(wanted && decoded.bytes.length < wanted);
			if (!whole && wanted && wanted < 200_000_000 && stream instanceof PDFRawStream) {
				const filled = new Uint8Array(wanted).fill(255);
				filled.set(decoded.bytes.subarray(0, wanted));
				const packed = this.scan.context.flateStream(filled);
				stream.contents = packed.contents;
				stream.dict.set(n('Filter'), n('FlateDecode'));
				stream.dict.delete(n('DecodeParms'));
			}
		}
		this.pictures.set(stream, whole);
		return whole;
	}

	private font(font: PDFDict): boolean {
		const known = this.fonts.get(font);
		if (known) {
			for (const file of known.files) this.compare(file);
			return known.whole;
		}
		const descendants = font.lookup(n('DescendantFonts'));
		const inner = descendants instanceof PDFArray ? descendants.lookup(0) : font;
		const reference = inner instanceof PDFDict ? inner.get(n('FontDescriptor')) : undefined;
		const descriptor = this.scan.context.lookup(reference);
		const files: PDFStream[] = [];
		let whole = inner instanceof PDFDict && !(reference && !(descriptor instanceof PDFDict));
		if (descriptor instanceof PDFDict) {
			for (const key of ['FontFile', 'FontFile2', 'FontFile3']) {
				if (!descriptor.has(n(key))) continue;
				const file = descriptor.lookup(n(key));
				if (file instanceof PDFStream) files.push(file);
				whole &&= file instanceof PDFStream && !this.scan.cut.has(file) && this.decode(file)?.whole !== false;
			}
		}
		this.fonts.set(font, { whole, files });
		return whole;
	}

	/** Content that names something its resources no longer have has lost it. */
	private losses(bytes: Uint8Array, resources: PDFDict | undefined, out: Losses, depth: number, forms: Set<PDFObject>) {
		const used = { Font: new Set<string>(), XObject: new Set<string>() };
		readContent(bytes, (op) => {
			const name = op.args.find((arg) => typeof arg === 'string');
			if (!name) return;
			if (op.name === 'Tf') used.Font.add(name);
			else if (op.name === 'Do') used.XObject.add(name);
		});
		const lookup = (kind: 'Font' | 'XObject', name: string) => {
			const group = resources?.lookup(n(kind));
			const entry = group instanceof PDFDict ? group.get(n(name.slice(1))) : undefined;
			return { object: this.scan.context.lookup(entry), id: entry ?? name };
		};
		for (const name of used.Font) {
			const { object, id } = lookup('Font', name);
			if (!(object instanceof PDFDict) || !this.font(object)) out.fonts.add(id);
		}
		for (const name of used.XObject) {
			const { object, id } = lookup('XObject', name);
			if (!(object instanceof PDFStream)) out.pictures.add(id);
			else if (object.dict.lookup(n('Subtype')) === n('Image')) {
				if (!this.picture(object)) out.cutPictures.add(id);
			} else this.drawing(object, resources, out, depth, forms);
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

	check(page: PDFDict, index: number): PageCheck {
		const { context } = this.scan;
		const declared = page.get(PDFName.Contents);
		const contents = context.lookup(declared);
		this.doubts = new Set();
		const read = joinContents(contents === PDFNull ? undefined : contents, true);
		this.compare(contents ?? page, read);
		const out = nothing();
		const cut = contentStreams(contents).some((stream) => stream && this.scan.cut.has(stream));
		const incomplete = !!declared && (!contents || read.missing > 0 || !read.whole || cut);
		// Not a dictionary: whatever the page names from it is missing.
		const resources = context.lookup(inherited(context, page, PDFName.Resources));
		this.losses(read.bytes, resources instanceof PDFDict ? resources : undefined, out, 0, new Set());
		this.annotations(page, out);
		if (this.doubts.size) this.doubtful.add(index);
		let drawn = false;
		readContent(read.bytes, (op) => (drawn ||= PAINTS.has(op.name)));
		if (incomplete) page.set(PDFName.Contents, context.register(context.flateStream(closeContent(read.bytes))));
		if (incomplete && !drawn) return { state: 'blank', notes: [uiLabel('Everything on this page is gone. It is blank in the copy.')] };
		const notes: UiMessage[] = [];
		if (incomplete || out.content) notes.push(uiLabel('Part of the page is missing: its content is damaged or stops early.'));
		if (out.pictures.size) notes.push(phrase('{count} picture(s) or drawing(s) are missing.', { count: out.pictures.size }));
		if (out.cutPictures.size) notes.push(phrase('{count} picture(s) are incomplete.', { count: out.cutPictures.size }));
		if (out.fonts.size) notes.push(phrase('{count} font(s) are missing or damaged, so some text may look wrong or not show.', { count: out.fonts.size }));
		if (out.annots.size) notes.push(phrase('{count} form field(s), link(s) or note(s) are missing.', { count: out.annots.size }));
		if (out.looks.size) notes.push(phrase('{count} form field(s) or note(s) may not show properly.', { count: out.looks.size }));
		return { state: notes.length ? 'partial' : 'whole', notes };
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
	const locked = trailers.findLast((dict) => {
		const encrypt = dict.get(n('Encrypt'));
		return encrypt instanceof PDFDict || (encrypt instanceof PDFRef && scan.objects.has(encrypt));
	});
	const encrypted = !!locked;
	await progress(0.2, 'Reading the document’s structure…');
	if (locked) {
		for (const [ref, { object }] of scan.objects) scan.context.assign(ref, object);
		scan.context = await decrypt(bytes, scan, locked, name, password);
		const before = scan.objects;
		scan.objects = new Map(scan.context.enumerateIndirectObjects().map(([ref, object]) => [ref, { object, place: before.get(ref)?.place ?? 0 }]));
		for (const [ref, { object }] of before) {
			const unlocked = scan.context.lookup(ref);
			if (scan.cut.has(object) && unlocked) scan.cut.add(unlocked);
		}
	} else unpackContainers(scan);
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
				[indexOffset(bytes) + offset, indexOffset(bytes)].map((p) => skipSpace(bytes, Math.max(0, p))).some((p) => matches(bytes, p, XREF) || scan.indexes.has(p))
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
		pages.push(checker.check(context.lookup(ref, PDFDict), i));
	}
	if (!checker.sloppy)
		for (const i of checker.doubtful) {
			const page = pages[i]!;
			page.notes.push(uiLabel('Some of its data doesn’t fit the checksum stored with it, so details on this page may be wrong. Compare it with another copy if you can.'));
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
	if ((structural || damagedPages) && mayBeSigned({ context, catalog: root })) notes.push(uiLabel('Digital signatures don’t stay valid in a repaired copy. Keep the original too.'));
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
		report: { outcome: structural ? 'repaired' : damagedPages ? 'content' : 'healthy', listed: list.listed, pages, notes, decrypted: encrypted }
	};
}
