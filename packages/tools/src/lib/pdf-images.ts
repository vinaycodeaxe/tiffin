import { PDFArray, PDFBool, PDFDict, PDFName, PDFNumber, PDFRawStream } from '@cantoo/pdf-lib';
import { phrase, ToolError, type TFile } from '@tiffin/core';
import { imageSizeFromHeader } from './imagesize';
import { unpredict } from './pdf-pixels';
import { requireEditable, type ReviewPdf } from './pdf-review';
import { canvasToBlob } from './pdfjs';
import { makeFile, throwIfAborted, tick, u8Part } from './util';

const n = PDFName.of;
const maxSide = 8192;
const maxPixels = 8_000_000;
const totalPixels = 32_000_000;
export const MAX_IMAGE_KIB = 32768;

interface Picture {
	id: number;
	width: number;
	height: number;
	pages: number[];
}

/** Only return image streams, never painted page rectangles or rendered text. */
export function imageObjects(pdf: ReviewPdf) {
	requireEditable(pdf);
	const { doc } = pdf;
	const images = new Map<PDFRawStream, Picture>();
	const masks = new Set<PDFRawStream>();
	const warnings: string[] = [];
	for (const [ref, object] of doc.context.enumerateIndirectObjects()) {
		if (!(object instanceof PDFRawStream) || object.dict.lookup(n('Subtype')) !== n('Image')) continue;
		if (images.size >= 256) throw new ToolError('More than 256 image objects. Split this PDF into smaller parts first.');
		for (const key of ['Mask', 'SMask']) {
			const mask = object.dict.lookup(n(key));
			if (mask instanceof PDFRawStream) masks.add(mask);
		}
		const dimension = (key: string) => {
			const v = object.dict.lookup(n(key));
			return v instanceof PDFNumber ? v.asNumber() : 0;
		};
		images.set(object, { id: ref.objectNumber, width: dimension('Width'), height: dimension('Height'), pages: [] });
	}
	// Resource dictionaries can be inherited or shared; a nested form may also refer back to its parent.
	let visited = 0;
	for (const [i, page] of doc.getPages().entries()) {
		const seen = new Set<PDFDict>();
		function collect(resources: PDFDict, depth: number) {
			if (seen.has(resources)) return;
			if (depth > 32) throw new ToolError('Too many nested PDF forms to inspect.');
			seen.add(resources);
			const objects = resources.lookup(n('XObject'));
			if (!objects) return;
			if (!(objects instanceof PDFDict)) throw new ToolError(phrase('Page {index} has unreadable image resources.', { index: i + 1 }));
			for (const key of objects.keys()) {
				if (++visited > 50_000) throw new ToolError('Too many PDF resources to inspect.');
				const object = objects.lookup(key);
				if (!(object instanceof PDFRawStream)) {
					if (warnings.length < 100) warnings.push(`Page ${i + 1}: an unreadable resource was skipped.`);
					continue;
				}
				const image = images.get(object);
				if (image && image.pages.at(-1) !== i + 1) image.pages.push(i + 1);
				if (object.dict.lookup(n('Subtype')) === n('Form')) {
					const nested = object.dict.lookup(n('Resources'));
					if (nested instanceof PDFDict) collect(nested, depth + 1);
				}
			}
		}
		const resources = page.node.Resources();
		if (resources) collect(resources, 0);
	}
	return { images, masks, warnings };
}

async function inflate(data: Uint8Array, size: number, signal: AbortSignal) {
	const reader = new Blob([u8Part(data)]).stream().pipeThrough(new DecompressionStream('deflate'), { signal }).getReader();
	const result = new Uint8Array(size);
	let offset = 0;
	try {
		for (;;) {
			throwIfAborted(signal);
			const { value, done } = await reader.read();
			if (done) break;
			if (offset + value.length > size) {
				await reader.cancel();
				throw new ToolError('Compressed data exceeds the declared dimensions.');
			}
			result.set(value, offset);
			offset += value.length;
		}
	} finally {
		reader.releaseLock();
	}
	if (offset !== size) throw new ToolError('Incomplete image data.');
	return result;
}

function single(dict: PDFDict, key: string) {
	const value = dict.lookup(n(key));
	if (!(value instanceof PDFArray)) return value;
	if (value.size() !== 1) throw new ToolError('Multiple image filters or parameter sets are not supported.');
	return value.lookup(0);
}

/** Decode only the supported samples, with an exact upper bound before decompression. */
export async function readImage(stream: PDFRawStream, { width, height }: Picture, signal: AbortSignal) {
	throwIfAborted(signal);
	const { dict, contents } = stream;
	if (![width, height].every((v) => Number.isInteger(v) && v > 0 && v <= maxSide) || width * height > maxPixels)
		throw new ToolError('Invalid dimensions or above 8 megapixels / 8,192 px per side.');
	if ((dict.has(n('ImageMask')) && dict.lookup(n('ImageMask')) !== PDFBool.False) ||
		['SMask', 'Mask', 'Decode', 'SMaskInData', 'F'].some((k) => dict.has(n(k))))
		throw new ToolError('Masks, custom decoding or external data are not supported.');
	const space = dict.lookup(n('ColorSpace'));
	const channels = space === n('DeviceRGB') ? 3 : space === n('DeviceGray') ? 1 : 0;
	if (!channels || dict.lookupMaybe(n('BitsPerComponent'), PDFNumber)?.asNumber() !== 8)
		throw new ToolError('Only 8-bit DeviceRGB and DeviceGray images are supported.');
	const filter = single(dict, 'Filter');
	const params = single(dict, 'DecodeParms');
	if (filter === n('DCTDecode')) {
		if (params) throw new ToolError('Custom JPEG decoding is not supported.');
		const size = imageSizeFromHeader(contents);
		if (contents[0] !== 0xff || contents[1] !== 0xd8 || size?.width !== width || size.height !== height)
			throw new ToolError('JPEG dimensions do not match the PDF.');
		return { jpeg: new Blob([u8Part(contents)], { type: 'image/jpeg' }) };
	}
	if (filter && filter !== n('FlateDecode')) throw new ToolError('Unsupported image filter. Use raw, Flate or JPEG.');
	if (params && !(params instanceof PDFDict)) throw new ToolError('Unreadable image parameters.');
	const parameter = (key: string, fallback: number) => params?.lookupMaybe(n(key), PDFNumber)?.asNumber() ?? fallback;
	const predictor = parameter('Predictor', 1);
	if (predictor !== 1 && (
		!Number.isInteger(predictor) || predictor < 10 || predictor > 15 ||
		parameter('Colors', 1) !== channels || parameter('Columns', 1) !== width || parameter('BitsPerComponent', 8) !== 8
	)) throw new ToolError('Unsupported row predictor or sample layout.');
	const stride = width * channels + (predictor === 1 ? 0 : 1);
	const size = height * stride;
	const decoded = filter ? await inflate(contents, size, signal) : contents;
	if (decoded.length !== size) throw new ToolError('Image data does not match the declared size.');
	if (predictor !== 1) {
		for (let i = 0; i < size; i += stride)
			if (decoded[i]! > 4) throw new ToolError('Unknown PNG row filter.');
	}
	return { samples: predictor === 1 ? decoded : unpredict(decoded, width, channels), channels };
}

async function encode(stream: PDFRawStream, picture: Picture, signal: AbortSignal) {
	const { width, height } = picture;
	const data = await readImage(stream, picture, signal);
	throwIfAborted(signal);
	if (data.jpeg) {
		const bitmap = await createImageBitmap(data.jpeg);
		bitmap.close();
		return data.jpeg;
	}
	const canvas = document.createElement('canvas');
	canvas.width = width;
	canvas.height = height;
	try {
		const ctx = canvas.getContext('2d');
		if (!ctx) throw new ToolError('Could not allocate a PNG canvas.');
		const image = ctx.createImageData(width, height);
		const { samples, channels } = data;
		for (let i = 0, j = 0; i < image.data.length; i += 4, j += channels) {
			image.data[i] = samples[j]!;
			image.data[i + 1] = samples[j + (channels === 1 ? 0 : 1)]!;
			image.data[i + 2] = samples[j + channels - 1]!;
			image.data[i + 3] = 255;
		}
		ctx.putImageData(image, 0, 0);
		return await canvasToBlob(canvas, 'image/png');
	} finally {
		canvas.width = canvas.height = 0;
	}
}

export async function exportImages(pdf: ReviewPdf, limitKiB: number, signal: AbortSignal) {
	throwIfAborted(signal);
	if (!Number.isInteger(limitKiB) || limitKiB < 1 || limitKiB > MAX_IMAGE_KIB)
		throw new ToolError('Choose a total output limit between 1 and 32,768 KiB.');
	const { images, masks, warnings } = imageObjects(pdf);
	const files: (Picture & { file: TFile })[] = [];
	let pixels = 0;
	let bytes = 0;
	for (const [stream, info] of images) {
		await tick();
		throwIfAborted(signal);
		try {
			if (masks.has(stream)) throw new ToolError('Mask only.');
			if (!info.pages.length) throw new ToolError('Not a page or form image resource.');
			const count = info.width * info.height;
			if (pixels + count > totalPixels) throw new ToolError('Over the 32 megapixel processing limit.');
			if (count > 0 && count <= maxPixels) pixels += count;
			const blob = await encode(stream, info, signal);
			throwIfAborted(signal);
			if (bytes + blob.size > limitKiB * 1024)
				throw new ToolError(phrase('{size} bytes would exceed the total output limit.', { size: blob.size.toLocaleString() }));
			bytes += blob.size;
			const ext = blob.type === 'image/jpeg' ? 'jpg' : 'png';
			files.push({ ...info, file: makeFile(`image-${info.id}.${ext}`, blob.type, blob) });
		} catch (e) {
			throwIfAborted(signal);
			warnings.push(`Image object ${info.id}: ${e instanceof ToolError ? e.message : 'Could not decode or encode this image.'}`);
		}
	}
	return { files, bytes, count: images.size, warnings };
}
