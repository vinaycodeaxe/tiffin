import { phrase, renameFile, ToolError, type RunFn, type TFile } from '@tiffin/core';
import { blocksToDocx, DOCX_MIME } from '../lib/docx';
import { decodeImage, toCanvas } from '../lib/image';
import { getOcrWorker } from '../lib/ocr';
import { readParagraphs } from '../lib/ocr-text';
import type { Block } from '../lib/pdf-layout';
import { makeFile, str, throwIfAborted } from '../lib/util';

export const run: RunFn = async (files, params, ctx) => {
	ctx.log('Loading the on-device OCR engine…');
	let done = 0;
	const worker = await getOcrWorker(str(params.lang, 'eng'), ctx.assetUrl, (p, status) => {
		if (status.includes('recogniz')) ctx.progress((done + p) / files.length, 'Reading text');
	});
	// Decode in the browser first so HEIC/WebP/AVIF all work.
	const picture = async (file: TFile) => {
		const bitmap = await decodeImage(file, ctx.device);
		const canvas = toCanvas(bitmap);
		bitmap.close();
		return canvas.convertToBlob({ type: 'image/png' });
	};
	const report = (text: string, confidence: number) => {
		const words = text.trim() ? text.trim().split(/\s+/).length : 0;
		ctx.log(words ? phrase('Found {words} words (confidence {confidence}%)', { words, confidence: Math.round(confidence) }) : 'No text found in this image.');
	};
	const f = files[0]!;

	if (str(params.format, 'txt') !== 'docx') {
		const { data } = await worker.recognize(await picture(f));
		report(data.text, data.confidence);
		return [makeFile(renameFile(f.name, { ext: 'txt' }), 'text/plain', data.text.trim() + '\n')];
	}

	const blocks: Block[] = [];
	for (const file of files) {
		throwIfAborted(ctx.signal);
		// Finds columns and straightens a page that was photographed at an angle, for this picture only.
		const { data } = await worker.recognize(await picture(file), { tessedit_pageseg_mode: '3', rotateAuto: true } as object, { blocks: true, text: true });
		report(data.text, data.confidence);
		done++;
		const paragraphs = readParagraphs(data.blocks ?? []);
		if (paragraphs.length && blocks.length) blocks.push({ kind: 'pagebreak' });
		blocks.push(...paragraphs.map((text): Block => ({ kind: 'paragraph', spans: [{ text }] })));
	}
	if (!blocks.length) throw new ToolError('No text found in this image.');
	return [makeFile(files.length > 1 ? 'photos.docx' : renameFile(f.name, { ext: 'docx' }), DOCX_MIME, await blocksToDocx(blocks))];
};
