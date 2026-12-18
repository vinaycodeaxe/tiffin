import { phrase, renameFile, type RunFn } from '@tiffin/core';
import { getOcrWorker } from '../lib/ocr';
import { decodeImage, toCanvas } from '../lib/image';
import { makeFile, str } from '../lib/util';

export const run: RunFn = async (files, params, ctx) => {
	const f = files[0]!;
	ctx.log('Loading the on-device OCR engine…');
	const worker = await getOcrWorker(str(params.lang, 'eng'), ctx.assetUrl, (p, status) => {
		if (status.includes('recogniz')) ctx.progress(p, 'Reading text');
	});
	// Decode in the browser first so HEIC/WebP/AVIF all work.
	const bitmap = await decodeImage(f, ctx.device);
	const canvas = toCanvas(bitmap);
	bitmap.close();
	const png = await canvas.convertToBlob({ type: 'image/png' });
	const result = await worker.recognize(png);
	const text = result.data.text.trim();
	const words = text ? text.split(/\s+/).length : 0;
	ctx.log(
		words
			? phrase('Found {words} words (confidence {confidence}%)', { words, confidence: Math.round(result.data.confidence) })
			: 'No text found in this image.'
	);
	return [makeFile(renameFile(f.name, { ext: 'txt' }), 'text/plain', text + '\n')];
};
