/**
 * PDF streams and the operators inside page content. Operators come with their place in the stream, so a tool
 * can change the few it cares about and copy every other byte as it was.
 */
import { decodePDFRawStream, PDFArray, PDFDict, PDFName, PDFNumber, PDFObjectParser, PDFStream, type PDFContext, type PDFObject } from '@cantoo/pdf-lib';
import { inflateSync, Unzlib, unzlibSync } from 'fflate';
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

function skipString(bytes: Uint8Array, i: number): number {
	let depth = 0;
	for (; i < bytes.length; i++) {
		const c = bytes[i];
		if (c === 0x5c) i++;
		else if (c === 0x28) depth++;
		else if (c === 0x29 && --depth === 0) return i + 1;
	}
	return bytes.length;
}

/** Past an array or dictionary and whatever is nested in it. -1 when it never closes. */
export function skipNested(bytes: Uint8Array, i: number): number {
	let depth = 0;
	while (i < bytes.length) {
		const c = bytes[i]!;
		if (c === 0x28) {
			i = skipString(bytes, i);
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
			i = end < 0 ? bytes.length : end + 1;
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

/** Reads content operators in order. Damaged syntax is skipped, never thrown. */
export function readContent(bytes: Uint8Array, visit: (op: ContentOp) => void): void {
	const length = bytes.length;
	let i = 0;
	let start = -1;
	let args: ContentOp['args'] = [];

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

	function inlineImage(): NonNullable<ContentOp['image']> | undefined {
		const from = i;
		let known: number | undefined;
		for (;;) {
			i = skipSpace(bytes, i);
			if (i >= length) return undefined;
			if (bytes[i] === 0x49 && bytes[i + 1] === 0x44 && !regular(i + 2)) break;
			const key = operand();
			i = skipSpace(bytes, i);
			if (key === undefined || i >= length) return undefined;
			const value = operand();
			if (value === undefined) return undefined;
			if ((key === '/L' || key === '/Length') && typeof value === 'number') known = value;
		}
		const dict: [number, number] = [from, i];
		// One space or line end belongs to ID; the data follows.
		const data = i + (bytes[i + 2] === 13 && bytes[i + 3] === 10 ? 4 : 3);
		const marks = (at: number) => bytes[at] === 0x45 && bytes[at + 1] === 0x49 && !regular(at + 2);
		if (known !== undefined) {
			let at = data + known;
			while (isWhite(bytes[at])) at++;
			if (marks(at)) {
				i = at + 2;
				return { dict, data: [data, data + known] };
			}
		}
		for (let at = data; at < length - 1; at++) {
			if (!marks(at) || (at > data && !isWhite(bytes[at - 1]))) continue;
			// "EI" can turn up inside binary data. What follows the real one reads as text.
			let text = true;
			for (let k = at + 2; k < Math.min(length, at + 18) && text; k++) text = isWhite(bytes[k]) || (bytes[k]! >= 0x20 && bytes[k]! < 0x7f);
			if (!text) continue;
			i = at + 2;
			return { dict, data: [data, Math.max(data, at - 1)] };
		}
		return undefined;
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
			if (!op.image) return;
			op.end = i;
		}
		visit(op);
		start = -1;
		args = [];
	}
}

export interface Decoded {
	bytes: Uint8Array;
	/** False when the data stops early or is damaged: `bytes` is what came before that. */
	whole: boolean;
	/** Only when asked for: whether the data fits the checksum stored with it. Undefined when it has none. */
	sound?: boolean;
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

/** Inflate as much as there is. The library ignores the checksum, so a changed byte can go unnoticed: `check` compares it. */
export function inflate(data: Uint8Array, check = false): Decoded {
	let from = 0;
	while (from < 2 && (data[from] === 10 || data[from] === 13)) from++;
	const body = from ? data.subarray(from) : data;
	const complete = (bytes: Uint8Array): Decoded => ({ bytes, whole: true, ...(check ? { sound: fitsChecksum(body, bytes) } : {}) });
	try {
		return complete(unzlibSync(body));
	} catch {
		// Fall through to what can still be read.
	}
	const parts: Uint8Array[] = [];
	// Acrobat doesn't always finish its data. It leaves it open after an empty block, which counts as an end too.
	let open = [4, 5, 6].some((back) => body.length >= back && body[body.length - back] === 0 && body[body.length - back + 1] === 0 && body[body.length - back + 2] === 255 && body[body.length - back + 3] === 255);
	try {
		const stream = new Unzlib((chunk) => {
			if (chunk.length) parts.push(chunk);
		});
		// Small pieces, as a piece that turns out damaged is lost entirely.
		for (let i = 0; i < body.length; i += 128) stream.push(body.slice(i, i + 128));
	} catch {
		// Damaged from here on.
		open = false;
	}
	if (open) return { bytes: joinBytes(parts), whole: true };
	if (!parts.length && body.length > 2) {
		try {
			// A broken two-byte header in front of data that is otherwise fine.
			return complete(inflateSync(body.subarray(2)));
		} catch {
			// Nothing readable.
		}
	}
	return { bytes: joinBytes(parts), whole: false };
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

/** Undo the text and compression filters. Null when one needs an image decoder (JPEG, JPEG 2000, fax…). Never throws. */
export function decodeStream(stream: PDFStream, check = false): Decoded | null {
	const { dict } = stream;
	const params = dict.lookup(n('DecodeParms')) ?? dict.lookup(n('DP'));
	let bytes = stream.getContents();
	let whole = true;
	let sound: boolean | undefined;
	for (const [i, filter] of filtersOf(dict).entries()) {
		const own = params instanceof PDFArray ? params.lookup(i) : params;
		if (filter === 'FlateDecode' || filter === 'LZWDecode') {
			if (filter === 'FlateDecode') {
				const result = inflate(bytes, check);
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
		} else return null;
	}
	return { bytes, whole, ...(sound === undefined ? {} : { sound }) };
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

/** The content in a drawing state of its own, so that whatever follows starts from the page's. */
export function isolateContent(bytes: Uint8Array): Uint8Array {
	let depth = 0;
	let lowest = 0;
	readContent(bytes, ({ name }) => {
		if (name === 'q') depth++;
		else if (name === 'Q') lowest = Math.min(lowest, --depth);
	});
	// Some files restore more often than they save, which would undo ours.
	return joinBytes([new TextEncoder().encode('q\n'.repeat(1 - lowest)), closeContent(bytes), new TextEncoder().encode('Q\n')]);
}

/** A number as PDF syntax: no exponent, no more digits than readers use. */
export function pdfNumber(value: number): string {
	const text = value.toFixed(4).replace(/\.?0+$/, '');
	return text === '-0' || text === '' ? '0' : text;
}
