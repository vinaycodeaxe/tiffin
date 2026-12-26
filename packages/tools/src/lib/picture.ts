/**
 * Pictures for printing. JPEG and ordinary PNG files go into the PDF as they are, so nothing is compressed
 * a second time and a large photo takes no longer than a small one. Their metadata stays out, apart from the
 * colour profile: without it, photos from many phones would print duller than they look on screen.
 */
import {
	concatTransformationMatrix, drawObject, PDFHexString, PDFName, PDFStream, popGraphicsState, pushGraphicsState,
	type PDFDocument, type PDFPage, type PDFRef
} from '@cantoo/pdf-lib';
import { maxPixels, phrase, sniffMime, ToolError, type DeviceInfo, type TFile } from '@tiffin/core';
import { unzlibSync } from 'fflate';
import { jpegSegments, readMetadata, stripJpeg } from './exif';
import { decodeImage, resizeTo } from './image';
import type { Box } from './pdf-crop';
import { pictureTypes } from './print-limits';
import { bytesOf, throwIfAborted, u8Part } from './util';

export const PICTURE_MB = 60;

/** Compressed picture data a PDF can hold without decoding it. */
export type PictureData =
	| { type: 'jpeg'; bytes: Uint8Array; orientation: number; profile?: Uint8Array }
	| { type: 'flate'; bytes: Uint8Array; width: number; height: number; depth: number; channels: 1 | 3; palette?: Uint8Array; predicted: boolean; profile?: Uint8Array };

export interface Picture {
	name: string;
	/** Upright, in pixels. */
	width: number;
	height: number;
	/** The pixels in the PDF: fewer than that when a phone had to redraw a large photo. */
	stored: { width: number; height: number };
	data: PictureData;
	/** A copy up to 1,600 pixels wide or tall for the screen. */
	preview: Blob;
}

const u32 = (b: Uint8Array, o: number) => ((b[o]! << 24) | (b[o + 1]! << 16) | (b[o + 2]! << 8) | b[o + 3]!) >>> 0;
const ascii = (b: Uint8Array, o: number, length: number) => String.fromCharCode(...b.subarray(o, o + length));

function joined(parts: Uint8Array[]): Uint8Array {
	const all = new Uint8Array(parts.reduce((n, part) => n + part.length, 0));
	let at = 0;
	for (const part of parts) {
		all.set(part, at);
		at += part.length;
	}
	return all;
}

/** A JPEG's colour profile, which can be split over several numbered segments. */
export function jpegProfile(b: Uint8Array): Uint8Array | undefined {
	const parts = jpegSegments(b).segments
		.filter((s) => s.marker === 0xe2 && ascii(b, s.start + 4, 12) === 'ICC_PROFILE\0')
		.sort((one, two) => b[one.start + 16]! - b[two.start + 16]!)
		.map((s) => b.subarray(s.start + 18, s.end));
	return parts.length ? joined(parts) : undefined;
}

/**
 * A JPEG as it is, without quality loss, but also without its metadata. Null if it's too damaged to be taken apart.
 * `inside`: its colour profile stays in the photo. Tools that take pictures out of a PDF look for it there.
 */
export function jpegData(b: Uint8Array, inside = false): PictureData | null {
	try {
		return { type: 'jpeg', bytes: stripJpeg(b, inside), orientation: readMetadata(b).orientation ?? 1, profile: inside ? undefined : jpegProfile(b) };
	} catch {
		return null;
	}
}

/** PDF and PNG compress rows the same way, so an opaque PNG's image data fits a PDF as it is, unless it's stored turned. */
export function pngData(b: Uint8Array): PictureData | null {
	const depth = b[24]!;
	const colour = b[25]!;
	if (![0, 2, 3].includes(colour) || b[28] !== 0 || (readMetadata(b).orientation ?? 1) !== 1) return null;
	const parts: Uint8Array[] = [];
	let palette: Uint8Array | undefined;
	let profile: Uint8Array | undefined;
	for (let o = 8; o + 12 <= b.length; ) {
		const size = u32(b, o);
		const type = ascii(b, o + 4, 4);
		if (o + 12 + size > b.length) return null;
		const data = b.subarray(o + 8, o + 8 + size);
		if (type === 'tRNS') return null;
		if (type === 'PLTE') palette = data;
		if (type === 'iCCP') {
			try {
				// Its name, a zero and the compression method come first.
				profile = unzlibSync(data.subarray(data.indexOf(0) + 2));
			} catch {
				// A damaged profile is no reason to refuse the picture.
			}
		}
		if (type === 'IDAT') parts.push(data);
		if (type === 'IEND') break;
		o += 12 + size;
	}
	if (!parts.length || (colour === 3 && !palette)) return null;
	return {
		type: 'flate', bytes: joined(parts), width: u32(b, 16), height: u32(b, 20), depth,
		channels: colour === 2 ? 3 : 1, palette: colour === 3 ? palette : undefined, predicted: true, profile
	};
}

/** Pixels on white, compressed without loss a strip at a time so a big picture never needs a big canvas. */
async function flatten(image: ImageBitmap, signal: AbortSignal): Promise<PictureData> {
	const { width, height } = image;
	const stream = new CompressionStream('deflate');
	const done = new Response(stream.readable).arrayBuffer();
	const writer = stream.writable.getWriter();
	const strip = Math.max(1, Math.floor(4_000_000 / width));
	const canvas = new OffscreenCanvas(width, Math.min(strip, height));
	const g = canvas.getContext('2d', { willReadFrequently: true, colorSpace: 'srgb' });
	if (!g) throw new ToolError('Could not create an image canvas.', 'The image may be too large for this device.');
	for (let y = 0; y < height; y += strip) {
		throwIfAborted(signal);
		const rows = Math.min(strip, height - y);
		g.fillStyle = '#ffffff';
		g.fillRect(0, 0, width, rows);
		g.drawImage(image, 0, -y);
		const { data } = g.getImageData(0, 0, width, rows);
		const rgb = new Uint8Array(width * rows * 3);
		for (let i = 0, o = 0; i < data.length; i += 4) {
			rgb[o++] = data[i]!;
			rgb[o++] = data[i + 1]!;
			rgb[o++] = data[i + 2]!;
		}
		await writer.write(rgb);
	}
	await writer.close();
	return { type: 'flate', bytes: new Uint8Array(await done), width, height, depth: 8, channels: 3, predicted: false };
}

/** Phones limit a canvas to about this many pixels. It's still sharp on any sheet of paper. */
const PHONE_AREA = 16_000_000;

async function jpegCopy(image: ImageBitmap, { width, height }: Picture['stored']): Promise<PictureData> {
	const small = resizeTo(image, width, height);
	const canvas = new OffscreenCanvas(small.width, small.height);
	const g = canvas.getContext('2d');
	if (!g) throw new ToolError('Could not create an image canvas.', 'The image may be too large for this device.');
	g.fillStyle = '#ffffff';
	g.fillRect(0, 0, canvas.width, canvas.height);
	g.drawImage(small, 0, 0);
	const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.95 });
	return { type: 'jpeg', bytes: new Uint8Array(await blob.arrayBuffer()), orientation: 1 };
}

/** Open a picture for print. `side` is the most pixels worth keeping along its longer edge. */
export async function openPicture(file: TFile, device: DeviceInfo, signal: AbortSignal, side = Infinity): Promise<Picture> {
	if (file.blob.size > PICTURE_MB * 1e6) throw new ToolError(phrase('Choose a picture up to {size} MB.', { size: PICTURE_MB }));
	const bytes = await bytesOf(file);
	throwIfAborted(signal);
	const type = sniffMime(bytes.subarray(0, 512), file.name);
	if (!pictureTypes.includes(type)) throw new ToolError('Choose a JPEG, PNG, WebP, AVIF or HEIC picture.');
	const image = await decodeImage({ name: file.name, type, blob: new Blob([u8Part(bytes)], { type }) }, device);
	try {
		throwIfAborted(signal);
		const { width, height } = image;
		if (width * height > maxPixels(device.platform)) throw new ToolError('This picture has too many pixels for this device.');
		const small = resizeTo(image, ...fitWithin(width, height, 1600));
		const preview = await small.convertToBlob({ type: type === 'image/jpeg' ? 'image/jpeg' : 'image/png', quality: 0.9 });
		throwIfAborted(signal);
		let stored = { width, height };
		let data: PictureData | null = null;
		if (Math.max(width, height) <= side) {
			if (type === 'image/jpeg') data = jpegData(bytes);
			else if (type === 'image/png') data = pngData(bytes) ?? (await flatten(image, signal));
		}
		if (!data) {
			const scale = Math.min(1, side / Math.max(width, height), device.platform === 'desktop' ? 1 : Math.sqrt(PHONE_AREA / (width * height)));
			stored = { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
			data = await jpegCopy(image, stored);
		}
		throwIfAborted(signal);
		return { name: file.name, width, height, stored, data, preview };
	} finally {
		image.close();
	}
}

const fitWithin = (width: number, height: number, side: number): [number, number] => {
	const scale = Math.min(1, side / Math.max(width, height));
	return [Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale))];
};

/**
 * How a stored picture's square turns to stand upright, for each of the eight ways cameras record it. Rows
 * and columns follow a PDF matrix: x' = a·x + c·y + e and y' = b·x + d·y + f, with y running up.
 */
const UPRIGHT: Record<number, [number, number, number, number, number, number]> = {
	1: [1, 0, 0, 1, 0, 0],
	2: [-1, 0, 0, 1, 1, 0],
	3: [-1, 0, 0, -1, 1, 1],
	4: [1, 0, 0, -1, 0, 1],
	5: [0, -1, -1, 0, 1, 1],
	6: [0, -1, 1, 0, 0, 1],
	7: [0, 1, 1, 0, 0, 0],
	8: [0, 1, -1, 0, 1, 0]
};

export type DrawPicture = (page: PDFPage, box: Box) => void;

/** What a picture's numbers mean: its own profile if that fits them, or else the usual colours. */
function colours(doc: PDFDocument, channels: number | undefined, profile?: Uint8Array) {
	const usual = channels === 3 ? 'DeviceRGB' : 'DeviceGray';
	const fits = profile && ascii(profile, 36, 4) === 'acsp' && profile[8]! <= 4 && ascii(profile, 16, 4) === (channels === 3 ? 'RGB ' : 'GRAY');
	return fits ? ['ICCBased', doc.context.register(doc.context.flateStream(profile, { N: channels!, Alternate: usual }))] : usual;
}

/** Put a picture in a document once. The returned function draws it, upright, wherever it's needed. */
export async function embedPicture(doc: PDFDocument, data: PictureData): Promise<DrawPicture> {
	let ref: PDFRef;
	let turn = UPRIGHT[1]!;
	if (data.type === 'jpeg') {
		const image = await doc.embedJpg(data.bytes);
		ref = image.ref;
		turn = UPRIGHT[data.orientation] ?? turn;
		if (data.profile) {
			await image.embed();
			const { dict } = doc.context.lookup(ref, PDFStream);
			const key = PDFName.of('ColorSpace');
			const channels = { '/DeviceRGB': 3, '/DeviceGray': 1 }[String(dict.get(key))];
			if (channels) dict.set(key, doc.context.obj(colours(doc, channels, data.profile)));
		}
	} else {
		const { bytes, width, height, depth, channels, palette, predicted, profile } = data;
		const hex = palette && PDFHexString.of([...palette].map((n) => n.toString(16).padStart(2, '0')).join(''));
		ref = doc.context.register(doc.context.stream(bytes, {
			Type: 'XObject', Subtype: 'Image', Width: width, Height: height, BitsPerComponent: depth,
			ColorSpace: palette ? ['Indexed', colours(doc, 3, profile), palette.length / 3 - 1, hex!] : colours(doc, channels, profile),
			Filter: 'FlateDecode',
			...(predicted ? { DecodeParms: { Predictor: 15, Colors: channels, BitsPerComponent: depth, Columns: width } } : {})
		}));
	}
	const [a, b, c, d, e, f] = turn;
	return (page, box) => page.pushOperators(
		pushGraphicsState(),
		concatTransformationMatrix(a * box.width, b * box.height, c * box.width, d * box.height, box.x + e * box.width, box.y + f * box.height),
		drawObject(page.node.newXObject('Picture', ref)),
		popGraphicsState()
	);
}
