import { phrase, sniffMime, STILL_IMAGE_TYPES, ToolError, type DeviceInfo, type TFile } from '@tiffin/core';
import { MAX_AREA, MAX_SIDE } from './creator';
import { decodeImage } from './image';
import { imageSizeFromHeader } from './imagesize';
import { stillMB } from './still-limits';
import { throwIfAborted } from './util';

export function stillArea(device: DeviceInfo) {
	if (device.memoryBudget <= 256 * 1024 * 1024) return 2_000_000;
	return device.platform === 'desktop' ? MAX_AREA : 4_000_000;
}

function checkSize(size: { width: number; height: number } | null, device: DeviceInfo) {
	if (!size?.width || !size.height) throw new ToolError('Could not read the image dimensions. Try another still image.');
	const max = stillArea(device);
	if (Math.max(size.width, size.height) > MAX_SIDE || size.width * size.height > max)
		throw new ToolError(
			phrase('Image too large. Use up to {MAX_SIDE} px per side and {value} megapixels on this device.', {
				MAX_SIDE,
				value: max / 1e6
			})
		);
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

export async function openStill(input: File | TFile, device: DeviceInfo, signal: AbortSignal) {
	const blob = 'blob' in input ? input.blob : input;
	if (blob.size > stillMB * 1e6) throw new ToolError(phrase('Use images up to {stillMB} MB each.', { stillMB }));
	const head = new Uint8Array(await blob.slice(0, 256 * 1024).arrayBuffer());
	throwIfAborted(signal);
	const type = sniffMime(head);
	if (!STILL_IMAGE_TYPES.includes(type)) throw new ToolError('Choose a still JPEG, PNG or WebP image.');
	checkSize(imageSizeFromHeader(head), device);
	if (
		(type === 'image/png' && animatedPng(head)) ||
		(type === 'image/webp' && head[15] === 0x58 && (head[20]! & 2))
	) throw new ToolError('Animated images are not supported. Choose one still per file.');
	if (typeof createImageBitmap !== 'function') throw new ToolError('This browser cannot decode images. Try a newer browser.');
	const file = { name: input.name, type, blob: blob.slice(0, blob.size, type) };
	const image = await decodeImage(file, device);
	try {
		throwIfAborted(signal);
		checkSize(image, device);
		return { file, image };
	} catch (error) {
		image.close();
		throw error;
	}
}
