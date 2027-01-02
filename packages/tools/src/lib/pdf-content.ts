/**
 * PDF streams and the operators inside page content. Operators come with their place in the stream, so a tool
 * can change the few it cares about and copy every other byte as it was.
 */
import { decodePDFRawStream, PDFArray, PDFDict, PDFName, PDFNumber, PDFObjectParser, PDFRawStream, PDFStream, type PDFContext, type PDFObject, type PDFPageLeaf, type PDFRef } from '@cantoo/pdf-lib';
import { inflateSync, Unzlib, unzlibSync, zlibSync } from 'fflate';
import { unpredict } from './pdf-pixels';

const n = PDFName.of;

export interface ContentOp {
	name: string;
	/** Numbers, and names with their slash. Anything else (strings, arrays, dictionaries) is null. */
	args: (number | string | null)[];
	/** Where the operands start and the operator ends. */
	start: number;
	end: number;
	/** BI only: the image's dictionary entries and its data. */
	image?: { dict: [number, number]; data: [number, number] };
}

const WHITE = new Uint8Array(256);
for (const c of [0, 9, 10, 12, 13, 32]) WHITE[c] = 1;
const DELIMITER = new Uint8Array(256);
for (const c of '()<>[]{}/%') DELIMITER[c.charCodeAt(0)] = 1;
export const isWhite = (byte: number | undefined) => byte !== undefined && WHITE[byte] === 1;

const regularAt = (bytes: Uint8Array, i: number) => i < bytes.length && !WHITE[bytes[i]!] && !DELIMITER[bytes[i]!];

/** Past white space and comments. */
export function skipSpace(bytes: Uint8Array, i: number): number {
	while (i < bytes.length) {
		if (WHITE[bytes[i]!]) i++;
		else if (bytes[i] === 0x25) while (i < bytes.length && bytes[i] !== 10 && bytes[i] !== 13) i++;
		else break;
	}
	return i;
}

/** Past a string and the brackets in it, or `to` when it never closes. */
function skipString(bytes: Uint8Array, i: number, to = bytes.length): number {
	let depth = 0;
	for (; i < to; i++) {
		const c = bytes[i];
		if (c === 0x5c) i++;
		else if (c === 0x28) depth++;
		else if (c === 0x29 && --depth === 0) return i + 1;
	}
	return to;
}

/** Past a string, an array or a dictionary and whatever is nested in it. -1 when it doesn't close before `to`. */
export function skipNested(bytes: Uint8Array, i: number, to = bytes.length): number {
	let depth = 0;
	while (i < to) {
		const c = bytes[i]!;
		if (c === 0x28) {
			i = skipString(bytes, i, to);
			if (!depth) return i < to || bytes[to - 1] === 0x29 ? i : -1;
			continue;
		}
		if (c === 0x25) {
			i = skipSpace(bytes, i);
			continue;
		}
		i++;
		if (c === 0x5b) depth++;
		else if (c === 0x5d) depth--;
		else if (c === 0x3c && bytes[i] === 0x3c) {
			i++;
			depth++;
		} else if (c === 0x3c) {
			// A hex string. Its end can touch the end of the dictionary: <feff>>>
			const end = bytes.indexOf(0x3e, i);
			if (end < 0 || end >= to) return -1;
			i = end + 1;
			if (!depth) return i;
			continue;
		} else if (c === 0x3e && bytes[i] === 0x3e) {
			i++;
			depth--;
		}
		if (depth <= 0) return i;
	}
	return -1;
}

/** One object from its source text. Throws when it is malformed. */
export function parseObject(bytes: Uint8Array, context: PDFContext): PDFObject {
	return PDFObjectParser.forBytes(bytes, context).parseObject();
}

const OPERATORS = new Set('b B b* B* BDC BI BMC BT BX c cm CS cs d d0 d1 Do DP EMC ET EX f F f* G g gs h i j J K k l m M MP n q Q re RG rg ri s S SC sc SCN scn sh T* Tc Td TD Tf Tj TJ TL Tm Tr Ts Tw Tz v w W W* y \' "'.split(' '));
/** Values in each pixel of an inline image. */
const VALUES: Record<string, number> = { '/G': 1, '/DeviceGray': 1, '/CalGray': 1, '/RGB': 3, '/DeviceRGB': 3, '/CMYK': 4, '/DeviceCMYK': 4 };

/**
 * Reads content operators in order. Damaged syntax is skipped, never thrown. False when it had to stop before the
 * end: at an image in the content that doesn't say where it ends.
 */
export function readContent(bytes: Uint8Array, visit: (op: ContentOp) => void): boolean {
	const length = bytes.length;
	let i = 0;
	let start = -1;
	let args: ContentOp['args'] = [];
	/** How much was read to find where images end. Each try can go through all that is left. */
	let ahead = 0;

	const regular = (at: number) => regularAt(bytes, at);
	const word = (from: number, to: number) => String.fromCharCode(...bytes.subarray(from, Math.min(to, from + 128)));

	function readName() {
		const from = i++;
		while (regular(i)) i++;
		const text = word(from, i);
		return text.includes('#') ? text.replace(/#([0-9a-f]{2})/gi, (_, hex: string) => String.fromCharCode(parseInt(hex, 16))) : text;
	}

	/** One operand at the cursor, or undefined for an operator. */
	function operand(): number | string | null | undefined {
		const c = bytes[i]!;
		if (c === 0x2f) return readName();
		if (c === 0x28) {
			i = skipString(bytes, i);
			return null;
		}
		if (c === 0x5b || (c === 0x3c && bytes[i + 1] === 0x3c)) {
			const end = skipNested(bytes, i);
			i = end < 0 ? length : end;
			return null;
		}
		if (c === 0x3c) {
			while (i < length && bytes[i++] !== 0x3e);
			return null;
		}
		if ((c >= 0x30 && c <= 0x39) || c === 0x2d || c === 0x2b || c === 0x2e) return number();
		if (c === 0x74 || c === 0x66 || c === 0x6e) {
			let end = i;
			while (regular(end)) end++;
			if (end - i >= 4 && /^(?:true|false|null)$/.test(word(i, end))) {
				i = end;
				return null;
			}
		}
		return undefined;
	}

	function number() {
		let sign = 1;
		while (bytes[i] === 0x2d || bytes[i] === 0x2b) if (bytes[i++] === 0x2d) sign = -1;
		let value = 0;
		let scale = 0;
		while (i < length) {
			const c = bytes[i]!;
			if (c >= 0x30 && c <= 0x39) {
				if (scale) value += (c - 0x30) * scale;
				else value = value * 10 + (c - 0x30);
				if (scale) scale /= 10;
			} else if (c === 0x2e && !scale) scale = 0.1;
			else break;
			i++;
		}
		// Digits stuck to letters or a second sign: readers use the number and ignore the rest.
		while (regular(i)) i++;
		return sign * value;
	}

	/** Whether drawing instructions follow. "EI" can also turn up inside an image's data. */
	function readsOn(from: number): boolean {
		const back = i;
		i = skipSpace(bytes, from);
		let count = 0;
		while (i < length && count < 40 && operand() !== undefined) {
			i = skipSpace(bytes, i);
			count++;
		}
		const at = i;
		while (regular(i)) i++;
		const fits = at < length ? OPERATORS.has(word(at, i)) : !count;
		ahead += i - from;
		i = back;
		return fits;
	}

	function inlineImage(): NonNullable<ContentOp['image']> | undefined {
		const from = i;
		let known: number | undefined;
		const about = new Map<string, number | string | null>();
		for (;;) {
			i = skipSpace(bytes, i);
			if (i >= length) return undefined;
			if (bytes[i] === 0x49 && bytes[i + 1] === 0x44 && !regular(i + 2)) break;
			const key = operand();
			i = skipSpace(bytes, i);
			if (key === undefined || i >= length) return undefined;
			const value = operand();
			if (value === undefined) return undefined;
			if (typeof key === 'string') about.set(key, value);
		}
		const dict: [number, number] = [from, i];
		// One space or line end belongs to ID; the data follows.
		const data = i + (bytes[i + 2] === 13 && bytes[i + 3] === 10 ? 4 : 3);
		const marks = (at: number) => bytes[at] === 0x45 && bytes[at + 1] === 0x49 && !regular(at + 2);
		const image = (end: number, mark: number) => {
			i = mark + 2;
			return { dict, data: [data, end] as [number, number] };
		};
		const either = (long: string, short: string) => about.get(long) ?? about.get(short);
		const size = (long: string, short: string, usual = 0) => {
			const value = either(long, short) ?? usual;
			return typeof value === 'number' ? value : 0;
		};
		const filter = either('/Filter', '/F');
		if (size('/Length', '/L')) known = data + size('/Length', '/L');
		else if (filter === '/ASCIIHexDecode' || filter === '/AHx') {
			known = bytes.indexOf(0x3e, data) + 1 || undefined;
			ahead += (known ?? length) - data;
		} else if (filter === undefined) {
			// Without compression, its size says how much there is.
			const values = about.has('/ImageMask') || about.has('/IM') ? 1 : (VALUES[String(either('/ColorSpace', '/CS'))] ?? 0);
			const row = Math.ceil((size('/Width', '/W') * values * (values ? size('/BitsPerComponent', '/BPC', 1) : 0)) / 8);
			known = data + row * size('/Height', '/H') || undefined;
		}
		if (known !== undefined && known > data) {
			let at = known;
			while (isWhite(bytes[at])) at++;
			if (marks(at)) return image(known, at);
		}
		let last = -1;
		for (let at = bytes.indexOf(0x45, data); at >= 0; at = bytes.indexOf(0x45, at + 1)) {
			if (!marks(at)) continue;
			if (ahead > length * 4) return undefined;
			last = at;
			if (readsOn(at + 2)) break;
		}
		if (last < 0) return undefined;
		return image(last > data && isWhite(bytes[last - 1]) ? last - 1 : last, last);
	}

	while (i < length) {
		i = skipSpace(bytes, i);
		if (i >= length) break;
		const at = i;
		const value = operand();
		if (value !== undefined) {
			if (start < 0) start = at;
			args.push(value);
			continue;
		}
		if (!regular(i)) {
			// A stray bracket.
			i++;
			start = -1;
			args = [];
			continue;
		}
		while (regular(i)) i++;
		const op: ContentOp = { name: word(at, i), args, start: start < 0 ? at : start, end: i };
		if (op.name === 'BI') {
			op.image = inlineImage();
			// Without an end the rest of the stream can't be told from image data.
			if (!op.image) return false;
			op.end = i;
		}
		visit(op);
		start = -1;
		args = [];
	}
	return true;
}

export interface Decoded {
	bytes: Uint8Array;
	/** False when the data stops early or is damaged: `bytes` is what came before that. */
	whole: boolean;
	/** Only when asked for: whether the data fits the checksum stored with it. Undefined when it has none. */
	sound?: boolean;
	/** It isn't damaged but too large to unpack, so there are no bytes. */
	large?: boolean;
}

export function joinBytes(parts: Uint8Array[]): Uint8Array {
	const out = new Uint8Array(parts.reduce((sum, p) => sum + p.length, 0));
	let at = 0;
	for (const p of parts) {
		out.set(p, at);
		at += p.length;
	}
	return out;
}

function adler32(bytes: Uint8Array): number {
	let a = 1;
	let b = 0;
	for (let i = 0; i < bytes.length; ) {
		// As many steps as fit before the sums outgrow 32 bits.
		for (const end = Math.min(bytes.length, i + 3800); i < end; i++) b += a += bytes[i]!;
		a %= 65521;
		b %= 65521;
	}
	return ((b << 16) | a) >>> 0;
}

/** The checksum ends the data, though a line end or two may follow. */
function fitsChecksum(data: Uint8Array, bytes: Uint8Array): boolean {
	const sum = adler32(bytes);
	const view = new DataView(data.buffer, data.byteOffset, data.length);
	return [4, 5, 6].some((back) => data.length >= back && view.getUint32(data.length - back) === sum);
}

/** A small file can unpack to more than fits in memory. */
const LARGEST = 256 * 1024 * 1024;
/** Deflate can't make data smaller than this. */
const DENSEST = 1032;

/** Inflate as much as there is. The library ignores the checksum, so a changed byte can go unnoticed: `check` compares it. */
export function inflate(data: Uint8Array, check = false): Decoded {
	let from = 0;
	while (from < 2 && (data[from] === 10 || data[from] === 13)) from++;
	const body = from ? data.subarray(from) : data;
	const complete = (bytes: Uint8Array): Decoded => ({ bytes, whole: true, ...(check ? { sound: fitsChecksum(body, bytes) } : {}) });
	const parts: Uint8Array[] = [];
	let size = 0;
	const reader = () =>
		new Unzlib((chunk) => {
			if (chunk.length) parts.push(chunk);
			size += chunk.length;
			if (size > LARGEST) throw new RangeError();
		});
	const small = body.length * DENSEST <= LARGEST;
	try {
		if (small) return complete(unzlibSync(body));
		const stream = reader();
		for (let i = 0; i < body.length; i += 65536) stream.push(body.slice(i, i + 65536), i + 65536 >= body.length);
		return complete(joinBytes(parts));
	} catch {
		// Fall through to what can still be read.
		if (size > LARGEST) return { bytes: new Uint8Array(), whole: false, large: true };
		parts.length = size = 0;
	}
	if (small && body.length > 2)
		try {
			// A broken two-byte header, or a checksum that was cut off, around data that is all there.
			const bytes = inflateSync(body.subarray(2));
			return { bytes, whole: true, ...(check && fitsChecksum(body, bytes) ? { sound: true } : {}) };
		} catch {
			// It isn't.
		}
	// Acrobat doesn't always finish its data. It leaves it open after an empty block, which counts as an end too.
	let open = [4, 5, 6].some((back) => body.length >= back && body[body.length - back] === 0 && body[body.length - back + 1] === 0 && body[body.length - back + 2] === 255 && body[body.length - back + 3] === 255);
	try {
		const stream = reader();
		// Small pieces, as a piece that turns out damaged is lost entirely.
		for (let i = 0; i < body.length; i += 128) stream.push(body.slice(i, i + 128));
	} catch {
		// Damaged from here on.
		open = false;
	}
	return { bytes: joinBytes(parts), whole: open };
}

function parameter(params: PDFObject | undefined, key: string, fallback: number): number {
	const value = params instanceof PDFDict ? params.lookup(n(key)) : undefined;
	return value instanceof PDFNumber ? value.asNumber() : fallback;
}

/** Undefined when the settings make no sense. */
function undoPredictor(data: Uint8Array, params: PDFObject | undefined): Uint8Array | undefined {
	const predictor = parameter(params, 'Predictor', 1);
	if (predictor <= 1) return data;
	const colors = parameter(params, 'Colors', 1);
	const bits = parameter(params, 'BitsPerComponent', 8);
	const columns = parameter(params, 'Columns', 1);
	const values = columns * colors;
	if (![1, 2, 4, 8, 16].includes(bits) || ![columns, colors].every((v) => Number.isInteger(v) && v > 0) || values > 1e8) return undefined;
	const stride = Math.ceil((values * bits) / 8);
	const pixel = Math.max(1, Math.floor((colors * bits) / 8));
	if (predictor >= 10) return unpredict(data, stride / pixel, pixel);
	// TIFF: every value is stored as its difference from the one to its left.
	const out = data.slice();
	const top = 2 ** bits - 1;
	for (let row = 0; row < out.length; row += stride) {
		const left = new Array<number>(colors).fill(0);
		for (let i = 0; i < values; i++) {
			const at = row + ((i * bits) >> 3);
			if (at + (bits >> 4) >= out.length) break;
			const shift = bits === 16 ? 0 : 8 - bits - ((i * bits) & 7);
			const stored = bits === 16 ? out[at]! * 256 + out[at + 1]! : (out[at]! >> shift) & top;
			const value = (left[i % colors] = (left[i % colors]! + stored) & top);
			if (bits === 16) out[at + 1] = value & 255;
			out[at] = bits === 16 ? value >> 8 : (out[at]! & ~(top << shift)) | (value << shift);
		}
	}
	return out;
}

const SHORT: Record<string, string> = { Fl: 'FlateDecode', LZW: 'LZWDecode', A85: 'ASCII85Decode', AHx: 'ASCIIHexDecode', RL: 'RunLengthDecode', DCT: 'DCTDecode', CCF: 'CCITTFaxDecode' };

/** The stream's filters in order, spelt out. */
export function filtersOf(dict: PDFDict): string[] {
	const filter = dict.lookup(n('Filter')) ?? dict.lookup(n('F'));
	const names = filter instanceof PDFArray ? filter.asArray().map((item) => dict.context.lookup(item)) : [filter];
	return names.filter((item): item is PDFName => item instanceof PDFName).map((item) => SHORT[item.decodeText()] ?? item.decodeText());
}

const UNREADABLE = (): Decoded => ({ bytes: new Uint8Array(), whole: false });

/**
 * Undo the text and compression filters, up to the first that needs an image decoder (JPEG, JPEG 2000, fax…), which
 * `rest` names. Never throws.
 */
export function unfilter(stream: PDFStream, check = false): Decoded & { rest?: string } {
	const { dict } = stream;
	const params = dict.lookup(n('DecodeParms')) ?? dict.lookup(n('DP'));
	let bytes = stream.getContents();
	let whole = true;
	let sound: boolean | undefined;
	// Nothing at all, rather than data that stops early.
	if (!bytes.length) return { bytes, whole };
	for (const [i, filter] of filtersOf(dict).entries()) {
		const own = params instanceof PDFArray ? params.lookup(i) : params;
		if (filter === 'FlateDecode' || filter === 'LZWDecode') {
			if (filter === 'FlateDecode') {
				const result = inflate(bytes, check);
				if (result.large) return result;
				bytes = result.bytes;
				whole &&= result.whole;
				if (result.sound !== undefined) sound = result.sound && sound !== false;
			} else {
				try {
					const early = dict.context.obj({ EarlyChange: parameter(own, 'EarlyChange', 1) });
					bytes = decodePDFRawStream(dict.context.stream(bytes, { Filter: filter, DecodeParms: early })).decode();
				} catch {
					return UNREADABLE();
				}
			}
			const plain = undoPredictor(bytes, own);
			if (!plain) return UNREADABLE();
			bytes = plain;
		} else if (/^(?:ASCII85|ASCIIHex|RunLength)Decode$/.test(filter)) {
			try {
				bytes = decodePDFRawStream(dict.context.stream(bytes, { Filter: filter })).decode();
			} catch {
				return UNREADABLE();
			}
		} else return { bytes, whole, rest: filter, ...(sound === undefined ? {} : { sound }) };
	}
	return { bytes, whole, ...(sound === undefined ? {} : { sound }) };
}

/** What a stream holds, or null when that takes an image decoder. Never throws. */
export function decodeStream(stream: PDFStream, check = false): Decoded | null {
	const decoded = unfilter(stream, check);
	return decoded.rest ? null : decoded;
}

/** The streams a page's /Contents names; undefined for any that isn't there. */
export function contentStreams(contents: PDFObject | undefined): (PDFStream | undefined)[] {
	const items = contents instanceof PDFArray ? contents.asArray().map((_, i) => contents.lookup(i)) : contents ? [contents] : [];
	return items.map((item) => (item instanceof PDFStream ? item : undefined));
}

/** A page's content streams as one, separated the way readers join them. */
export function joinContents(contents: PDFObject | undefined, check = false): Decoded & { missing: number } {
	const parts: Uint8Array[] = [];
	let whole = true;
	let sound: boolean | undefined;
	let missing = 0;
	for (const stream of contentStreams(contents)) {
		const decoded = stream ? decodeStream(stream, check) : null;
		if (!decoded) {
			missing++;
			continue;
		}
		whole &&= decoded.whole;
		if (decoded.sound !== undefined) sound = decoded.sound && sound !== false;
		parts.push(decoded.bytes, new Uint8Array([10]));
	}
	return { bytes: joinBytes(parts), whole, missing, ...(sound === undefined ? {} : { sound }) };
}

/** End content that was cut off: drop the unfinished operator and close what is still open. */
export function closeContent(bytes: Uint8Array): Uint8Array {
	let end = 0;
	let saved = 0;
	let marked = 0;
	let text = false;
	readContent(bytes, (op) => {
		end = op.end;
		if (op.name === 'q') saved++;
		else if (op.name === 'Q') saved = Math.max(0, saved - 1);
		else if (op.name === 'BT') text = true;
		else if (op.name === 'ET') text = false;
		else if (op.name === 'BMC' || op.name === 'BDC') marked++;
		else if (op.name === 'EMC') marked = Math.max(0, marked - 1);
	});
	const tail = `\n${text ? 'ET\n' : ''}${'EMC\n'.repeat(marked)}${'Q\n'.repeat(saved)}`;
	return joinBytes([bytes.subarray(0, end), new TextEncoder().encode(tail)]);
}

/** The content in a drawing state of its own, so that whatever follows starts from the page's. Undefined if it can't all be read. */
export function isolateContent(bytes: Uint8Array): Uint8Array | undefined {
	let depth = 0;
	let lowest = 0;
	const read = readContent(bytes, ({ name }) => {
		if (name === 'q') depth++;
		else if (name === 'Q') lowest = Math.min(lowest, --depth);
	});
	if (!read) return undefined;
	// Some files restore more often than they save, which would undo ours.
	return joinBytes([new TextEncoder().encode('q\n'.repeat(1 - lowest)), closeContent(bytes), new TextEncoder().encode('Q\n')]);
}

/** A new stream with these bytes. */
export const pack = (context: PDFContext, bytes: Uint8Array): PDFRef =>
	context.register(PDFRawStream.of(context.obj({ Filter: 'FlateDecode' }), zlibSync(bytes, { level: 6 })));

/** Draws on top of a page, in the state that pages begin with, whatever its own content leaves behind. */
export function drawOver(page: PDFPageLeaf, drawing: Uint8Array): void {
	const { context } = page;
	const original = page.Contents();
	const { bytes, whole, missing } = joinContents(original);
	const apart = whole && !missing ? isolateContent(bytes) : undefined;
	const own = original instanceof PDFArray ? original.asArray() : original ? [page.get(PDFName.Contents)!] : [];
	const line = (text: string) => new TextEncoder().encode(text);
	const contents = apart ? [pack(context, joinBytes([apart, drawing]))] : [pack(context, line('q\n')), ...own, pack(context, joinBytes([line('\nQ\n'), drawing]))];
	page.set(PDFName.Contents, context.obj(contents as never));
}

/** A dictionary to change, as pages and forms can share theirs. Empty if there is none. */
export const copyOf = (dict: PDFObject | undefined, context: PDFContext): PDFDict => PDFDict.fromMapWithContext(new Map(dict instanceof PDFDict ? dict.entries() : []), context);

/** Where the names that go with an operator are looked up. */
const GROUPS: Record<string, string> = { Do: 'XObject', Tf: 'Font', cs: 'ColorSpace', CS: 'ColorSpace', scn: 'Pattern', SCN: 'Pattern', sh: 'Shading', gs: 'ExtGState', BDC: 'Properties', DP: 'Properties' };

/** What a name such as 'Font /F1' stands for in some resources, such as '5 0 R'. */
export function meaningOf(resources: PDFDict | undefined, name: string): string {
	const [group = '', key = ''] = name.split(' /');
	const dict = resources?.lookup(PDFName.of(group));
	return String(dict instanceof PDFDict ? dict.get(PDFName.of(key)) : undefined);
}

/**
 * The names that a form, a pattern or a font takes from the resources around it because it has none of its own, with what they
 * stand for there. What it draws can do the same, so their names are included. `read` gives the content of a stream.
 */
export function namesIn(item: PDFObject | undefined, resources: PDFDict | undefined, read: (stream: PDFStream) => Uint8Array | undefined, found = new Map<string, string>()): Map<string, string> {
	const dict = item instanceof PDFStream ? item.dict : item;
	if (!(dict instanceof PDFDict) || dict.lookup(PDFName.Resources) instanceof PDFDict || dict.lookup(PDFName.of('Subtype')) === PDFName.of('Image')) return found;
	const letters = dict.lookup(PDFName.of('CharProcs'));
	for (const stream of item instanceof PDFStream ? [item] : letters instanceof PDFDict ? letters.keys().map((key) => letters.lookup(key)) : []) {
		const content = stream instanceof PDFStream ? read(stream) : undefined;
		if (!content) continue;
		readContent(content, ({ name, args }) => {
			const group = GROUPS[name];
			const used = args.findLast((arg) => typeof arg === 'string');
			if (!group || !used || found.has(`${group} ${used}`)) return;
			found.set(`${group} ${used}`, meaningOf(resources, `${group} ${used}`));
			const inner = resources?.lookup(PDFName.of(group));
			if (inner instanceof PDFDict) namesIn(inner.lookup(PDFName.of(used.slice(1))), resources, read, found);
		});
	}
	return found;
}

/** A number as PDF syntax: no exponent, no more digits than readers use. */
export function pdfNumber(value: number): string {
	const text = value.toFixed(4).replace(/\.?0+$/, '');
	return text === '-0' || text === '' ? '0' : text;
}
