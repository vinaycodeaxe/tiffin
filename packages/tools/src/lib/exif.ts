/**
 * Lossless metadata reading/stripping for JPEG, PNG, WebP and the JPEG 2000 pictures in PDFs.
 * Pixels are never decoded; only metadata blocks are removed.
 */

import type { TFile } from '@tiffin/core';
import { bytesOf, u8Part } from './util';

export interface ExifSummary {
	camera?: string;
	lens?: string;
	date?: string;
	software?: string;
	artist?: string;
	copyright?: string;
	serial?: string;
	orientation?: number;
	gps?: { lat: number; lon: number; altitude?: number };
	xmp: boolean;
	iptc: boolean;
	comments: number;
	textChunks: string[];
	/** Bytes after the picture's own end, such as a second picture or a video with a location of its own. */
	after: number;
	/** Total bytes of metadata found. */
	bytes: number;
}

const TEXT = new TextDecoder('latin1');

function emptySummary(): ExifSummary {
	return { xmp: false, iptc: false, comments: 0, textChunks: [], after: 0, bytes: 0 };
}

/** Parse a TIFF/EXIF block (starting at "II*\0" or "MM\0*"). */
export function parseTiff(t: Uint8Array, into: ExifSummary): void {
	if (t.length < 8) return;
	const le = t[0] === 0x49;
	const view = new DataView(t.buffer, t.byteOffset, t.byteLength);
	const u16 = (o: number) => view.getUint16(o, le);
	const u32 = (o: number) => view.getUint32(o, le);
	const ascii = (o: number, n: number) => TEXT.decode(t.subarray(o, o + n)).replace(/\0+$/, '').trim();
	const rational = (o: number) => {
		const d = u32(o + 4);
		return d ? u32(o) / d : 0;
	};

	type Entry = { tag: number; type: number; count: number; valueOffset: number };
	const readIfd = (offset: number): Entry[] => {
		if (offset <= 0 || offset + 2 > t.length) return [];
		const n = u16(offset);
		const out: Entry[] = [];
		for (let i = 0; i < n && offset + 2 + i * 12 + 12 <= t.length; i++) {
			const e = offset + 2 + i * 12;
			const type = u16(e + 2);
			const count = u32(e + 4);
			const size = ([0, 1, 1, 2, 4, 8, 1, 1, 2, 4, 8, 4, 8][type] ?? 1) * count;
			out.push({ tag: u16(e), type, count, valueOffset: size <= 4 ? e + 8 : u32(e + 8) });
		}
		return out;
	};
	const str = (e: Entry) => (e.valueOffset + e.count <= t.length ? ascii(e.valueOffset, e.count) : '');
	const short = (e: Entry) => u16(e.valueOffset);

	const ifd0 = readIfd(u32(4));
	let make = '';
	let model = '';
	let exifOffset = 0;
	let gpsOffset = 0;
	for (const e of ifd0) {
		if (e.tag === 0x010f) make = str(e);
		else if (e.tag === 0x0110) model = str(e);
		else if (e.tag === 0x0112) into.orientation = short(e);
		else if (e.tag === 0x0131) into.software = str(e) || into.software;
		else if (e.tag === 0x0132) into.date = into.date ?? str(e);
		else if (e.tag === 0x013b) into.artist = str(e) || into.artist;
		else if (e.tag === 0x8298) into.copyright = str(e) || into.copyright;
		else if (e.tag === 0x8769) exifOffset = u32(e.valueOffset);
		else if (e.tag === 0x8825) gpsOffset = u32(e.valueOffset);
	}
	const camera = [make, model.startsWith(make) ? model.slice(make.length).trim() : model].filter(Boolean).join(' ');
	if (camera) into.camera = camera;
	for (const e of readIfd(exifOffset)) {
		if (e.tag === 0x9003) into.date = str(e) || into.date;
		else if (e.tag === 0xa434) into.lens = str(e) || into.lens;
		else if (e.tag === 0xa431) into.serial = str(e) || into.serial;
	}
	const gps = readIfd(gpsOffset);
	if (gps.length) {
		const get = (tag: number) => gps.find((g) => g.tag === tag);
		const dms = (e?: Entry) => (e && e.count >= 3 ? rational(e.valueOffset) + rational(e.valueOffset + 8) / 60 + rational(e.valueOffset + 16) / 3600 : NaN);
		const latRef = get(1) ? ascii(get(1)!.valueOffset, 1) : 'N';
		const lonRef = get(3) ? ascii(get(3)!.valueOffset, 1) : 'E';
		const lat = dms(get(2)) * (latRef === 'S' ? -1 : 1);
		const lon = dms(get(4)) * (lonRef === 'W' ? -1 : 1);
		if (Number.isFinite(lat) && Number.isFinite(lon) && (lat !== 0 || lon !== 0)) {
			const alt = get(6);
			into.gps = { lat, lon, ...(alt ? { altitude: rational(alt.valueOffset) } : {}) };
		}
	}
}

function isJpeg(b: Uint8Array) {
	return b[0] === 0xff && b[1] === 0xd8;
}
function isPng(b: Uint8Array) {
	return b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47;
}
function isWebp(b: Uint8Array) {
	return TEXT.decode(b.subarray(0, 4)) === 'RIFF' && TEXT.decode(b.subarray(8, 12)) === 'WEBP';
}

/** A file made of boxes, or only the picture's data. PDFs have both. */
export const isJpeg2000 = (b: Uint8Array) => startsWithAscii(b, 4, 'jP  ') || (b[0] === 0xff && b[1] === 0x4f && b[2] === 0xff && b[3] === 0x51);

/** Boxes in which a JPEG 2000 file says something about its picture: XMP, EXIF, captions, rights and places. One without a type is damaged. */
const JP2_ABOUT = new Set(['', 'xml ', 'uuid', 'uinf', 'jp2i', 'asoc', 'lbl ', 'mp7b', 'free']);
const JP2_EXIF = 'JpgTiffExif->JP2';

function jp2Boxes(b: Uint8Array): { type: string; start: number; body: number; end: number }[] {
	const boxes: ReturnType<typeof jp2Boxes> = [];
	const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
	const isEnd = (at: number) => b[at] === 0xff && b[at + 1] === 0xd9;
	for (let o = 0; o + 8 <= b.length; ) {
		const short = view.getUint32(o);
		let type = TEXT.decode(b.subarray(o + 4, o + 8));
		let body = o + 8;
		// 0 stands for the rest of the file.
		let end = short ? o + short : b.length;
		if (short === 1 && o + 16 <= b.length) [body, end] = [o + 16, o + Number(view.getBigUint64(o + 8))];
		if (end < body || (end > b.length && type !== 'jp2c') || !/^[ -~]{4}$/.test(type)) {
			const last = boxes.at(-1);
			// Programs that show a picture read up to its end, even when its box says that it's shorter.
			if (last?.type === 'jp2c' && !isEnd(last.end - 2) && last.end < b.length) {
				do last.end++;
				while (last.end < b.length && !isEnd(last.end - 2));
				o = last.end;
				continue;
			}
			if (!boxes.some((box) => box.type === 'jp2c')) throw new Error('Corrupt JPEG');
			// The picture shows without the rest, which can still say where it was taken.
			[type, end] = ['', b.length];
		}
		boxes.push({ type, start: o, body, end: Math.min(end, b.length) });
		o = end;
	}
	const last = boxes.at(-1);
	if (last?.type === 'jp2c') while (last.end < b.length && !isEnd(last.end - 2)) last.end++;
	return boxes;
}

/** The settings before the first tile in a JPEG 2000 picture's data, which can have comments among them. */
function jp2Settings(b: Uint8Array): { segments: JpegSegment[]; tiles: number } {
	const segments: JpegSegment[] = [];
	let o = 2;
	while (o + 4 <= b.length && b[o + 1] !== 0x90) {
		const end = o + 2 + ((b[o + 2]! << 8) | b[o + 3]!);
		segments.push({ marker: b[o + 1]!, start: o, end });
		o = end;
	}
	if (o + 4 > b.length) throw new Error('Corrupt JPEG');
	return { segments, tiles: o };
}
const JP2_COMMENT = 0x64;

export interface JpegSegment {
	marker: number;
	start: number;
	end: number;
}

export function jpegSegments(b: Uint8Array): { segments: JpegSegment[]; scanStart: number } {
	const segments: JpegSegment[] = [];
	let o = 2;
	while (o + 4 <= b.length) {
		const marker = b[o + 1]!;
		// Like decoders, pass over padding and stray bytes between the segments.
		if (b[o] !== 0xff || marker === 0xff || marker === 0) {
			o++;
			continue;
		}
		if (marker === 0xda) return { segments, scanStart: o };
		if (marker === 0xd9) return { segments, scanStart: o };
		const len = (b[o + 2]! << 8) | b[o + 3]!;
		segments.push({ marker, start: o, end: o + 2 + len });
		o += 2 + len;
	}
	return { segments, scanStart: b.length };
}

export const startsWithAscii = (b: Uint8Array, at: number, s: string) => [...s].every((c, i) => b[at + i] === c.charCodeAt(0));

export function readMetadata(b: Uint8Array): ExifSummary {
	const sum = emptySummary();
	try {
		if (isJpeg(b)) {
			const { segments, scanStart } = jpegSegments(b);
			for (const s of segments) {
				const body = s.start + 4;
				if (s.marker === 0xe1 && startsWithAscii(b, body, 'Exif\0\0')) {
					parseTiff(b.subarray(body + 6, s.end), sum);
					sum.bytes += s.end - s.start;
				} else if (s.marker === 0xe1) {
					sum.xmp = true;
					sum.bytes += s.end - s.start;
				} else if (s.marker === 0xed) {
					sum.iptc = true;
					sum.bytes += s.end - s.start;
				} else if (s.marker === 0xfe) {
					sum.comments++;
					sum.bytes += s.end - s.start;
				}
			}
			const rest = b.subarray(jpegPicture(b, scanStart).end);
			// Some cameras fill the last block with zeros.
			if (rest.some((byte) => byte !== 0)) sum.after = rest.length;
			sum.bytes += sum.after;
		} else if (isPng(b)) {
			let o = 8;
			while (o + 12 <= b.length) {
				const len = ((b[o]! << 24) | (b[o + 1]! << 16) | (b[o + 2]! << 8) | b[o + 3]!) >>> 0;
				const type = TEXT.decode(b.subarray(o + 4, o + 8));
				const data = b.subarray(o + 8, o + 8 + len);
				if (type === 'eXIf') {
					parseTiff(data, sum);
					sum.bytes += len + 12;
				} else if (type === 'tEXt' || type === 'zTXt' || type === 'iTXt') {
					const key = TEXT.decode(data.subarray(0, Math.max(0, data.indexOf(0))));
					if (key === 'XML:com.adobe.xmp') sum.xmp = true;
					else sum.textChunks.push(key);
					sum.bytes += len + 12;
				} else if (type === 'tIME') sum.bytes += len + 12;
				o += 12 + len;
			}
		} else if (isWebp(b)) {
			let o = 12;
			while (o + 8 <= b.length) {
				const type = TEXT.decode(b.subarray(o, o + 4));
				const len = (b[o + 4]! | (b[o + 5]! << 8) | (b[o + 6]! << 16) | (b[o + 7]! << 24)) >>> 0;
				const data = b.subarray(o + 8, o + 8 + len);
				if (type === 'EXIF') {
					parseTiff(startsWithAscii(data, 0, 'Exif\0\0') ? data.subarray(6) : data, sum);
					sum.bytes += len + 8;
				} else if (type === 'XMP ') {
					sum.xmp = true;
					sum.bytes += len + 8;
				}
				o += 8 + len + (len & 1);
			}
		} else if (isJpeg2000(b)) {
			const boxes = b[0] === 0xff ? [{ type: 'jp2c', start: 0, body: 0, end: b.length }] : jp2Boxes(b);
			for (const { type, start, body, end } of boxes) {
				if (type === 'jp2c') {
					const comments = jp2Settings(b.subarray(body, end)).segments.filter(({ marker }) => marker === JP2_COMMENT);
					sum.comments += comments.length;
					sum.bytes += comments.reduce((n, c) => n + c.end - c.start, 0);
				} else if (JP2_ABOUT.has(type)) {
					if (type === 'uuid' && startsWithAscii(b, body, JP2_EXIF)) {
						const exif = b.subarray(body + JP2_EXIF.length, end);
						parseTiff(startsWithAscii(exif, 0, 'Exif\0\0') ? exif.subarray(6) : exif, sum);
					} else if (type) sum.xmp = true;
					else if (b.subarray(start).some((byte) => byte !== 0)) sum.after = end - start;
					sum.bytes += type ? end - start : sum.after;
				}
			}
		}
	} catch {
		// Damaged metadata: report what we found so far.
	}
	return sum;
}

/** Minimal EXIF APP1 segment containing only the Orientation tag (keeps photos upright). */
export function orientationSegment(orientation: number): Uint8Array {
	const tiff = [
		0x49, 0x49, 0x2a, 0x00, 0x08, 0x00, 0x00, 0x00, // header, IFD0 at 8
		0x01, 0x00, // 1 entry
		0x12, 0x01, 0x03, 0x00, 0x01, 0x00, 0x00, 0x00, orientation & 0xff, 0x00, 0x00, 0x00, // Orientation SHORT
		0x00, 0x00, 0x00, 0x00 // next IFD
	];
	const body = [0x45, 0x78, 0x69, 0x66, 0x00, 0x00, ...tiff];
	const len = body.length + 2;
	return new Uint8Array([0xff, 0xe1, (len >> 8) & 0xff, len & 0xff, ...body]);
}

function concat(parts: Uint8Array[]): Uint8Array {
	const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
	let o = 0;
	for (const p of parts) {
		out.set(p, o);
		o += p.length;
	}
	return out;
}

/**
 * A JPEG from its first scan to its own end, without the comments and app data between scans. Phones and cameras put
 * more after the end: second pictures, short videos and maker data, each with a location of its own.
 */
function jpegPicture(b: Uint8Array, scanStart: number): { parts: Uint8Array[]; end: number } {
	const parts: Uint8Array[] = [];
	let from = scanStart;
	let o = scanStart;
	while ((o = b.indexOf(0xff, o)) >= 0 && o + 1 < b.length) {
		const marker = b[o + 1]!;
		if (marker === 0xd9) return { parts: [...parts, b.subarray(from, o + 2)], end: o + 2 };
		// Another picture starts, so this one was cut short.
		if (marker === 0xd8) return { parts: [...parts, b.subarray(from, o)], end: o };
		const extra = (marker >= 0xe0 && marker <= 0xef) || marker === 0xfe;
		const table = marker >= 0xc0 && marker <= 0xdf && (marker < 0xd0 || marker > 0xd9);
		const length = extra || table ? ((b[o + 2] ?? 0) << 8) | (b[o + 3] ?? 0) : 0;
		if (length < 2) {
			// Picture data, a restart mark or padding.
			o += marker === 0xff ? 1 : 2;
			continue;
		}
		if (extra) {
			parts.push(b.subarray(from, o));
			from = o + 2 + length;
		}
		o += 2 + length;
	}
	return { parts: [...parts, b.subarray(from)], end: b.length };
}

/** `keepTurn`: whether it still says which way up it goes, which is all that's left of its Exif data. */
export function stripJpeg(b: Uint8Array, keepColor = true, keepTurn = true): Uint8Array {
	const { segments, scanStart } = jpegSegments(b);
	// Without the picture itself, what's left would only look like a cleaned one.
	if (scanStart >= b.length) throw new Error('Corrupt JPEG');
	const { orientation } = keepTurn ? readMetadata(b) : {};
	const parts: Uint8Array[] = [b.subarray(0, 2)];
	let wroteOrientation = false;
	for (const s of segments) {
		const m = s.marker;
		const keep =
			(m === 0xe0 && startsWithAscii(b, s.start + 4, 'JFIF')) || // Not JFXX, which holds a thumbnail
			(m === 0xe2 && keepColor && startsWithAscii(b, s.start + 4, 'ICC_PROFILE')) ||
			m === 0xee || // Adobe (colour transform for CMYK)
			(m >= 0xc0 && m <= 0xcf) || // SOF/DHT/DAC
			m === 0xdb || // DQT
			m === 0xdd; // DRI
		if (!wroteOrientation && orientation && orientation !== 1 && (m < 0xe0 || m > 0xef)) {
			parts.push(orientationSegment(orientation));
			wroteOrientation = true;
		}
		if (keep) parts.push(b.subarray(s.start, s.end));
	}
	if (!wroteOrientation && orientation && orientation !== 1) parts.push(orientationSegment(orientation));
	parts.push(...jpegPicture(b, scanStart).parts);
	return concat(parts);
}

const WEBP_KEEP = new Set(['VP8X', 'VP8 ', 'VP8L', 'ALPH', 'ANIM', 'ANMF']);
const PNG_KEEP = new Set(['IHDR', 'PLTE', 'IDAT', 'IEND', 'tRNS', 'gAMA', 'cHRM', 'sRGB', 'sBIT', 'pHYs', 'bKGD', 'acTL', 'fcTL', 'fdAT', 'cICP']);

export function stripPng(b: Uint8Array, keepColor = true): Uint8Array {
	return pngChunks(b, (type) => PNG_KEEP.has(type) || (keepColor && type === 'iCCP'));
}

/** For opaque, single-frame canvas exports only: no colour profile, resolution or other ancillary chunks. */
export function opaquePngPixels(b: Uint8Array): Uint8Array {
	return pngChunks(b, (type) => type === 'IHDR' || type === 'PLTE' || type === 'IDAT' || type === 'IEND');
}

function pngChunks(b: Uint8Array, keep: (type: string) => boolean): Uint8Array {
	const parts: Uint8Array[] = [b.subarray(0, 8)];
	let o = 8;
	while (o + 12 <= b.length) {
		const len = ((b[o]! << 24) | (b[o + 1]! << 16) | (b[o + 2]! << 8) | b[o + 3]!) >>> 0;
		const type = TEXT.decode(b.subarray(o + 4, o + 8));
		if (keep(type)) parts.push(b.subarray(o, o + 12 + len));
		o += 12 + len;
		if (type === 'IEND') break;
	}
	return concat(parts);
}

export function stripWebp(b: Uint8Array, keepColor = true): Uint8Array {
	const chunks: Uint8Array[] = [];
	let vp8x: Uint8Array | null = null;
	let o = 12;
	while (o + 8 <= b.length) {
		const type = TEXT.decode(b.subarray(o, o + 4));
		const len = (b[o + 4]! | (b[o + 5]! << 8) | (b[o + 6]! << 16) | (b[o + 7]! << 24)) >>> 0;
		const total = 8 + len + (len & 1);
		const chunk = b.slice(o, o + total);
		if (type === 'VP8X') {
			vp8x = chunk;
			chunks.push(chunk);
		} else if (WEBP_KEEP.has(type) || (keepColor && type === 'ICCP')) chunks.push(chunk);
		o += total;
	}
	if (vp8x) {
		// Clear EXIF (0x08) and XMP (0x04) flags, and ICC (0x20) if removed.
		vp8x[8] = vp8x[8]! & ~(0x08 | 0x04 | (keepColor ? 0 : 0x20));
	}
	const body = concat(chunks);
	const size = body.length + 4;
	const header = new Uint8Array([0x52, 0x49, 0x46, 0x46, size & 0xff, (size >> 8) & 0xff, (size >> 16) & 0xff, (size >>> 24) & 0xff, 0x57, 0x45, 0x42, 0x50]);
	return concat([header, body]);
}

/** Colours and everything else that decides how the picture looks stay as they are. */
export function stripJpeg2000(b: Uint8Array): Uint8Array {
	const picture = (data: Uint8Array) => {
		const { segments, tiles } = jp2Settings(data);
		return concat([data.subarray(0, 2), ...segments.filter(({ marker }) => marker !== JP2_COMMENT).map(({ start, end }) => data.subarray(start, end)), data.subarray(tiles)]);
	};
	if (b[0] === 0xff) return picture(b);
	return concat(
		jp2Boxes(b).filter(({ type }) => !JP2_ABOUT.has(type)).flatMap(({ type, start, body, end }) => {
			if (type !== 'jp2c') return [b.subarray(start, end)];
			const data = picture(b.subarray(body, end));
			const head = new Uint8Array(8);
			new DataView(head.buffer).setUint32(0, data.length + 8);
			head.set(b.subarray(start + 4, start + 8), 4);
			return [head, data];
		})
	);
}

export function stripMetadata(b: Uint8Array, keepColor = true): Uint8Array | null {
	if (isJpeg(b)) return stripJpeg(b, keepColor);
	if (isPng(b)) return stripPng(b, keepColor);
	if (isWebp(b)) return stripWebp(b, keepColor);
	return null;
}

/** A photo that a tool passes on as it is, only without where, when and with what it was taken, just like a new copy. */
export async function withoutMetadata(file: TFile): Promise<TFile> {
	try {
		const bytes = await bytesOf(file);
		// Only a JPEG can go without its metadata and still say which way up it goes.
		const turned = !isJpeg(bytes) && (readMetadata(bytes).orientation ?? 1) !== 1;
		const plain = turned ? null : stripMetadata(bytes);
		if (plain) return { ...file, blob: new Blob([u8Part(plain)], { type: file.type }) };
	} catch {
		// Too damaged to be taken apart.
	}
	return file;
}

/** What a JPEG's segments about where, when and with what it was taken start with, after their marker and length. */
const ABOUT = [[0xe1, 'Exif\0\0'], [0xe1, 'http://ns.adobe.com/'], [0xed, 'Photoshop 3.0\0']] as const;

/**
 * The same for photos in a finished PDF that holds them as they came. Overwrites their details with zeros where they are, so
 * nothing in the PDF moves, and its references, tags and PDF/A claim stay right.
 */
export function blankPhotos(pdf: Uint8Array): void {
	for (let o = pdf.indexOf(0xff); o >= 0; o = pdf.indexOf(0xff, o + 1)) {
		const about = ABOUT.find(([marker, start]) => pdf[o + 1] === marker && startsWithAscii(pdf, o + 4, start));
		if (about) pdf.fill(0, o + 4 + about[1].length, o + 2 + ((pdf[o + 2]! << 8) | pdf[o + 3]!));
	}
}
