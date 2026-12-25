import { phrase, maxPixels, ToolError, type DeviceInfo, type TFile } from '@tiffin/core';
import { imageSizeFromHeader } from './imagesize';

export type ImageFormat = 'jpeg' | 'png' | 'webp' | 'avif';

export const FORMAT_MIME: Record<ImageFormat, string> = {
	jpeg: 'image/jpeg',
	png: 'image/png',
	webp: 'image/webp',
	avif: 'image/avif'
};
export const FORMAT_EXT: Record<ImageFormat, string> = { jpeg: 'jpg', png: 'png', webp: 'webp', avif: 'avif' };

export function formatFromMime(mime: string): ImageFormat | null {
	switch (mime) {
		case 'image/jpeg':
			return 'jpeg';
		case 'image/png':
			return 'png';
		case 'image/webp':
			return 'webp';
		case 'image/avif':
			return 'avif';
		default:
			return null;
	}
}

/** Output format for "keep original": lossless-ish formats that browsers can't write become PNG/JPEG. */
export function keepFormat(mime: string, hasAlpha: boolean): ImageFormat {
	return formatFromMime(mime) ?? (hasAlpha ? 'png' : 'jpeg');
}

type Canvas2D = OffscreenCanvasRenderingContext2D;

export function createCanvas(width: number, height: number): OffscreenCanvas {
	if (typeof OffscreenCanvas === 'undefined') {
		throw new ToolError('This browser can\u2019t process images in the background.', 'Please update your browser.');
	}
	return new OffscreenCanvas(Math.max(1, Math.round(width)), Math.max(1, Math.round(height)));
}

export function ctx2d(canvas: OffscreenCanvas): Canvas2D {
	const c = canvas.getContext('2d', { willReadFrequently: false });
	if (!c) throw new ToolError('Could not create an image canvas.', 'The image may be too large for this device.');
	return c;
}

export function percentageSize(width: number, height: number, percent: number, device: DeviceInfo) {
	const w = Math.max(1, Math.round(width * percent / 100));
	const h = Math.max(1, Math.round(height * percent / 100));
	if (!(percent >= 1 && percent <= 400) || Math.max(w, h) > 20_000 || w * h > maxPixels(device.platform))
		throw new ToolError('That scale is outside the image limits. Try a smaller percentage.');
	return { w, h };
}

/** Mask after scaling and padding so the radius refers to the final pixels. */
export function roundCorners(canvas: OffscreenCanvas, percent: number) {
	const { width, height } = canvas;
	const g = ctx2d(canvas);
	g.save();
	g.setTransform(1, 0, 0, 1, 0, 0);
	g.globalCompositeOperation = 'destination-in';
	g.fillStyle = '#000';
	g.beginPath();
	g.roundRect(0, 0, width, height, Math.min(width, height) * percent / 100);
	g.fill();
	g.restore();
}

/** Decode any browser-supported image (plus HEIC via libheif) with a pixel cap. */
export async function decodeImage(file: TFile, device: DeviceInfo): Promise<ImageBitmap> {
	const head = new Uint8Array(await file.blob.slice(0, 256 * 1024).arrayBuffer());
	const size = imageSizeFromHeader(head);
	const cap = maxPixels(device.platform);
	if (size && size.width * size.height > cap) {
		throw new ToolError(
			phrase('“{name}” is {width}×{height} pixels — too large to open safely on this device.', {
				name: file.name,
				width: size.width,
				height: size.height
			}),
			'Try a smaller image, or use a desktop computer.'
		);
	}
	const isHeic = /image\/hei[cf]/.test(file.type);
	try {
		return await createImageBitmap(file.blob, { imageOrientation: 'from-image' });
	} catch (e) {
		if (isHeic) return decodeHeic(file, cap);
		throw new ToolError(
			phrase("Couldn't open “{name}” as an image.", { name: file.name }),
			'The format may not be supported in this browser, or the file is damaged.'
		);
	}
}

interface HeifImage {
	get_width(): number;
	get_height(): number;
	display(target: ImageData, cb: (data: ImageData | null) => void): void;
	free?(): void;
}

async function decodeHeic(file: TFile, cap: number): Promise<ImageBitmap> {
	// LGPL, 2 MB (WebAssembly inside), loaded on demand. As a file rather than a chunk, pages and workers load
	// the same one (vite.config.ts gives their assets the same names), so it downloads and caches once.
	const { default: url } = await import('libheif-js/libheif-wasm/libheif-bundle.mjs?url');
	const mod = (await import(/* @vite-ignore */ url)) as {
		default: () => { HeifDecoder: new () => { decode(b: Uint8Array): HeifImage[] } };
	};
	const libheif = mod.default();
	const decoder = new libheif.HeifDecoder();
	const images = decoder.decode(new Uint8Array(await file.blob.arrayBuffer()));
	const image = images[0];
	if (!image) throw new ToolError(phrase("Couldn't read “{name}” as a HEIC photo.", { name: file.name }));
	const width = image.get_width();
	const height = image.get_height();
	if (width * height > cap) throw new ToolError(phrase('“{name}” is too large to open safely on this device.', { name: file.name }));
	const imageData = new ImageData(width, height);
	await new Promise<void>((resolve, reject) =>
		image.display(imageData, (d) => (d ? resolve() : reject(new ToolError(phrase("Couldn't decode “{name}”.", { name: file.name })))))
	);
	for (const img of images) img.free?.();
	return createImageBitmap(imageData);
}

export function hasAlpha(source: CanvasImageSource, width: number, height: number): boolean {
	// Sample a downscaled copy: fast and good enough to decide PNG vs JPEG.
	const w = Math.min(width, 256);
	const h = Math.min(height, 256);
	const c = createCanvas(w, h);
	const g = ctx2d(c);
	g.drawImage(source, 0, 0, w, h);
	const data = g.getImageData(0, 0, w, h).data;
	for (let i = 3; i < data.length; i += 4) if (data[i]! < 255) return true;
	return false;
}

/**
 * High-quality resize: halve repeatedly for big downscales (avoids aliasing), then finish with
 * `imageSmoothingQuality: 'high'`.
 */
export function resizeTo(source: CanvasImageSource & { width: number; height: number }, width: number, height: number): OffscreenCanvas {
	let src: CanvasImageSource & { width: number; height: number } = source;
	let sw = source.width;
	let sh = source.height;
	while (sw / 2 >= width && sh / 2 >= height && sw > 1 && sh > 1) {
		const c = createCanvas(Math.max(1, Math.floor(sw / 2)), Math.max(1, Math.floor(sh / 2)));
		const g = ctx2d(c);
		g.imageSmoothingQuality = 'high';
		g.drawImage(src, 0, 0, c.width, c.height);
		src = c;
		sw = c.width;
		sh = c.height;
	}
	const out = createCanvas(width, height);
	const g = ctx2d(out);
	g.imageSmoothingQuality = 'high';
	g.drawImage(src, 0, 0, out.width, out.height);
	return out;
}

export function toCanvas(bitmap: ImageBitmap): OffscreenCanvas {
	const c = createCanvas(bitmap.width, bitmap.height);
	ctx2d(c).drawImage(bitmap, 0, 0);
	return c;
}

/** Paint a solid background under transparent pixels (needed for JPEG). */
export function flatten(canvas: OffscreenCanvas, color = '#ffffff'): OffscreenCanvas {
	const out = createCanvas(canvas.width, canvas.height);
	const g = ctx2d(out);
	g.fillStyle = color;
	g.fillRect(0, 0, out.width, out.height);
	g.drawImage(canvas, 0, 0);
	return out;
}

/**
 * Encode pixels. JPEG uses MozJPEG (smaller than the browser encoder), WebP/AVIF use WASM encoders
 * (Safari can't encode WebP via canvas), PNG uses the native encoder.
 */
export async function encodeImage(canvas: OffscreenCanvas, format: ImageFormat, quality = 82, background = '#ffffff'): Promise<Blob> {
	const q = Math.max(1, Math.min(100, Math.round(quality)));
	if (format === 'png') return canvas.convertToBlob({ type: 'image/png' });
	const source = format === 'jpeg' ? flatten(canvas, background) : canvas;
	const data = ctx2d(source).getImageData(0, 0, source.width, source.height);
	if (format === 'jpeg') {
		const { encode } = await import('@jsquash/jpeg');
		const buf = await encode(data, { quality: q, progressive: true, optimize_coding: true });
		return new Blob([buf], { type: 'image/jpeg' });
	}
	if (format === 'webp') {
		const { encode } = await import('@jsquash/webp');
		const buf = await encode(data, { quality: q });
		return new Blob([buf], { type: 'image/webp' });
	}
	const { encode } = await import('@jsquash/avif');
	const buf = await encode(data, { quality: Math.round(q * 0.75), speed: 7 });
	return new Blob([buf], { type: 'image/avif' });
}

/** Lossless PNG optimisation (slower; used by "compress" for PNGs). */
export async function optimizePng(blob: Blob, level = 2): Promise<Blob> {
	const { optimise } = await import('@jsquash/oxipng');
	const out = await optimise(await blob.arrayBuffer(), { level, interlace: false });
	return new Blob([out], { type: 'image/png' });
}

/**
 * Find the highest quality whose encoded size fits `targetBytes` (binary search).
 * Returns the smallest attempt if even the lowest quality is too big.
 */
export async function encodeToTarget(
	canvas: OffscreenCanvas,
	format: Exclude<ImageFormat, 'png'>,
	targetBytes: number,
	background?: string,
	onTry?: (quality: number, bytes: number) => void
): Promise<{ blob: Blob; quality: number; fits: boolean }> {
	let lo = 5;
	let hi = 95;
	let best: { blob: Blob; quality: number } | null = null;
	let smallest: { blob: Blob; quality: number } | null = null;
	for (let i = 0; i < 7 && lo <= hi; i++) {
		const q = Math.round((lo + hi) / 2);
		const blob = await encodeImage(canvas, format, q, background);
		onTry?.(q, blob.size);
		if (!smallest || blob.size < smallest.blob.size) smallest = { blob, quality: q };
		if (blob.size <= targetBytes) {
			best = { blob, quality: q };
			lo = q + 1;
		} else {
			hi = q - 1;
		}
	}
	if (best) return { ...best, fits: true };
	return { ...(smallest as { blob: Blob; quality: number }), fits: false };
}

/**
 * Like `encodeToTarget`, for a form that also sets a minimum. Above quality 95 a file grows for no visible gain, so
 * that is used only to clear the minimum. Nothing is ever added to a file: it can still come out too small.
 */
export async function encodeToRange(
	canvas: OffscreenCanvas,
	format: Exclude<ImageFormat, 'png'>,
	minBytes: number,
	maxBytes: number,
	background?: string,
	onTry?: (quality: number, bytes: number) => void
): Promise<{ blob: Blob; quality: number; fits: boolean }> {
	let best = await encodeToTarget(canvas, format, maxBytes, background, onTry);
	while (best.fits && best.blob.size < minBytes && best.quality >= 95 && best.quality < 100) {
		const quality = best.quality + 1;
		const blob = await encodeImage(canvas, format, quality, background);
		onTry?.(quality, blob.size);
		if (blob.size > maxBytes) break;
		best = { blob, quality, fits: true };
	}
	return best;
}

/**
 * A grid of the image's own pixels (longest side ≤ `maxSide`), in sRGB, for colour analysis. Sampled
 * rather than resampled: smoothing blends neighbours into colours that aren't in the image, and some
 * filters (WebKit's on Linux) overshoot at edges.
 */
export function samplePixels(source: CanvasImageSource & { width: number; height: number }, maxSide = 160): ImageData {
	const s = Math.min(1, maxSide / Math.max(source.width, source.height));
	const canvas = createCanvas(Math.max(1, Math.round(source.width * s)), Math.max(1, Math.round(source.height * s)));
	const g = canvas.getContext('2d', { colorSpace: 'srgb', willReadFrequently: true });
	if (!g) throw new ToolError('Could not create an image canvas.', 'The image may be too large for this device.');
	g.imageSmoothingEnabled = false;
	g.drawImage(source, 0, 0, canvas.width, canvas.height);
	return g.getImageData(0, 0, canvas.width, canvas.height, { colorSpace: 'srgb' });
}
