/**
 * What a picture's file holds besides the picture: data after its end, other files inside, text in comments and in pieces
 * that no viewer shows, checksums that don't fit, and a header that hides part of the picture.
 */
import { jpegSegments, startsWithAscii } from './exif';
import { fileParts } from './file-parts';
import { cachedPages } from './file-pages';
import { strings } from './hex-strings';
import { pictureData, pieceData, PIXELS_MOST, readPng, readRaster, repairPng, rowsIn, sizeByChecksum, unpack, type Png, type Raster } from './png-raw';

export interface Size {
	width: number;
	height: number;
}

export type Extra =
	/** Bytes behind the end of the picture. Its name is the format's, or nothing if it isn't known. */
	| { kind: 'after'; at: number; length: number; name: string; ext: string; text: string }
	/** A whole file somewhere inside. */
	| { kind: 'inside'; at: number; length: number; name: string; ext: string }
	/** Text that viewers don't show. `where` is what the format calls that place. */
	| { kind: 'text'; where: string; title: string; text: string }
	/** A piece that isn't part of the format, and can't be read. */
	| { kind: 'piece'; where: string; at: number; length: number }
	/** The header says another size than the data has, or than its checksum was made for. */
	| { kind: 'size'; was: Size; is: Size; file: Uint8Array<ArrayBuffer> }
	/** These pieces don't fit their checksums. */
	| { kind: 'checksum'; where: string[]; file: Uint8Array<ArrayBuffer> }
	/** The first bytes aren't those of a PNG, so viewers refuse it. */
	| { kind: 'start'; file: Uint8Array<ArrayBuffer> };

export interface Looked {
	format: string;
	extras: Extra[];
	/** There are more of them. */
	more: boolean;
	/** Readable text anywhere but in the picture's own data. */
	words: { at: number; text: string }[];
	/** The picture's numbers, for formats that are read here. The browser draws the others. */
	raster?: Raster;
}

/** As much of a text as is shown, and as many of them. */
const TEXT_MOST = 20_000;
const WORDS_MOST = 2000;
/** Nobody looks through more pieces than these. */
const PIECES_MOST = 200;
/** Whether another piece may be looked at. */
type Room = () => boolean;

/** The pieces of PNG that have a meaning, in the standard or in common programs. */
const KNOWN = new Set('IHDR PLTE IDAT IEND tRNS cHRM gAMA iCCP sBIT sRGB tEXt zTXt iTXt bKGD hIST pHYs sPLT tIME eXIf acTL fcTL fdAT cICP mDCV mDCv cLLI cLLi iDOT CgBI oFFs pCAL sCAL sTER gIFg gIFx vpAg orNT caBX'.split(' '));

const latin = (bytes: Uint8Array) => new TextDecoder('latin1').decode(bytes);

/** What can be read in some bytes, line by line. */
async function readable(bytes: Uint8Array, least = 4): Promise<string> {
	const { text } = await strings(new Blob([bytes as BlobPart]), least);
	return text.join('\n').slice(0, TEXT_MOST).trim();
}

function pngText(type: string, data: Uint8Array): { title: string; text: string } {
	const end = Math.max(0, data.indexOf(0));
	// The standard allows 79 letters.
	const title = latin(data.subarray(0, Math.min(end, 80)));
	if (type === 'tEXt') return { title, text: latin(data.subarray(end + 1)) };
	if (type === 'zTXt') return { title, text: latin(unpack(data.subarray(end + 2), TEXT_MOST)) };
	// A language and a translated title come first, each with a zero after it.
	const packed = data[end + 1] === 1;
	const language = data.indexOf(0, end + 3);
	const own = data.subarray(data.indexOf(0, language + 1) + 1);
	return { title, text: new TextDecoder().decode(packed ? unpack(own, TEXT_MOST) : own) };
}

async function lookPng(bytes: Uint8Array, png: Png, room: Room): Promise<{ extras: Extra[]; raster?: Raster }> {
	const extras: Extra[] = [];
	const was = { width: png.header.width, height: png.header.height };
	const unsound = [...new Set(png.pieces.filter(({ sound }) => !sound).map(({ type }) => type))];
	// The checksum knows the size best. Without its help, the data tells how many rows there are.
	const marked = unsound.includes('IHDR') ? sizeByChecksum(bytes) : null;
	const header = { ...png.header, ...marked };
	const data = pictureData(bytes, { ...png, header });
	const rows = rowsIn(data, header);
	const is = marked ?? (rows > header.height ? { width: header.width, height: rows } : was);
	const differs = is.width !== was.width || is.height !== was.height;
	if (png.unsigned) extras.push({ kind: 'start', file: repairPng(bytes, png, is) });
	if (differs) extras.push({ kind: 'size', was, is, file: repairPng(bytes, png, is) });
	else if (unsound.length) extras.push({ kind: 'checksum', where: unsound.slice(0, 20), file: repairPng(bytes, png, is) });

	for (const piece of png.pieces) {
		const { type, at, length } = piece;
		const isText = ['tEXt', 'zTXt', 'iTXt'].includes(type);
		if (!isText && type !== 'eXIf' && KNOWN.has(type)) continue;
		if (!room()) break;
		const own = pieceData(bytes, piece);
		if (isText) {
			const { title, text } = pngText(type, own);
			extras.push({ kind: 'text', where: type, title, text: text.slice(0, TEXT_MOST) });
		} else {
			const text = await readable(own);
			if (text) extras.push({ kind: 'text', where: type, title: '', text });
			else if (type !== 'eXIf') extras.push({ kind: 'piece', where: type, at: at + 8, length });
		}
	}
	const palette = png.pieces.find(({ type }) => type === 'PLTE');
	const fixed = { ...header, ...is };
	const fits = is.width * is.height <= PIXELS_MOST && is.width > 0 && is.height > 0;
	return { extras, ...(fits && { raster: readRaster(data, fixed, palette && pieceData(bytes, palette)) }) };
}

async function lookJpeg(bytes: Uint8Array, room: Room): Promise<Extra[]> {
	const extras: Extra[] = [];
	for (const { marker, start, end } of jpegSegments(bytes).segments) {
		const own = bytes.subarray(start + 4, end);
		if (marker === 0xfe) {
			if (!room()) break;
			const text = (await readable(own, 3)) || latin(own.filter((byte) => byte > 31));
			if (text.trim()) extras.push({ kind: 'text', where: 'COM', title: '', text });
			continue;
		}
		if (marker < 0xe0 || marker > 0xef) continue;
		const name = latin(own.subarray(0, 40)).split('\0')[0]!;
		// How the picture is stored, and its colours.
		if (/^(JFIF|JFXX|ICC_PROFILE|MPF|Adobe|http:\/\/ns\.adobe\.com\/xmp\/extension\/)$/.test(name)) continue;
		if (!room()) break;
		const text = await readable(startsWithAscii(own, 0, 'Exif\0\0') ? own.subarray(6) : own.subarray(name.length));
		if (text) extras.push({ kind: 'text', where: `APP${marker - 0xe0}`, title: name.slice(0, 40), text });
	}
	return extras;
}

function lookGif(bytes: Uint8Array, room: Room): Extra[] {
	const extras: Extra[] = [];
	const colours = (flags: number) => (flags & 0x80 ? 6 << (flags & 7) : 0);
	let p = 13 + colours(bytes[10] ?? 0);
	const blocks = () => {
		const parts: number[] = [];
		for (let size = bytes[p++] ?? 0; size; size = bytes[p++] ?? 0) {
			if (parts.length < TEXT_MOST) parts.push(...bytes.subarray(p, p + size));
			p += size;
		}
		return Uint8Array.from(parts);
	};
	while (p < bytes.length) {
		const kind = bytes[p++];
		if (kind === 0x21) {
			const type = bytes[p++];
			const own = blocks();
			if (type !== 0xfe && type !== 1) continue;
			if (!room()) break;
			extras.push({ kind: 'text', where: type === 1 ? 'Plain Text' : 'Comment', title: '', text: latin(own) });
		} else if (kind === 0x2c) {
			p += 10 + colours(bytes[p + 8] ?? 0);
			blocks();
		} else break;
	}
	return extras;
}

async function lookWebp(bytes: Uint8Array, room: Room): Promise<Extra[]> {
	const extras: Extra[] = [];
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	for (let p = 12; p + 8 <= bytes.length; ) {
		const type = latin(bytes.subarray(p, p + 4));
		const length = view.getUint32(p + 4, true);
		if (!/^[\x20-\x7e]{4}$/.test(type)) break;
		if (!['VP8 ', 'VP8L', 'VP8X', 'ALPH', 'ANIM', 'ANMF', 'ICCP'].includes(type)) {
			if (!room()) break;
			const own = bytes.subarray(p + 8, p + 8 + length);
			const text = await readable(own);
			if (text) extras.push({ kind: 'text', where: type.trim(), title: '', text });
			else if (!/^(EXIF|XMP )$/.test(type)) extras.push({ kind: 'piece', where: type.trim(), at: p + 8, length: own.length });
		}
		p += 8 + length + (length & 1);
	}
	return extras;
}

/** BMP with 24 or 32 bits, as puzzles use it. Its rows go from the bottom to the top. */
function lookBmp(bytes: Uint8Array): { extras: Extra[]; raster?: Raster } {
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	if (bytes.length < 54 || view.getUint32(14, true) < 40) return { extras: [] };
	const [start, width, given, bits, packing] = [view.getUint32(10, true), view.getInt32(18, true), view.getInt32(22, true), view.getUint16(28, true), view.getUint32(30, true)];
	const each = bits / 8;
	const row = Math.ceil((width * bits) / 32) * 4;
	if ((each !== 3 && each !== 4) || (packing && packing !== 3) || width < 1 || !given || width * Math.abs(given) > PIXELS_MOST) return { extras: [] };
	const extras: Extra[] = [];
	const rows = Math.floor((bytes.length - start) / row);
	let height = Math.abs(given);
	// Only if nearly all of what follows fits into whole rows. Otherwise it's something else.
	if (rows > height && bytes.length - start - rows * row < 4 && view.getUint32(2, true) >= bytes.length) {
		const file = bytes.slice();
		new DataView(file.buffer).setInt32(22, given < 0 ? -rows : rows, true);
		extras.push({ kind: 'size', was: { width, height }, is: { width, height: rows }, file });
		height = rows;
	}
	const samples = new Uint8Array(width * height * 3);
	for (let y = 0; y < height; y++)
		for (let x = 0; x < width; x++) {
			const from = start + (given < 0 ? y : height - 1 - y) * row + x * each;
			const to = (y * width + x) * 3;
			for (let c = 0; c < 3; c++) samples[to + c] = bytes[from + 2 - c] ?? 0;
		}
	return { extras, raster: { width, height, channels: 'rgb', depth: 8, samples } };
}

/** Parts of the file with the picture's own data, in which letters are only chance. */
function packedParts(bytes: Uint8Array, format: string, png: Png | null): [number, number][] {
	if (png) return png.pieces.filter(({ type }) => ['IDAT', 'fdAT', 'iCCP', 'PLTE'].includes(type)).map(({ at, length }) => [at + 8, at + 8 + length]);
	if (format === 'JPEG') return [[jpegSegments(bytes).scanStart, Infinity]];
	return format === 'BMP' ? [[54, Infinity]] : [[13, Infinity]];
}

/** Looks through a picture's file. */
export async function lookInto(bytes: Uint8Array<ArrayBuffer>): Promise<Looked> {
	const blob = new Blob([bytes]);
	const png = readPng(bytes);
	const { parts } = await fileParts(blob, cachedPages(bytes.length, (from, to) => bytes.slice(from, to)));
	const own = parts.find(({ at }) => at === 0);
	const format = png ? 'PNG' : (own?.name ?? '');
	const end = png?.end ?? (own?.exact && own.sort === 'picture' ? own.length : bytes.length);

	let extras: Extra[] = [];
	let raster: Raster | undefined;
	let looked = 0;
	const room = () => ++looked <= PIECES_MOST;
	if (png) ({ extras, raster } = await lookPng(bytes, png, room));
	else if (format === 'JPEG') extras = await lookJpeg(bytes, room);
	else if (format === 'GIF') extras = lookGif(bytes, room);
	else if (format === 'WebP') extras = await lookWebp(bytes, room);
	else if (format === 'BMP') ({ extras, raster } = lookBmp(bytes));

	// Small previews and colour tables belong to photos. Anything else that's whole doesn't.
	const inside = parts.filter(({ at, sort, depth, name }) => at > 0 && at < end && depth === 1 && sort !== 'rest' && !(format !== 'PNG' && ['JPEG', 'TIFF'].includes(name)));
	for (const { at, length, name, ext } of inside) {
		if (!room()) break;
		extras.push({ kind: 'inside', at, length, name, ext });
	}
	if (end < bytes.length && bytes.subarray(end).some((byte) => byte)) {
		const first = parts.find(({ at, sort }) => at >= end && sort !== 'rest');
		// Unless the known file starts right away, what's in front of it counts as well.
		const at = first && first.at - end < 4 ? first.at : end;
		extras.unshift({ kind: 'after', at, length: bytes.length - at, name: first?.name ?? '', ext: first && at === first.at ? first.ext : 'bin', text: await readable(bytes.subarray(end, end + 65_536)) });
	}

	extras = extras.filter((extra) => extra.kind !== 'text' || /[^\s\x00-\x1f]/.test(extra.text));
	const skip = packedParts(bytes, format, png).map(([from, to]) => [from, Math.min(to, end)] as const);
	const found = await strings(blob, 6);
	const words: Looked['words'] = [];
	// Both are in the order of their places.
	let next = 0;
	for (let i = 0; i < found.text.length && words.length < WORDS_MOST; i++) {
		const at = found.at[i]!;
		while (next < skip.length && skip[next]![1] <= at) next++;
		if (next === skip.length || at < skip[next]![0]) words.push({ at, text: found.text[i]! });
	}
	return { format, extras, more: looked > PIECES_MOST, words, ...(raster && { raster }) };
}
