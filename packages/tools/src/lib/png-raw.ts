/**
 * PNG as it is in the file: its pieces with their checksums, and the numbers of its pixels. A browser changes some of those
 * when it draws them, and refuses pictures that are damaged.
 */
import { Inflate, strToU8, zlibSync } from 'fflate';
import { ToolError } from '@tiffin/core';
import { crc32 } from './office-package';

const SIGN = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
/** More pixels than this take more memory than a phone has. */
export const PIXELS_MOST = 64_000_000;

export interface PngPiece {
	type: string;
	/** Where it starts in the file, with its length, and how many bytes of data it has. */
	at: number;
	length: number;
	/** Whether its checksum fits. */
	sound: boolean;
}

export interface PngHeader {
	width: number;
	height: number;
	/** Bits for each number. */
	depth: number;
	/** 0 grey, 2 colour, 3 palette, 4 grey and alpha, 6 colour and alpha. */
	colour: number;
	interlaced: boolean;
}

export interface Png {
	header: PngHeader;
	pieces: PngPiece[];
	/** Where the picture ends, if it does. */
	end?: number;
	/** The first eight bytes aren't the ones of a PNG, but the rest is. */
	unsigned: boolean;
}

/** The numbers of a picture, row by row. */
export interface Raster {
	width: number;
	height: number;
	/** What each pixel has: rgb, rgba, l for grey, la, or p for a number in the palette. */
	channels: string;
	depth: number;
	samples: Uint8Array | Uint16Array;
	palette?: Uint8Array;
}

const u32 = (b: Uint8Array, at: number) => ((b[at]! << 24) | (b[at + 1]! << 16) | (b[at + 2]! << 8) | b[at + 3]!) >>> 0;
const big = (value: number) => Uint8Array.from([value >>> 24, value >>> 16, value >>> 8, value]);
const CHANNELS: Record<number, string> = { 0: 'l', 2: 'rgb', 3: 'p', 4: 'la', 6: 'rgba' };
const DEPTHS: Record<number, number[]> = { 0: [1, 2, 4, 8, 16], 2: [8, 16], 3: [1, 2, 4, 8], 4: [8, 16], 6: [8, 16] };

export const joinBytes = (parts: Uint8Array[]): Uint8Array<ArrayBuffer> => {
	const out = new Uint8Array(parts.reduce((sum, { length }) => sum + length, 0));
	let at = 0;
	for (const part of parts) {
		out.set(part, at);
		at += part.length;
	}
	return out;
};

/** Nothing when it isn't a PNG. */
export function readPng(bytes: Uint8Array): Png | null {
	if (bytes.length < 33 || String.fromCharCode(...bytes.subarray(12, 16)) !== 'IHDR' || u32(bytes, 8) !== 13) return null;
	const [depth, colour] = [bytes[24]!, bytes[25]!];
	const header = { width: u32(bytes, 16), height: u32(bytes, 20), depth, colour, interlaced: bytes[28] === 1 };
	if (!DEPTHS[colour]?.includes(depth)) return null;
	const png: Png = { header, pieces: [], unsigned: SIGN.some((byte, i) => bytes[i] !== byte) };
	for (let at = 8; at + 12 <= bytes.length; ) {
		const length = u32(bytes, at);
		const type = String.fromCharCode(...bytes.subarray(at + 4, at + 8));
		if (!/^[A-Za-z]{4}$/.test(type) || at + 12 + length > bytes.length) break;
		png.pieces.push({ type, at, length, sound: crc32(bytes.subarray(at + 4, at + 8 + length)) === u32(bytes, at + 8 + length) });
		at += 12 + length;
		if (type === 'IEND') {
			png.end = at;
			break;
		}
	}
	return png;
}

export const pieceData = (bytes: Uint8Array, { at, length }: PngPiece): Uint8Array => bytes.subarray(at + 8, at + 8 + length);

/** Everything that can be unpacked, even if the data is damaged further on. */
export function unpack(data: Uint8Array, most = Infinity): Uint8Array {
	const parts: Uint8Array[] = [];
	let size = 0;
	// Each byte can become a thousand. Taken in at once, they'd go far beyond a small limit.
	const step = Math.min(65_536, Math.max(1024, Math.ceil(most / 1024)));
	// Two bytes of zlib's own come first. Its checksum at the end doesn't matter here.
	const inflate = new Inflate((part) => {
		if (size < most) parts.push(part);
		size += part.length;
	});
	try {
		for (let at = 2; at < data.length && size < most; at += step) inflate.push(data.subarray(at, at + step), at + step >= data.length);
	} catch {
		// What came before the damage is good.
	}
	return joinBytes(parts).subarray(0, most);
}

/** Bytes of a row, without the one that says how it's written. */
const rowBytes = (width: number, { depth, colour }: PngHeader) => Math.ceil((width * CHANNELS[colour]!.length * depth) / 8);

/** The data of the picture, still row by row as it was written. Nothing if it's too large to be shown. */
export function pictureData(bytes: Uint8Array, png: Png): Uint8Array {
	const { width, height } = png.header;
	if (width * Math.max(1, height) > PIXELS_MOST) return new Uint8Array(0);
	// Four times as many rows as it says can hide, and what's more isn't a picture.
	const most = (rowBytes(width, png.header) + 1) * Math.min(height * 4 + 4096, Math.ceil(PIXELS_MOST / Math.max(1, width))) + 64;
	return unpack(joinBytes(png.pieces.filter(({ type }) => type === 'IDAT').map((piece) => pieceData(bytes, piece))), most);
}

/** How many rows the data has for this width, whatever the header says. */
export const rowsIn = (data: Uint8Array, header: PngHeader): number => (header.interlaced ? header.height : Math.floor(data.length / (rowBytes(header.width, header) + 1)));

const paeth = (a: number, b: number, c: number) => {
	const [pa, pb, pc] = [Math.abs(b - c), Math.abs(a - c), Math.abs(a + b - 2 * c)];
	return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
};

/** Takes back what was done to each row to make it smaller. Gives the rows and where the data goes on. */
function rows(data: Uint8Array, from: number, size: number, height: number, step: number): { out: Uint8Array; at: number } {
	const out = new Uint8Array(size * height);
	let at = from;
	for (let y = 0; y < height && at < data.length; y++) {
		const filter = data[at++]!;
		const row = y * size;
		out.set(data.subarray(at, at + size), row);
		at += size;
		if (!filter) continue;
		for (let i = 0; i < size; i++) {
			const left = i >= step ? out[row + i - step]! : 0;
			const up = y ? out[row - size + i]! : 0;
			const corner = y && i >= step ? out[row - size + i - step]! : 0;
			out[row + i]! += filter === 1 ? left : filter === 2 ? up : filter === 3 ? (left + up) >> 1 : filter === 4 ? paeth(left, up, corner) : 0;
		}
	}
	return { out, at };
}

/** Where the pixels of an interlaced picture go: first column and row, and steps. */
const PASSES = [[0, 0, 8, 8], [4, 0, 8, 8], [0, 4, 4, 8], [2, 0, 4, 4], [0, 2, 2, 4], [1, 0, 2, 2], [0, 1, 1, 2]] as const;

/** The pixels, from data that `pictureData` unpacked. Rows that are missing stay empty. */
export function readRaster(data: Uint8Array, header: PngHeader, palette?: Uint8Array): Raster {
	const { width, height, depth, colour } = header;
	const channels = CHANNELS[colour]!;
	const each = channels.length;
	if (!width || !height || width * height > PIXELS_MOST) throw new ToolError('The image may be too large for this device.', 'Try a smaller image, or use a desktop computer.');
	const samples = depth === 16 ? new Uint16Array(width * height * each) : new Uint8Array(width * height * each);
	const step = Math.max(1, (each * depth) >> 3);
	let at = 0;
	for (const [x0, y0, dx, dy] of header.interlaced ? PASSES : [[0, 0, 1, 1] as const]) {
		const [across, down] = [Math.ceil((width - x0) / dx), Math.ceil((height - y0) / dy)];
		if (across < 1 || down < 1) continue;
		const size = rowBytes(across, header);
		const read = rows(data, at, size, down, step);
		at = read.at;
		const { out } = read;
		if (depth === 8 && dx === 1 && dy === 1) {
			samples.set(out);
			continue;
		}
		for (let y = 0; y < down; y++)
			for (let x = 0; x < across; x++)
				for (let c = 0; c < each; c++) {
					const n = x * each + c;
					const row = y * size;
					const value = depth === 8 ? out[row + n]! : depth === 16 ? (out[row + n * 2]! << 8) | out[row + n * 2 + 1]! : (out[row + ((n * depth) >> 3)]! >> (8 - depth - ((n * depth) & 7))) & ((1 << depth) - 1);
					samples[((y0 + y * dy) * width + x0 + x * dx) * each + c] = value;
				}
	}
	return { width, height, channels, depth, samples, ...(palette && { palette }) };
}

const piece = (type: string, data: Uint8Array) => {
	const body = joinBytes([strToU8(type), data]);
	return joinBytes([big(data.length), body, big(crc32(body))]);
};

/** The same file with this size in its header, and with checksums that fit. */
export function repairPng(bytes: Uint8Array, png: Png, { width, height }: { width: number; height: number }): Uint8Array<ArrayBuffer> {
	const parts: Uint8Array[] = [Uint8Array.from(SIGN)];
	for (const part of png.pieces) {
		const data = pieceData(bytes, part).slice();
		if (part.type === 'IHDR') {
			data.set(big(width), 0);
			data.set(big(height), 4);
		}
		parts.push(piece(part.type, data));
	}
	if (png.end === undefined) parts.push(piece('IEND', new Uint8Array(0)));
	return joinBytes(parts);
}

/**
 * The size that the header's checksum was made for, if another one is there now. Somebody who changes the height to hide
 * part of a picture often forgets the checksum.
 */
export function sizeByChecksum(bytes: Uint8Array): { width: number; height: number } | null {
	const wanted = u32(bytes, 29);
	const head = bytes.slice(12, 29);
	const fits = (width: number, height: number) => {
		head.set(big(width), 4);
		head.set(big(height), 8);
		return crc32(head) === wanted;
	};
	const [width, height] = [u32(bytes, 16), u32(bytes, 20)];
	for (let other = 1; other < 65_536; other++) {
		if (fits(width, other)) return { width, height: other };
		if (fits(other, height)) return { width: other, height };
	}
	for (let w = 1; w <= 2048; w++) for (let h = 1; h <= 2048; h++) if (fits(w, h)) return { width: w, height: h };
	return null;
}

async function deflate(data: Uint8Array): Promise<Uint8Array> {
	if (!('CompressionStream' in globalThis)) return zlibSync(data, { level: 6 });
	return new Uint8Array(await new Response(new Blob([data as BlobPart]).stream().pipeThrough(new CompressionStream('deflate'))).arrayBuffer());
}

/** A PNG of 8-bit rgb or rgba pixels, with exactly these numbers. */
export async function writePng({ width, height, channels, samples }: Raster): Promise<Uint8Array<ArrayBuffer>> {
	const each = channels.length;
	const size = width * each;
	const out = new Uint8Array((size + 1) * height);
	const tries = Array.from({ length: 5 }, () => new Uint8Array(size));
	for (let y = 0; y < height; y++) {
		const row = y * size;
		// Of the five ways to write a row, the one with the smallest numbers packs best.
		let [best, least] = [0, Infinity];
		for (let filter = 0; filter < 5; filter++) {
			const line = tries[filter]!;
			let sum = 0;
			for (let i = 0; i < size && sum < least; i++) {
				const left = i >= each ? samples[row + i - each]! : 0;
				const up = y ? samples[row - size + i]! : 0;
				const corner = y && i >= each ? samples[row - size + i - each]! : 0;
				const value = (samples[row + i]! - (filter === 0 ? 0 : filter === 1 ? left : filter === 2 ? up : filter === 3 ? (left + up) >> 1 : paeth(left, up, corner))) & 255;
				line[i] = value;
				sum += value < 128 ? value : 256 - value;
			}
			if (sum < least) [best, least] = [filter, sum];
		}
		out[y * (size + 1)] = best;
		out.set(tries[best]!, y * (size + 1) + 1);
	}
	const header = joinBytes([big(width), big(height), Uint8Array.from([8, each === 4 ? 6 : 2, 0, 0, 0])]);
	return joinBytes([Uint8Array.from(SIGN), piece('IHDR', header), piece('IDAT', await deflate(out)), piece('IEND', new Uint8Array(0))]);
}
