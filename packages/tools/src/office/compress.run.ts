import { formatBytes, isLoadFailure, phrase, renameFile, uiLabel, type RunContext, type RunFn, type UiMessage } from '@tiffin/core';
import { unzlibSync } from 'fflate';
import { jpegSegments, orientationSegment, readMetadata } from '../lib/exif';
import { findPictures, joinDuplicates, openOffice, packOffice, partKind, setPicture, type PartKind, type PictureUse } from '../lib/office-package';
import { isOpaque, isPhoto, shrink, type Rgba } from '../lib/pixels';
import { bytesOf, makeFile, str, throwIfAborted, tick, u8Part } from '../lib/util';
import { scanZip } from '../lib/zip';

interface Level {
	/** Longest side, in pixels. */
	side: number;
	quality: number;
}

const LEVELS: Record<string, Level> = {
	high: { side: 2560, quality: 88 },
	balanced: { side: 1920, quality: 80 },
	strong: { side: 1280, quality: 65 }
};

/** Pictures this small have little to give. */
const SMALL = 12_000;

interface Smaller {
	data: Uint8Array;
	format: 'png' | 'jpeg';
}

const u16 = (b: Uint8Array, o: number) => (b[o]! << 8) | b[o + 1]!;
const u32 = (b: Uint8Array, o: number) => u16(b, o) * 65536 + u16(b, o + 2);
const join = (parts: Uint8Array[]) => {
	const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
	let at = 0;
	for (const part of parts) {
		out.set(part, at);
		at += part.length;
	}
	return out;
};
/** A copy in a buffer of its own, for WebAssembly. */
const own = (b: Uint8Array) => b.slice().buffer as ArrayBuffer;

function target({ width, height }: { width: number; height: number }, level: Level, use: PictureUse) {
	const scale = Math.min(1, level.side / use.shown / Math.max(width, height));
	// Not worth softening a picture for a few pixels.
	return scale > 0.9 ? null : { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

async function toJpeg(image: Rgba, quality: number, grey: boolean, extra: Uint8Array[]): Promise<Uint8Array> {
	const { default: encode } = await import('@jsquash/jpeg/encode.js');
	const bytes = new Uint8Array(await encode(image as ImageData, { quality, progressive: true, optimize_coding: true, color_space: grey ? 1 : 3 }));
	// After the start marker and the JFIF segment, which has to come first.
	const at = bytes[3] === 0xe0 ? 4 + u16(bytes, 4) : 2;
	return join([bytes.subarray(0, at), ...extra, bytes.subarray(at)]);
}

/** The quality a JPEG was saved with, from how coarsely it's stored. */
function jpegQuality(b: Uint8Array, tables: { start: number; end: number }[]): number {
	for (const { start, end } of tables)
		for (let o = start + 4; o < end; ) {
			const wide = b[o]! >> 4;
			const first = (b[o]! & 15) === 0;
			o++;
			let sum = 0;
			for (let i = 0; i < 64; i++, o += wide ? 2 : 1) sum += wide ? u16(b, o) : b[o]!;
			const scale = sum / 64 / 57.6;
			if (first) return scale <= 1 ? 100 - 50 * scale : 50 / scale;
		}
	return 100;
}

async function smallerJpeg(b: Uint8Array, level: Level, use: PictureUse, maxPixels: number): Promise<Smaller | null> {
	const { segments, scanStart } = jpegSegments(b);
	// Cut off part-way: decoding would make the missing part grey for good.
	let end = b.length - 2;
	while (end > scanStart && !(b[end] === 0xff && b[end + 1] === 0xd9)) end--;
	if (end <= scanStart) return null;
	const frame = segments.find((s) => s.marker >= 0xc0 && s.marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(s.marker));
	if (!frame) return null;
	const [depth, height, width, channels] = [b[frame.start + 4], u16(b, frame.start + 5), u16(b, frame.start + 7), b[frame.start + 9]];
	// Not CMYK: apps differ in how they show it.
	if (depth !== 8 || (channels !== 1 && channels !== 3) || width * height > maxPixels) return null;
	const size = target({ width, height }, level, use);
	if (!size && jpegQuality(b, segments.filter((s) => s.marker === 0xdb)) <= level.quality) return null;
	const { default: decode } = await import('@jsquash/jpeg/decode.js');
	let image: Rgba = await decode(own(b));
	if (size) image = shrink(image, size.width, size.height);
	// The pixels are as stored, so the colour profile and the way up still apply to them.
	const { orientation } = readMetadata(b);
	const profile = segments.filter((s) => s.marker === 0xe2 && String.fromCharCode(...b.subarray(s.start + 4, s.start + 15)) === 'ICC_PROFILE').map((s) => b.subarray(s.start, s.end));
	const data = await toJpeg(image, level.quality, channels === 1, [...(orientation && orientation > 1 ? [orientationSegment(orientation)] : []), ...profile]);
	return data.length < b.length * 0.9 ? { data, format: 'jpeg' } : null;
}

function pngChunks(b: Uint8Array): { type: string; start: number; end: number }[] {
	const chunks: { type: string; start: number; end: number }[] = [];
	for (let o = 8; o + 12 <= b.length; ) {
		const end = o + 12 + u32(b, o);
		chunks.push({ type: String.fromCharCode(...b.subarray(o + 4, o + 8)), start: o, end });
		o = end;
	}
	return chunks;
}

/** A PNG's colour profile as JPEG segments. */
function profileSegments(chunk: Uint8Array): Uint8Array[] {
	const data = chunk.subarray(8, chunk.length - 4);
	const profile = unzlibSync(data.subarray(data.indexOf(0) + 2));
	const size = 65_519;
	const count = Math.ceil(profile.length / size);
	return Array.from({ length: count }, (_, i) => {
		const part = profile.subarray(i * size, (i + 1) * size);
		const length = part.length + 16;
		return join([new Uint8Array([0xff, 0xe2, length >> 8, length & 255, ...new TextEncoder().encode('ICC_PROFILE'), 0, i + 1, count]), part]);
	});
}

async function smallerPng(b: Uint8Array, level: Level | null, use: PictureUse, photos: boolean, maxPixels: number): Promise<Smaller | null> {
	const chunks = pngChunks(b);
	const has = (type: string) => chunks.some((c) => c.type === type);
	const [width, height] = [u32(b, 16), u32(b, 20)];
	if (has('acTL') || width * height > maxPixels) return null;
	const { default: optimise } = await import('@jsquash/oxipng/optimise.js');
	const colours = chunks.filter((c) => ['iCCP', 'gAMA', 'cHRM', 'sRGB', 'cICP'].includes(c.type)).map((c) => b.subarray(c.start, c.end));
	/** The colour information, back where it was if packing left it out. */
	const coloured = (png: Uint8Array) => {
		const kept = pngChunks(png).map((c) => c.type);
		const missing = colours.filter((c) => !kept.includes(String.fromCharCode(...c.subarray(4, 8))));
		return missing.length ? join([png.subarray(0, 33), ...missing, png.subarray(33)]) : png;
	};
	// Packing takes a few seconds for the largest pictures, so those get a lighter pass.
	const options = { level: width * height > 6_000_000 ? 1 : 2, interlace: false, optimiseAlpha: false };
	const packed = async () => {
		const data = coloured(new Uint8Array(await optimise(own(b), options)));
		return data.length < b.length * 0.99 ? ({ data, format: 'png' } as const) : null;
	};
	if (!level || use.exact || has('cICP')) return packed();

	const { default: decode } = await import('@jsquash/png/decode.js');
	let image: Rgba = await decode(own(b));
	const size = target(image, level, use);
	if (size) image = shrink(image, size.width, size.height);
	if (photos && isPhoto(image) && isOpaque(image)) {
		const profile = chunks.find((c) => c.type === 'iCCP');
		const data = await toJpeg(image, level.quality, false, profile ? profileSegments(b.subarray(profile.start, profile.end)) : []);
		if (data.length < b.length * 0.5) return { data, format: 'jpeg' };
	}
	if (!size) return packed();
	const data = coloured(new Uint8Array(await optimise(new ImageData(new Uint8ClampedArray(image.data), image.width, image.height), options)));
	return data.length < b.length * 0.95 ? { data, format: 'png' } : packed();
}

/** Why a file stays large: what makes up most of it, if that's something this tool leaves alone. */
function whatsLeft(bytes: Uint8Array): UiMessage | null {
	const sizes = new Map<PartKind, number>();
	for (const e of scanZip(bytes) ?? []) sizes.set(partKind(e.name), (sizes.get(partKind(e.name)) ?? 0) + e.compressedSize);
	const [kind, size] = [...sizes].sort((a, b) => b[1] - a[1])[0] ?? ['content', 0];
	const labels: Partial<Record<PartKind, string>> = {
		media: uiLabel('Most of it is video or audio ({size}), which stays as it is.'),
		files: uiLabel('Most of it is embedded files ({size}), which stay as they are.'),
		fonts: uiLabel('Most of it is embedded fonts ({size}), which stay as they are.'),
		drawings: uiLabel('Most of it is EMF, WMF or SVG drawings ({size}), which stay as they are.')
	};
	const label = labels[kind];
	return label && size > 200_000 && size > bytes.length * 0.5 ? phrase(label, { size: formatBytes(size) }) : null;
}

export const run: RunFn = async (files, params, ctx: RunContext) => {
	const file = files[0]!;
	const original = await bytesOf(file);
	const office = openOffice(original, file.name);
	const level = LEVELS[str(params.level, 'balanced')] ?? null;
	const maxPixels = ctx.device.platform === 'desktop' ? 100_000_000 : 40_000_000;
	const pictures = findPictures(office);
	const total = pictures.size;
	const joined = joinDuplicates(office, pictures);
	let smaller = 0;
	let index = 0;
	for (const [part, use] of pictures) {
		throwIfAborted(ctx.signal);
		ctx.progress((index++ / pictures.size) * 0.9, phrase('Image {index} of {count}', { index, count: pictures.size }));
		const data = office.parts.get(part)!;
		if (data.length < SMALL) continue;
		await tick();
		let result: Smaller | null = null;
		try {
			// By what it is, not by what it's called: apps go by the content too.
			if (data[0] === 0xff && data[1] === 0xd8) result = level && !use.exact ? await smallerJpeg(data, level, use, maxPixels) : null;
			else if (u32(data, 0) === 0x89504e47) result = await smallerPng(data, level, use, params.photos !== false, maxPixels);
		} catch (e) {
			// A picture that can't be read stays as it is. Without the code that reads them, none could be.
			if (isLoadFailure(String(e))) throw e;
		}
		if (!result) continue;
		setPicture(office, part, result.data, result.format);
		smaller++;
	}
	throwIfAborted(ctx.signal);
	ctx.progress(0.92, 'Packing the file');
	await tick();
	const bytes = packOffice(office);
	if (bytes.length > original.length * 0.99) {
		ctx.log(phrase('“{name}” can’t get any smaller, so it’s unchanged.', { name: file.name }));
		const left = whatsLeft(original);
		if (left) ctx.log(left);
		return [file];
	}
	ctx.log(
		total
			? phrase('{name}: {smaller} of {total} picture(s) made smaller, {joined} duplicate(s) stored once.', { name: file.name, smaller, total, joined })
			: phrase('{name}: no pictures to shrink, so only the packing got tighter.', { name: file.name })
	);
	const left = whatsLeft(bytes);
	if (left) ctx.log(left);
	return [makeFile(renameFile(file.name, { suffix: 'compressed' }), file.type, u8Part(bytes))];
};
