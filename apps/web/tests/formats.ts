import { createCipheriv, createHmac, pbkdf2Sync } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { crc32, deflateSync, inflateRawSync, inflateSync } from 'node:zlib';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

// Readers and writers for checking what the tools produce, written from the format specs and sharing
// no code with the app, so a test can't pass just because the app agrees with itself.

/** An archive fixture shared with the unit tests (see packages/tools/test/fixtures/archives/README.md). */
export const fixture = (name: string): Buffer =>
	readFileSync(`../../packages/tools/test/fixtures/archives/${name}`);

/**
 * Fail on any WCAG 2.2 AA violation axe can detect on the page as it is now. Like the "… has no detectable
 * accessibility violations" tests, it runs in Chromium and on phones, not in desktop WebKit: axe's results
 * barely depend on the engine. `placed`: controls that must lie where a document or picture has them, however
 * small and close together. WCAG lets those off the size of a touch target, and axe can't tell.
 */
export async function expectAccessible(page: Page, placed?: string): Promise<void> {
	if (test.info().project.name === 'webkit') return;
	await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
	// Wait for focus scrolling to settle before axe measures targets passing under the sticky bars.
	await page.waitForFunction(async () => {
		await document.fonts.ready;
		const y = scrollY;
		await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
		return scrollY === y;
	});
	// A target scrolled halfway under the header, the phone's tab bar or a tool's main button isn't a small target.
	const bars = page.locator('header.top, nav.tabbar, .run.pinned');
	await bars.evaluateAll((all) => all.forEach((bar) => (bar.style.position = 'static')));
	const all = new AxeBuilder({ page }).withTags([
		'wcag2a',
		'wcag2aa',
		'wcag21a',
		'wcag21aa',
		'wcag22aa'
	]);
	const { violations } = await (placed ? all.disableRules('target-size') : all).analyze();
	if (placed) {
		const others = new AxeBuilder({ page }).withRules('target-size').exclude(placed);
		violations.push(...(await others.analyze()).violations);
	}
	await bars.evaluateAll((all) => all.forEach((bar) => bar.style.removeProperty('position')));
	expect(
		violations.map(
			(v) => `${v.id}: ${v.nodes.length} × ${v.help} — ${v.nodes[0]?.target.join(' ')}`
		)
	).toEqual([]);
}

// ── Images ─────────────────────────────────────────────────────────

/** An RGBA PNG whose pixels come from `pixel(x, y)`. */
export function pixelPng(
	width: number,
	height: number,
	pixel: (x: number, y: number) => [number, number, number, number]
): Buffer {
	const stride = width * 4 + 1;
	const raw = Buffer.alloc(stride * height);
	for (let y = 0; y < height; y++)
		for (let x = 0; x < width; x++) raw.set(pixel(x, y), y * stride + 1 + x * 4);
	const chunk = (type: string, data: Buffer) => {
		const len = Buffer.alloc(4);
		len.writeUInt32BE(data.length);
		const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
		const crc = Buffer.alloc(4);
		crc.writeUInt32BE(crc32(body));
		return Buffer.concat([len, body, crc]);
	};
	const ihdr = Buffer.alloc(13);
	ihdr.writeUInt32BE(width, 0);
	ihdr.writeUInt32BE(height, 4);
	ihdr[8] = 8;
	ihdr[9] = 6;
	return Buffer.concat([
		Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
		chunk('IHDR', ihdr),
		chunk('IDAT', deflateSync(raw)),
		chunk('IEND', Buffer.alloc(0))
	]);
}

/** Width and height from a PNG's IHDR. */
export function pngSize(png: Buffer): { width: number; height: number } {
	expect(png.subarray(1, 4).toString('latin1')).toBe('PNG');
	return { width: png.readUInt32BE(16), height: png.readUInt32BE(20) };
}

/** Decode an image in the page and read RGBA pixels at the given points. */
export async function imagePixels(
	page: Page,
	image: Buffer,
	points: [number, number][]
): Promise<{ width: number; height: number; pixels: number[][] }> {
	return page.evaluate(
		async ({ b64, points }) => {
			const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
			const bmp = await createImageBitmap(new Blob([bytes]), {
				premultiplyAlpha: 'none',
				colorSpaceConversion: 'none'
			});
			const canvas = new OffscreenCanvas(bmp.width, bmp.height);
			const g = canvas.getContext('2d')!;
			g.drawImage(bmp, 0, 0);
			return {
				width: bmp.width,
				height: bmp.height,
				pixels: points.map(([x, y]) => Array.from(g.getImageData(x, y, 1, 1).data))
			};
		},
		{ b64: image.toString('base64'), points }
	);
}

/** Images inside a .ico file (ICONDIR + entries). */
export function icoImages(ico: Buffer): { width: number; height: number; data: Buffer }[] {
	expect(ico.readUInt16LE(0), 'ICO reserved field').toBe(0);
	expect(ico.readUInt16LE(2), 'ICO type (1 = icon)').toBe(1);
	return Array.from({ length: ico.readUInt16LE(4) }, (_, i) => {
		const e = 6 + i * 16;
		const size = ico.readUInt32LE(e + 8);
		const offset = ico.readUInt32LE(e + 12);
		return {
			width: ico[e] || 256,
			height: ico[e + 1] || 256,
			data: ico.subarray(offset, offset + size)
		};
	});
}

// ── Archives ───────────────────────────────────────────────────────

export interface ZipEntry {
	name: string;
	encrypted: boolean;
	/** WinZip AES strength: 1 = AES-128, 2 = AES-192, 3 = AES-256. */
	aes?: number;
	data: Buffer;
}

/**
 * Read a ZIP the way an unzip tool does: stored or deflated entries, WinZip AES and ZipCrypto
 * encryption with `password`, verifying password checks, AES authentication codes and CRCs.
 */
export function readZip(zip: Buffer, password?: string): ZipEntry[] {
	let eocd = zip.length - 22;
	while (eocd >= 0 && zip.readUInt32LE(eocd) !== 0x06054b50) eocd--;
	if (eocd < 0) throw new Error('not a ZIP file');
	const count = zip.readUInt16LE(eocd + 10);
	let p = zip.readUInt32LE(eocd + 16);
	const entries: ZipEntry[] = [];
	for (let i = 0; i < count; i++) {
		if (zip.readUInt32LE(p) !== 0x02014b50) throw new Error('bad central directory');
		const flags = zip.readUInt16LE(p + 8);
		let method = zip.readUInt16LE(p + 10);
		const time = zip.readUInt16LE(p + 12);
		const crc = zip.readUInt32LE(p + 16);
		const size = zip.readUInt32LE(p + 20);
		const n = zip.readUInt16LE(p + 28);
		const e = zip.readUInt16LE(p + 30);
		const c = zip.readUInt16LE(p + 32);
		const local = zip.readUInt32LE(p + 42);
		const name = zip.subarray(p + 46, p + 46 + n).toString('utf8');
		const extra = zip.subarray(p + 46 + n, p + 46 + n + e);
		p += 46 + n + e + c;
		if (zip.readUInt32LE(local) !== 0x04034b50) throw new Error(`${name}: bad local header`);
		const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
		let data = zip.subarray(start, start + size);
		const encrypted = (flags & 1) === 1;
		let aes: number | undefined;
		if (encrypted) {
			if (password === undefined) throw new Error(`${name} is encrypted`);
			if (method === 99) {
				const field = extraField(extra, 0x9901);
				if (!field || field.subarray(2, 4).toString('latin1') !== 'AE')
					throw new Error(`${name}: missing AES extra field`);
				aes = field[4]!;
				method = field.readUInt16LE(5);
				data = aesDecrypt(data, password, aes);
			} else {
				// The last header byte checks the password: the CRC's high byte, or the time's with a data descriptor.
				const check = flags & 8 ? time >>> 8 : crc >>> 24;
				data = zipCryptoDecrypt(data, password, check);
			}
		}
		const body =
			method === 0 ? Buffer.from(data) : method === 8 ? inflateRawSync(data) : unsupported(method);
		if (crc !== 0 && crc32(body) !== crc) throw new Error(`${name}: CRC mismatch`);
		if (name.endsWith('/')) continue;
		entries.push({ name, encrypted, aes, data: body });
	}
	return entries;
}

function unsupported(method: number): never {
	throw new Error(`compression method ${method} isn't supported by this reader`);
}

function extraField(extra: Buffer, id: number): Buffer | null {
	for (let i = 0; i + 4 <= extra.length;) {
		const size = extra.readUInt16LE(i + 2);
		if (extra.readUInt16LE(i) === id) return extra.subarray(i + 4, i + 4 + size);
		i += 4 + size;
	}
	return null;
}

/** WinZip AE-1/AE-2: PBKDF2-HMAC-SHA1 keys, AES in CTR mode (little-endian counter from 1), HMAC-SHA1. */
function aesDecrypt(data: Buffer, password: string, strength: number): Buffer {
	const keyLen = [0, 16, 24, 32][strength];
	if (!keyLen) throw new Error(`unknown AES strength ${strength}`);
	const saltLen = keyLen / 2;
	const salt = data.subarray(0, saltLen);
	const verifier = data.subarray(saltLen, saltLen + 2);
	const body = data.subarray(saltLen + 2, data.length - 10);
	const mac = data.subarray(data.length - 10);
	const keys = pbkdf2Sync(password, salt, 1000, keyLen * 2 + 2, 'sha1');
	if (!keys.subarray(keyLen * 2).equals(verifier)) throw new Error('wrong password');
	const check = createHmac('sha1', keys.subarray(keyLen, keyLen * 2))
		.update(body)
		.digest();
	if (!check.subarray(0, 10).equals(mac)) throw new Error('AES authentication code mismatch');
	const cipher = createCipheriv(`aes-${keyLen * 8}-ecb`, keys.subarray(0, keyLen), null);
	cipher.setAutoPadding(false);
	const counter = Buffer.alloc(16);
	const out = Buffer.alloc(body.length);
	for (let i = 0; i < body.length; i += 16) {
		for (let j = 0; j < 16; j++) {
			counter[j] = (counter[j]! + 1) & 0xff;
			if (counter[j] !== 0) break;
		}
		const stream = cipher.update(counter);
		for (let k = 0; k < 16 && i + k < body.length; k++) out[i + k] = body[i + k]! ^ stream[k]!;
	}
	return out;
}

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
	let c = n;
	for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
	return c >>> 0;
});
const crcStep = (crc: number, byte: number) =>
	(CRC_TABLE[(crc ^ byte) & 0xff]! ^ (crc >>> 8)) >>> 0;

/** Traditional PKWARE encryption (ZipCrypto). */
function zipCryptoDecrypt(data: Buffer, password: string, check: number): Buffer {
	const keys = [0x12345678, 0x23456789, 0x34567890];
	const update = (byte: number) => {
		keys[0] = crcStep(keys[0]!, byte);
		keys[1] = (Math.imul((keys[1]! + (keys[0] & 0xff)) >>> 0, 134775813) + 1) >>> 0;
		keys[2] = crcStep(keys[2]!, keys[1] >>> 24);
	};
	for (const b of Buffer.from(password, 'utf8')) update(b);
	const plain = Buffer.alloc(data.length);
	for (let i = 0; i < data.length; i++) {
		const t = (keys[2]! | 2) & 0xffff;
		plain[i] = data[i]! ^ (((t * (t ^ 1)) >>> 8) & 0xff);
		update(plain[i]!);
	}
	if (plain[11] !== (check & 0xff)) throw new Error('wrong password');
	return plain.subarray(12);
}

// ── PDF ────────────────────────────────────────────────────────────

// WinAnsi bytes that differ from Latin-1.
const WIN_ANSI: Record<number, string> = {
	0x80: '€',
	0x85: '…',
	0x91: '‘',
	0x92: '’',
	0x93: '“',
	0x94: '”',
	0x95: '•',
	0x96: '–',
	0x97: '—'
};

/** All that's in a PDF, seen or not: every object, with nothing compressed or in hexadecimal. */
export async function pdfInside(pdf: Uint8Array): Promise<string> {
	const { PDFDocument, PDFName, PDFRawStream } = await import('@cantoo/pdf-lib');
	const { context } = await PDFDocument.load(pdf, { updateMetadata: false });
	const objects = context.enumerateIndirectObjects().map(([, object]) => {
		if (!(object instanceof PDFRawStream)) return String(object);
		const packed = String(object.dict.get(PDFName.of('Filter'))).includes('Flate');
		const data = packed ? inflateSync(object.contents) : Buffer.from(object.contents);
		return `${object.dict.toString()} ${data.toString('latin1')}`;
	});
	return [...objects, String(context.trailerInfo.Info)]
		.join('\n')
		.replace(/<((?:[\dA-F]{2})+)>/gi, (_, hex: string) =>
			Buffer.from(hex, 'hex').toString('latin1').replaceAll('\0', '')
		);
}

/** Text shown by Tj operators in a PDF's Flate-compressed content streams (enough for pdf-lib output). */
/**
 * A PDF's text as pdf.js reads it (as copying or searching it would), lines ending in a newline: also text in
 * embedded fonts with ToUnicode maps, which pdfText below doesn't decode.
 */
/** Each piece of text in a PDF, where its baseline starts, in points from the bottom left of its page. */
export async function pdfjsPieces(
	pdf: Uint8Array
): Promise<{ text: string; x: number; y: number }[]> {
	const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
	const task = getDocument({ data: new Uint8Array(pdf), useSystemFonts: false });
	const doc = await task.promise;
	const pieces: { text: string; x: number; y: number }[] = [];
	for (let i = 1; i <= doc.numPages; i++)
		for (const item of (await (await doc.getPage(i)).getTextContent()).items)
			if ('str' in item && item.str.trim()) {
				const [x, y] = (item.transform as number[]).slice(4) as [number, number];
				pieces.push({ text: item.str.trim(), x, y });
			}
	await task.destroy();
	return pieces;
}

export async function pdfjsText(pdf: Uint8Array): Promise<string> {
	const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
	const task = getDocument({ data: new Uint8Array(pdf), useSystemFonts: false });
	const doc = await task.promise;
	let text = '';
	for (let i = 1; i <= doc.numPages; i++) {
		const content = await (await doc.getPage(i)).getTextContent({ disableNormalization: true });
		for (const item of content.items)
			if ('str' in item) text += item.str + (item.hasEOL ? '\n' : '');
		text += '\n';
	}
	await task.destroy();
	return text;
}

export function pdfText(pdf: Buffer): string {
	const source = pdf.toString('latin1');
	const lines: string[] = [];
	for (const m of source.matchAll(/stream\r?\n/g)) {
		const start = m.index + m[0].length;
		const end = source.indexOf('endstream', start);
		let content: string;
		try {
			content = inflateSync(pdf.subarray(start, end)).toString('latin1');
		} catch {
			continue;
		}
		for (const t of content.matchAll(/<([0-9A-Fa-f]*)>\s*Tj|\(((?:\\.|[^\\)])*)\)\s*Tj/g)) {
			const bytes =
				t[1] !== undefined
					? Buffer.from(t[1], 'hex')
					: Buffer.from(t[2]!.replace(/\\(.)/g, '$1'), 'latin1');
			lines.push(Array.from(bytes, (b) => WIN_ANSI[b] ?? String.fromCharCode(b)).join(''));
		}
	}
	return lines.join('\n');
}
