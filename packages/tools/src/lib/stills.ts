import { maxPixels, phrase, sniffMime, STILL_IMAGE_TYPES, ToolError, type DeviceInfo, type TFile } from '@tiffin/core';
import { MAX_AREA, MAX_SIDE } from './creator';
import { decodeImage } from './image';
import { imageSizeFromHeader } from './imagesize';
import { stillMB } from './still-limits';
import { throwIfAborted } from './util';

const MB = 1024 * 1024;
/** Some phones take photos of 108 or 200 megapixels. */
const JPEG_PIXELS = 210_000_000;
/** What a phone keeps whole: newer iPhones take photos of 24.5 megapixels. */
const PHONE_PIXELS = 25_200_000;

export interface Size { width: number; height: number }

/** The largest picture that opens as it is. A larger one opens smaller. */
export interface StillLimit {
	side?: number;
	area?: number;
	/** Only to a half, a third, a quarter and so on. Each new pixel is then the mean of whole old ones, as in a phone's camera. */
	even?: boolean;
}

export function stillArea(device: DeviceInfo) {
	if (device.memoryBudget <= 256 * MB) return 2_000_000;
	return device.platform === 'desktop' ? MAX_AREA : 4_000_000;
}

/** For a preview that follows every change of a setting, and for results that never show more. */
export const previewLimit = (device: DeviceInfo): StillLimit => ({ side: MAX_SIDE, area: stillArea(device) });

/** For a result made of the picture's own pixels, in a tool that holds `copies` of all of them. */
export function wholeLimit(device: DeviceInfo, copies = 2, bigCanvas = hasBigCanvas): StillLimit {
	const { platform, memoryBudget } = device;
	const desktop = platform === 'desktop';
	let area = Math.min(desktop ? maxPixels(platform) : PHONE_PIXELS, memoryBudget / (12 * copies));
	// Chrome on Android opens a picture with at most a 25th of the phone's memory, or 3 megapixels with 1 GB. It shrinks
	// larger ones without a word.
	if (platform === 'android') area = Math.min(area, memoryBudget <= 256 * MB ? 3 * MB : memoryBudget / 32);
	if (platform === 'ios' && area > SMALL_CANVAS && !bigCanvas()) area = SMALL_CANVAS;
	return { side: desktop ? 16_384 : 8192, area, even: true };
}

const SMALL_CANVAS = 4096 * 4096;
let big: boolean | undefined;

/** Before version 18, Safari on a phone or tablet leaves a canvas of more than 4096 × 4096 pixels blank, without an error. */
function hasBigCanvas(): boolean {
	if (big !== undefined) return big;
	const canvas = document.createElement('canvas');
	try {
		canvas.width = 4096;
		canvas.height = 4097;
		const g = canvas.getContext('2d', { willReadFrequently: true });
		g?.fillRect(4095, 4096, 1, 1);
		big = !!g && g.getImageData(4095, 4096, 1, 1).data[3] === 255;
	} catch {
		big = false;
	} finally {
		canvas.width = canvas.height = 0;
	}
	return big;
}

/** The size at which a picture opens. */
export function shrink({ width, height }: Size, { side = Infinity, area = Infinity, even }: StillLimit): Size {
	let scale = Math.min(1, side / Math.max(width, height), Math.sqrt(area / (width * height)));
	if (even) scale = 1 / Math.ceil(1 / scale);
	return { width: Math.max(1, Math.floor(width * scale)), height: Math.max(1, Math.floor(height * scale)) };
}

/** APNG must place acTL before the first IDAT. Don't silently take just frame one. */
function animatedPng(head: Uint8Array) {
	const view = new DataView(head.buffer, head.byteOffset, head.length);
	for (let at = 8; at + 8 <= head.length; at += 12 + view.getUint32(at)) {
		const type = view.getUint32(at + 4);
		if (type === 0x6163544c) return true; // acTL
		if (type === 0x49444154) return false; // IDAT
	}
	throw new ToolError('Could not verify this PNG is a still image. Try a copy with less metadata.');
}

/** A picture that opens here only with fewer pixels, which a tool for exact pixels leaves to the person. */
export class LargeStill extends ToolError {}

const tooLarge = (name: string, { width, height }: Size) =>
	phrase('“{name}” is {width}×{height} pixels — too large to open safely on this device.', { name, width, height });

interface CheckedStill {
	file: TFile;
	/** Its size in the file. */
	stored: Size;
	/** The same size the right way round, given how the browser shows it. */
	upright(shown: Size): Size;
}

/** All that can be known, and refused, before any pixels are read. */
async function checkStill(input: File | TFile, device: DeviceInfo, signal: AbortSignal): Promise<CheckedStill> {
	const blob = 'blob' in input ? input.blob : input;
	if (blob.size > stillMB * 1e6) throw new ToolError(phrase('Use images up to {stillMB} MB each.', { stillMB }));
	const head = new Uint8Array(await blob.slice(0, 256 * 1024).arrayBuffer());
	throwIfAborted(signal);
	const type = sniffMime(head);
	if (!STILL_IMAGE_TYPES.includes(type)) throw new ToolError('Choose a still JPEG, PNG or WebP image.');
	// Some phones store a second picture or a depth map before the size.
	const stored = imageSizeFromHeader(head) ?? imageSizeFromHeader(new Uint8Array(await blob.arrayBuffer()));
	if (!stored?.width || !stored.height) throw new ToolError('Could not read the image dimensions. Try another still image.');
	if (
		(type === 'image/png' && animatedPng(head)) ||
		(type === 'image/webp' && head[15] === 0x58 && (head[20]! & 2))
	) throw new ToolError('Animated images are not supported. Choose one still per file.');

	const file = { name: input.name, type, blob: blob.slice(0, blob.size, type) };
	// Only a JPEG can be read at a smaller size. Other pictures have to fit into memory first.
	const most = type === 'image/jpeg' ? JPEG_PIXELS : Math.min(maxPixels(device.platform), device.memoryBudget / 12);
	if (stored.width * stored.height > most)
		throw new ToolError(tooLarge(file.name, stored), 'Try a smaller image, or use a desktop computer.');
	if (typeof createImageBitmap !== 'function') throw new ToolError('This browser cannot decode images. Try a newer browser.');
	return {
		file,
		stored,
		// Phones often store a photo sideways. The browser turns it, but on Android it can report fewer pixels than there are.
		upright: (shown) =>
			shown.width > shown.height === stored.width > stored.height
				? { width: stored.width, height: stored.height }
				: { width: stored.height, height: stored.width }
	};
}

/** An `<img>` knows its size before any pixels are read, and reads only as many as it's asked to draw. */
async function load({ file, upright }: CheckedStill, signal: AbortSignal) {
	const source = new Image();
	const url = URL.createObjectURL(file.blob);
	const release = () => {
		URL.revokeObjectURL(url);
		source.removeAttribute('src');
	};
	try {
		await new Promise((resolve, reject) => {
			source.onload = resolve;
			source.onerror = () =>
				reject(
					new ToolError(
						phrase("Couldn't open “{name}” as an image.", { name: file.name }),
						'The format may not be supported in this browser, or the file is damaged.'
					)
				);
			source.src = url;
		});
		throwIfAborted(signal);
		return { source, size: upright({ width: source.naturalWidth, height: source.naturalHeight }), release };
	} catch (error) {
		release();
		throw error;
	}
}

/** Draws it as large as the limit allows. Half of 48 megapixels takes a quarter of the memory that createImageBitmap() needs. */
async function draw(still: CheckedStill, signal: AbortSignal, limit: StillLimit, exact = false) {
	const { source, size, release } = await load(still, signal);
	const canvas = document.createElement('canvas');
	try {
		if (exact) throw new LargeStill(tooLarge(still.file.name, size));
		Object.assign(canvas, shrink(size, limit));
		const g = canvas.getContext('2d', { willReadFrequently: true, colorSpace: 'srgb' });
		if (!g) throw new ToolError('Could not create a canvas. Try a smaller image or another browser.');
		g.imageSmoothingQuality = 'high';
		g.drawImage(source, 0, 0, canvas.width, canvas.height);
		return { g, size };
	} catch (error) {
		canvas.width = canvas.height = 0;
		throw error;
	} finally {
		release();
	}
}

/** Checks a picture and measures it, without reading its pixels. */
export async function measureStill(input: File | TFile, device: DeviceInfo, signal: AbortSignal) {
	const still = await checkStill(input, device, signal);
	const { size, release } = await load(still, signal);
	release();
	return { file: still.file, size };
}

/** For a result made of the picture's own pixels: straight onto the canvas it's made on, without another copy. */
export async function drawStill(input: File | TFile, device: DeviceInfo, signal: AbortSignal, limit: StillLimit) {
	return (await draw(await checkStill(input, device, signal), signal, limit)).g;
}

/**
 * Open a still picture, smaller if it's over the limit. `width` and `height` are its own size, however it opens. With
 * `exact`, a picture over the limit is refused as a `LargeStill`, for the person to decide.
 */
export async function openStill(
	input: File | TFile,
	device: DeviceInfo,
	signal: AbortSignal,
	limit = previewLimit(device),
	exact = false
): Promise<{ file: TFile; image: ImageBitmap } & Size> {
	const still = await checkStill(input, device, signal);
	const { file, stored } = still;
	let image: ImageBitmap;
	let size: Size;
	if (shrink(stored, limit).width === stored.width) {
		image = await decodeImage(file, device);
		size = still.upright(image);
	} else {
		const drawn = await draw(still, signal, limit, exact);
		const { canvas } = drawn.g;
		size = drawn.size;
		image = await createImageBitmap(canvas).finally(() => (canvas.width = canvas.height = 0));
	}
	if (signal.aborted) image.close();
	throwIfAborted(signal);
	return { file, image, ...size };
}
