import { phrase, renameFile, ToolError, type RunFn, type TFile } from '@tiffin/core';
import { blocksToDocx, DOCX_MIME } from '../lib/docx';
import { decodeImage, toCanvas } from '../lib/image';
import { getOcrWorker } from '../lib/ocr';
import { readPage, readParagraphs } from '../lib/ocr-text';
import type { Block } from '../lib/pdf-layout';
import { makeFile, str, throwIfAborted } from '../lib/util';

export const run: RunFn = async (files, params, ctx) => {
	ctx.log('Loading the on-device OCR engine…');
	let done = 0;
	/** How much of a picture this reading of it is. For Word, each is read twice, and its columns once more. */
	let share = 1;
	let shown = 0;
	const worker = await getOcrWorker(str(params.lang, 'eng'), ctx.assetUrl, (p, status) => {
		if (status.includes('recogniz')) ctx.progress((shown = Math.max(shown, (done + p * share) / files.length)), 'Reading text');
	});
	// Decode in the browser first so HEIC/WebP/AVIF all work.
	const picture = async (file: TFile) => {
		const bitmap = await decodeImage(file, ctx.device);
		const canvas = toCanvas(bitmap);
		bitmap.close();
		return { width: canvas.width, height: canvas.height, png: await canvas.convertToBlob({ type: 'image/png' }) };
	};
	const report = (text: string, confidence: number) => {
		const words = text.trim() ? text.trim().split(/\s+/).length : 0;
		ctx.log(words ? phrase('Found {words} words (confidence {confidence}%)', { words, confidence: Math.round(confidence) }) : 'No text found in this image.');
	};
	const f = files[0]!;

	if (str(params.format, 'txt') !== 'docx') {
		const { data } = await worker.recognize((await picture(f)).png);
		report(data.text, data.confidence);
		return [makeFile(renameFile(f.name, { ext: 'txt' }), 'text/plain', data.text.trim() + '\n')];
	}

	const blocks: Block[] = [];
	for (const [i, file] of files.entries()) {
		const { png, width, height } = await picture(file);
		const page = await readPage(async (mode, area) => {
			throwIfAborted(ctx.signal);
			const [left, top] = [area?.x0 ?? 0, area?.y0 ?? 0].map((n) => Math.max(0, Math.floor(n)));
			const rectangle = area && { left, top, width: Math.min(width, Math.ceil(area.x1)) - left!, height: Math.min(height, Math.ceil(area.y1)) - top! };
			share = (rectangle ? (rectangle.width * rectangle.height) / width / height : 1) / 3;
			// Straightens a page that was photographed at an angle, and keeps the engine's notes out of the console. Without a
			// resolution it assumes 70 dpi, and takes the thicker borders of a table for a picture. All for this picture only.
			const { data } = await worker.recognize(png, { tessedit_pageseg_mode: mode, rotateAuto: true, user_defined_dpi: '300', debug_file: '/dev/null', ...(rectangle && { rectangle }) } as object, { blocks: true, text: true });
			done += share;
			return data;
		});
		report(page.text, page.confidence);
		done = i + 1;
		const paragraphs = readParagraphs(page.blocks ?? []);
		if (paragraphs.length && blocks.length) blocks.push({ kind: 'pagebreak' });
		blocks.push(...paragraphs.map((text): Block => ({ kind: 'paragraph', spans: [{ text }] })));
	}
	if (!blocks.length) throw new ToolError('No text found in this image.');
	return [makeFile(files.length > 1 ? 'photos.docx' : renameFile(f.name, { ext: 'docx' }), DOCX_MIME, await blocksToDocx(blocks))];
};
