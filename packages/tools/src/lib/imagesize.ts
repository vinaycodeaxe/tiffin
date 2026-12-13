/** Read image dimensions from headers without decoding pixels (decompression-bomb guard). */
export function imageSizeFromHeader(b: Uint8Array): { width: number; height: number } | null {
	const u16be = (o: number) => ((b[o]! << 8) | b[o + 1]!) >>> 0;
	const u32be = (o: number) => ((b[o]! << 24) | (b[o + 1]! << 16) | (b[o + 2]! << 8) | b[o + 3]!) >>> 0;
	const u16le = (o: number) => (b[o]! | (b[o + 1]! << 8)) >>> 0;
	const u24le = (o: number) => (b[o]! | (b[o + 1]! << 8) | (b[o + 2]! << 16)) >>> 0;
	const tag = (o: number, s: string) => [...s].every((c, i) => b[o + i] === c.charCodeAt(0));

	// PNG: IHDR right after the signature.
	if (b.length >= 24 && b[0] === 0x89 && tag(1, 'PNG') && tag(12, 'IHDR')) {
		return { width: u32be(16), height: u32be(20) };
	}
	// GIF
	if (b.length >= 10 && tag(0, 'GIF8')) return { width: u16le(6), height: u16le(8) };
	// BMP
	if (b.length >= 26 && tag(0, 'BM')) {
		const w = (b[18]! | (b[19]! << 8) | (b[20]! << 16) | (b[21]! << 24)) >>> 0;
		const h = Math.abs(b[22]! | (b[23]! << 8) | (b[24]! << 16) | (b[25]! << 24));
		return { width: w, height: h };
	}
	// WebP
	if (b.length >= 30 && tag(0, 'RIFF') && tag(8, 'WEBP')) {
		if (tag(12, 'VP8X')) return { width: u24le(24) + 1, height: u24le(27) + 1 };
		if (tag(12, 'VP8 ')) return { width: u16le(26) & 0x3fff, height: u16le(28) & 0x3fff };
		if (tag(12, 'VP8L')) {
			const bits = (b[21]! | (b[22]! << 8) | (b[23]! << 16) | (b[24]! << 24)) >>> 0;
			return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
		}
	}
	// JPEG: walk segments to the first SOFn.
	if (b.length >= 4 && b[0] === 0xff && b[1] === 0xd8) {
		let o = 2;
		while (o + 9 < b.length) {
			if (b[o] !== 0xff) {
				o++;
				continue;
			}
			const marker = b[o + 1]!;
			if (marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01 || marker === 0xff) {
				o += marker === 0xff ? 1 : 2;
				continue;
			}
			const len = u16be(o + 2);
			const isSof = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
			if (isSof) return { width: u16be(o + 7), height: u16be(o + 5) };
			o += 2 + len;
		}
	}
	return null;
}
