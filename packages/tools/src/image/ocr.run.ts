import { phrase, renameFile, ToolError, type RunFn, type TFile } from '@tiffin/core';
import { blocksToDocx, DOCX_MIME } from '../lib/docx';
import { ctx2d, decodeImage, toCanvas } from '../lib/image';
import { getOcrWorker } from '../lib/ocr';
import { easierToRead } from '../lib/ocr-borders';
import { readLines, readPage, readParagraphs } from '../lib/ocr-text';
import type { Block } from '../lib/pdf-layout';
import { makeFile, str, throwIfAborted } from '../lib/util';

export const run: RunFn = async (files, params, ctx) => {
	ctx.log('Loading the on-device OCR engine…');
	let done = 0;
	/** How much of a picture this reading of it is: it's read twice, and its columns once more. */
	let share = 1 / 3;
	let shown = 0;
	const isWord = str(params.format, 'txt') === 'docx';
	const pictures = isWord ? files : files.slice(0, 1);
	const worker = await getOcrWorker(str(params.lang, 'eng'), ctx.assetUrl, (p, status) => {
		if (status.includes('recogniz')) ctx.progress((shown = Math.max(shown, (done + p * share) / pictures.length)), 'Reading text');
	});
	/** A photo as it is, and without its ruled lines. Decoded in the browser first so HEIC/WebP/AVIF all work. */
	const picture = async (file: TFile) => {
		const bitmap = await decodeImage(file, ctx.device);
		const canvas = toCanvas(bitmap);
		bitmap.close();
		const { width, height } = canvas;
		const toPng = () => canvas.convertToBlob({ type: 'image/png' });
		const png = await toPng();
		const drawn = ctx2d(canvas);
		const pixels = drawn.getImageData(0, 0, width, height);
		if (!easierToRead(pixels)) return { png, easier: png, width, height };
		drawn.putImageData(pixels, 0, 0);
		return { png, easier: await toPng(), width, height };
	};

	const blocks: Block[] = [];
	for (const [i, file] of pictures.entries()) {
		const { png, easier, width, height } = await picture(file);
		const page = await readPage(async (mode, area) => {
			throwIfAborted(ctx.signal);
			const [left, top] = [area?.x0 ?? 0, area?.y0 ?? 0].map((n) => Math.max(0, Math.floor(n))) as [number, number];
			const rectangle = area && { left, top, width: Math.min(width, Math.ceil(area.x1)) - left, height: Math.min(height, Math.ceil(area.y1)) - top };
			share = (rectangle ? (rectangle.width * rectangle.height) / width / height : 1) / 3;
			// Only mode 4 can deal with ruled lines, and with them it finds the parts of a page more easily. A page that was
			// photographed at an angle is straightened, and the engine's notes stay out of the console. Without a resolution it
			// assumes 70 dpi, and takes thicker lines for a picture. All of this is for this reading only.
			const { data } = await worker.recognize(mode === '4' ? png : easier, { tessedit_pageseg_mode: mode, rotateAuto: true, user_defined_dpi: '300', debug_file: '/dev/null', ...(rectangle && { rectangle }) } as object, { blocks: true, text: false });
			done += share;
			return data;
		});
		const words = page.text ? page.text.split(/\s+/).length : 0;
		ctx.log(words ? phrase('Found {words} words (confidence {confidence}%)', { words, confidence: Math.round(page.confidence) }) : 'No text found in this image.');
		done = i + 1;
		if (!isWord) return [makeFile(renameFile(file.name, { ext: 'txt' }), 'text/plain', `${readLines(page.blocks)}\n`)];
		const paragraphs = readParagraphs(page.blocks);
		if (paragraphs.length && blocks.length) blocks.push({ kind: 'pagebreak' });
		blocks.push(...paragraphs.map((text): Block => ({ kind: 'paragraph', spans: [{ text }] })));
	}
	if (!blocks.length) throw new ToolError('No text found in this image.');
	return [makeFile(files.length > 1 ? 'photos.docx' : renameFile(files[0]!.name, { ext: 'docx' }), DOCX_MIME, await blocksToDocx(blocks))];
};
