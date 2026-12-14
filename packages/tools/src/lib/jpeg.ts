/** Small JPEG container edits that don't touch the image data. */

/** Write the print resolution into a JPEG's JFIF header (inserting one if missing). */
export function setJpegDpi(bytes: Uint8Array<ArrayBuffer>, dpi: number): Uint8Array<ArrayBuffer> {
	if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return bytes;
	const d = Math.max(1, Math.min(65535, Math.round(dpi)));
	const isJfif = bytes[2] === 0xff && bytes[3] === 0xe0 && String.fromCharCode(...bytes.subarray(6, 11)) === 'JFIF\0';
	if (isJfif) {
		const out = bytes.slice();
		out[13] = 1;
		out[14] = d >> 8;
		out[15] = d & 0xff;
		out[16] = d >> 8;
		out[17] = d & 0xff;
		return out;
	}
	const app0 = new Uint8Array([0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 1, d >> 8, d & 0xff, d >> 8, d & 0xff, 0, 0]);
	const out = new Uint8Array(bytes.length + app0.length);
	out.set(bytes.subarray(0, 2), 0);
	out.set(app0, 2);
	out.set(bytes.subarray(2), 2 + app0.length);
	return out;
}

/** Pad a JPEG with comment segments up to `minBytes` (some forms reject very small files). */
export function padJpeg(bytes: Uint8Array<ArrayBuffer>, minBytes: number): Uint8Array<ArrayBuffer> {
	let missing = minBytes - bytes.length;
	if (missing <= 0 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return bytes;
	const segments: Uint8Array[] = [];
	while (missing > 0) {
		const body = Math.max(1, Math.min(65533, missing - 4));
		const seg = new Uint8Array(body + 4);
		seg[0] = 0xff;
		seg[1] = 0xfe;
		seg[2] = (body + 2) >> 8;
		seg[3] = (body + 2) & 0xff;
		seg.fill(0x20, 4);
		segments.push(seg);
		missing -= seg.length;
	}
	// After SOI and any APPn segments, so JFIF/EXIF headers stay first.
	let pos = 2;
	while (pos + 4 <= bytes.length && bytes[pos] === 0xff && bytes[pos + 1]! >= 0xe0 && bytes[pos + 1]! <= 0xef) {
		pos += 2 + ((bytes[pos + 2]! << 8) | bytes[pos + 3]!);
	}
	pos = Math.min(pos, bytes.length);
	const extra = segments.reduce((n, s) => n + s.length, 0);
	const out = new Uint8Array(bytes.length + extra);
	out.set(bytes.subarray(0, pos), 0);
	let at = pos;
	for (const s of segments) {
		out.set(s, at);
		at += s.length;
	}
	out.set(bytes.subarray(pos), at);
	return out;
}
