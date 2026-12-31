import { phrase, renameFile, ToolError, type RunFn, type TFile } from '@tiffin/core';
import { blocksToDocx, DOCX_MIME } from '../lib/docx';
import { ctx2d, decodeImage, toCanvas } from '../lib/image';
import { pictureOf, readerOf, withOcr } from '../lib/ocr';
import { readLines, readPage, readParagraphs } from '../lib/ocr-text';
import type { Block } from '../lib/pdf-layout';
import { makeFile, str, throwIfAborted } from '../lib/util';

export const run: RunFn = async (files, params, ctx) => {
	ctx.progress(0, 'Loading OCR engine');
	let done = 0;
	/** How much of a picture this reading of it is: it's read twice, and its columns once more. */
	let share = 1 / 3;
	let shown = 0;
	const isWord = str(params.format, 'txt') === 'docx';
	const pictures = isWord ? files : files.slice(0, 1);
	const reading = (p: number, status: string) => {
		if (status.includes('recogniz')) ctx.progress((shown = Math.max(shown, (done + p * share) / pictures.length)), 'Reading text');
	};
	// Decode in the browser first so HEIC/WebP/AVIF all work.
	const picture = async (file: TFile) => {
		const bitmap = await decodeImage(file, ctx.device);
		const canvas = toCanvas(bitmap);
		bitmap.close();
		const { png, easier, width, height } = await pictureOf(ctx2d(canvas), () => canvas.convertToBlob({ type: 'image/png' }));
		return { png, easier, width, height };
	};

	const blocks: Block[] = [];
	const text = await withOcr(str(params.lang, 'eng'), ctx, reading, async (worker) => {
		for (const [i, file] of pictures.entries()) {
			// A page that was photographed at an angle is straightened.
			const read = readerOf(worker, await picture(file), { dpi: 300, straighten: true }, (part, isRead) => {
				share = part / 3;
				if (isRead) done += share;
			});
			const page = await readPage((mode, area) => {
				throwIfAborted(ctx.signal);
				return read(mode, area);
			});
			const words = page.text ? page.text.split(/\s+/).length : 0;
			ctx.log(words ? phrase('Found {words} words (confidence {confidence}%)', { words, confidence: Math.round(page.confidence) }) : 'No text found in this image.');
			done = i + 1;
			if (!isWord) return `${readLines(page.blocks)}\n`;
			const paragraphs = readParagraphs(page.blocks);
			if (paragraphs.length && blocks.length) blocks.push({ kind: 'pagebreak' });
			blocks.push(...paragraphs.map((text): Block => ({ kind: 'paragraph', spans: [{ text }] })));
		}
	});
	if (text !== undefined) return [makeFile(renameFile(files[0]!.name, { ext: 'txt' }), 'text/plain', text)];
	if (!blocks.length) throw new ToolError('No text found in this image.');
	return [makeFile(files.length > 1 ? 'photos.docx' : renameFile(files[0]!.name, { ext: 'docx' }), DOCX_MIME, await blocksToDocx(blocks))];
};
