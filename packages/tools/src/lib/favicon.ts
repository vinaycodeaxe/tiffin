/** Favicon helpers: ICO container, web app manifest and the HTML snippet. */

export interface IcoImage {
	width: number;
	height: number;
	/** PNG-encoded image data (PNG-in-ICO is supported by every current browser and Windows Vista+). */
	png: Uint8Array;
}

/** Pack PNG images into a .ico file. */
export function encodeIco(images: IcoImage[]): Uint8Array {
	const count = images.length;
	const headerSize = 6 + count * 16;
	const total = headerSize + images.reduce((n, i) => n + i.png.length, 0);
	const out = new Uint8Array(total);
	const v = new DataView(out.buffer);
	v.setUint16(0, 0, true); // reserved
	v.setUint16(2, 1, true); // 1 = icon
	v.setUint16(4, count, true);
	let offset = headerSize;
	images.forEach((img, i) => {
		const e = 6 + i * 16;
		v.setUint8(e, img.width >= 256 ? 0 : img.width);
		v.setUint8(e + 1, img.height >= 256 ? 0 : img.height);
		v.setUint8(e + 2, 0); // palette colours
		v.setUint8(e + 3, 0); // reserved
		v.setUint16(e + 4, 1, true); // colour planes
		v.setUint16(e + 6, 32, true); // bits per pixel
		v.setUint32(e + 8, img.png.length, true);
		v.setUint32(e + 12, offset, true);
		out.set(img.png, offset);
		offset += img.png.length;
	});
	return out;
}

export interface IcoEntry {
	width: number;
	height: number;
	bitCount: number;
	size: number;
	offset: number;
	png: boolean;
}

/** Parse an ICO directory (validates the header and that every entry lies inside the file). */
export function readIco(bytes: Uint8Array): IcoEntry[] {
	const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	if (bytes.length < 6 || v.getUint16(0, true) !== 0 || v.getUint16(2, true) !== 1) throw new Error('Not an ICO file');
	const count = v.getUint16(4, true);
	const entries: IcoEntry[] = [];
	for (let i = 0; i < count; i++) {
		const e = 6 + i * 16;
		const size = v.getUint32(e + 8, true);
		const offset = v.getUint32(e + 12, true);
		if (offset + size > bytes.length) throw new Error('ICO entry outside the file');
		entries.push({
			width: v.getUint8(e) || 256,
			height: v.getUint8(e + 1) || 256,
			bitCount: v.getUint16(e + 6, true),
			size,
			offset,
			png: bytes[offset] === 0x89 && bytes[offset + 1] === 0x50 && bytes[offset + 2] === 0x4e && bytes[offset + 3] === 0x47
		});
	}
	return entries;
}

export interface ManifestOptions {
	name: string;
	shortName?: string;
	themeColor: string;
	backgroundColor: string;
	/** URL prefix for the icon files, e.g. "/" or "/assets/icons/". */
	path: string;
}

/** Normalise a user-typed folder into a URL prefix ending in "/". */
export function iconPath(input: string): string {
	let p = input.trim().replace(/\\/g, '/');
	if (!p) return '/';
	if (!/^(https?:)?\/\//i.test(p) && !p.startsWith('/')) p = `/${p}`;
	return p.endsWith('/') ? p : `${p}/`;
}

export function webManifest(o: ManifestOptions): string {
	const path = iconPath(o.path);
	const name = o.name.trim() || 'My app';
	const short = (o.shortName ?? '').trim() || (name.length > 12 ? name.split(/\s+/)[0]!.slice(0, 12) : name);
	return (
		JSON.stringify(
			{
				name,
				short_name: short,
				icons: [
					{ src: `${path}icon-192.png`, sizes: '192x192', type: 'image/png' },
					{ src: `${path}icon-512.png`, sizes: '512x512', type: 'image/png' },
					{ src: `${path}icon-maskable-512.png`, sizes: '512x512', type: 'image/png', purpose: 'maskable' }
				],
				theme_color: o.themeColor,
				background_color: o.backgroundColor,
				display: 'standalone'
			},
			null,
			2
		) + '\n'
	);
}

const attr = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

export function faviconHtml(o: { path: string; svg: boolean; themeColor: string }): string {
	const p = attr(iconPath(o.path));
	return [
		`<link rel="icon" href="${p}favicon.ico" sizes="16x16 32x32 48x48">`,
		...(o.svg ? [`<link rel="icon" href="${p}favicon.svg" type="image/svg+xml">`] : []),
		`<link rel="apple-touch-icon" href="${p}apple-touch-icon.png">`,
		`<link rel="manifest" href="${p}site.webmanifest">`,
		`<meta name="theme-color" content="${attr(o.themeColor)}">`,
		''
	].join('\n');
}

/** Where the artwork goes inside a square icon of `size` px: contain-fit with padding (fraction of the side). */
export function placeArtwork(srcW: number, srcH: number, size: number, padding: number): { x: number; y: number; w: number; h: number } {
	const inner = size * (1 - 2 * Math.max(0, Math.min(0.45, padding)));
	const s = inner / Math.max(srcW, srcH);
	const w = srcW * s;
	const h = srcH * s;
	return { x: (size - w) / 2, y: (size - h) / 2, w, h };
}
