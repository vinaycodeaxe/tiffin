/**
 * The print resolution written in JPG and PNG files. Only the fields that state it change: the picture data is copied
 * byte for byte.
 */
import { jpegSegments, startsWithAscii } from './exif';
import { setJpegDpi } from './jpeg';

const viewOf = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.byteLength);

/** Correct an EXIF block in place. A block without a resolution has nothing to contradict, so it gets none. */
function exifDpi(tiff: Uint8Array, dpi: number) {
	if (tiff.length < 8) return;
	const view = viewOf(tiff);
	const le = tiff[0] === 0x49;
	const ifd = view.getUint32(4, le);
	if (ifd + 2 > tiff.length) return;
	const end = Math.min(tiff.length - 12, ifd + 2 + 12 * (view.getUint16(ifd, le) - 1));
	for (let entry = ifd + 2; entry <= end; entry += 12) {
		const tag = view.getUint16(entry, le);
		if (tag === 0x0128) view.setUint16(entry + 8, 2, le); // Per inch, not per centimetre.
		else if (tag === 0x011a || tag === 0x011b) {
			const fraction = view.getUint32(entry + 8, le);
			if (fraction + 8 > tiff.length) continue;
			view.setUint32(fraction, dpi, le);
			view.setUint32(fraction + 4, 1, le);
		}
	}
}

/** Photoshop reads its own copy of the resolution first. Correct it in place, if there is one. */
function photoshopDpi(b: Uint8Array, dpi: number) {
	const view = viewOf(b);
	let at = 14; // After "Photoshop 3.0\0".
	while (at + 12 <= b.length && view.getUint32(at) === 0x3842494d) {
		const id = view.getUint16(at + 4);
		// The name is a length byte and text, and like the data it is padded to an even length.
		const size = at + 6 + ((b[at + 6]! + 2) & ~1);
		if (size + 4 > b.length) return;
		const data = size + 4;
		if (id === 0x03ed && data + 16 <= b.length)
			for (const axis of [data, data + 8]) {
				view.setUint32(axis, dpi * 65536);
				view.setUint16(axis + 4, 1);
			}
		at = data + ((view.getUint32(size) + 1) & ~1);
	}
}

/** A JPEG that stores red, green and blue says so by having no JFIF header: one would change its colours. */
function isRgb(bytes: Uint8Array): boolean {
	let adobe = false;
	let channels = 0;
	for (const { marker, start } of jpegSegments(bytes).segments) {
		if (marker === 0xe0 && startsWithAscii(bytes, start + 4, 'JFIF\0')) return false;
		if (marker === 0xee && startsWithAscii(bytes, start + 4, 'Adobe')) adobe = bytes[start + 15] === 0;
		if (marker >= 0xc0 && marker <= 0xc2) channels = bytes[start + 9]!;
	}
	return adobe && channels === 3;
}

function jpegDpi(bytes: Uint8Array<ArrayBuffer>, dpi: number): Uint8Array<ArrayBuffer> | null {
	try {
		if (isRgb(bytes)) return null;
	} catch {
		// Damaged further on: the header can still be set.
	}
	const out = setJpegDpi(bytes, dpi).slice();
	try {
		for (const { marker, start, end } of jpegSegments(out).segments) {
			if (marker === 0xe1 && startsWithAscii(out, start + 4, 'Exif\0\0')) exifDpi(out.subarray(start + 10, end), dpi);
			else if (marker === 0xed && startsWithAscii(out, start + 4, 'Photoshop 3.0\0')) photoshopDpi(out.subarray(start + 4, end), dpi);
		}
	} catch {
		// Damaged metadata that viewers skip as well: the main field is set.
	}
	return out;
}

function crc32(bytes: Uint8Array): number {
	let crc = ~0;
	for (const b of bytes) {
		crc ^= b;
		for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
	}
	return ~crc >>> 0;
}

function pngDpi(bytes: Uint8Array<ArrayBuffer>, dpi: number): Uint8Array<ArrayBuffer> {
	const view = viewOf(bytes);
	const seal = (chunk: Uint8Array) => {
		viewOf(chunk).setUint32(chunk.length - 4, crc32(chunk.subarray(4, -4)));
		return chunk;
	};
	const phys = new Uint8Array(21);
	const p = viewOf(phys);
	p.setUint32(0, 9);
	p.setUint32(4, 0x70485973); // pHYs
	const perMetre = Math.round(dpi / 0.0254);
	p.setUint32(8, perMetre);
	p.setUint32(12, perMetre);
	phys[16] = 1; // Per metre.

	const parts: Uint8Array[] = [bytes.subarray(0, 8)];
	for (let at = 8; at + 12 <= bytes.length; ) {
		const end = at + 12 + view.getUint32(at);
		const type = view.getUint32(at + 4);
		const chunk = bytes.subarray(at, end);
		if (type === 0x65584966) {
			// eXIf
			const copy = chunk.slice();
			exifDpi(copy.subarray(8, -4), dpi);
			parts.push(seal(copy));
		} else if (type !== 0x70485973) parts.push(chunk);
		if (type === 0x49484452) parts.push(seal(phys)); // After IHDR, so before the picture data.
		at = end;
	}
	const out = new Uint8Array(parts.reduce((n, part) => n + part.length, 0));
	let at = 0;
	for (const part of parts) {
		out.set(part, at);
		at += part.length;
	}
	return out;
}

/** The same file with another print resolution, or null if it has no place for one. */
export function setDpi(bytes: Uint8Array<ArrayBuffer>, type: string, dpi: number): Uint8Array<ArrayBuffer> | null {
	if (type === 'image/jpeg') return jpegDpi(bytes, dpi);
	if (type === 'image/png') return pngDpi(bytes, dpi);
	return null;
}
