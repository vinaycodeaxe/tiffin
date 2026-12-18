import { PDFDocument } from '@cantoo/pdf-lib';
import { phrase, ToolError, type RunFn } from '@tiffin/core';
import { createCanvas, ctx2d, decodeImage, encodeImage, hasAlpha, resizeTo } from '../lib/image';
import { PDF_MIME, savePdf } from '../lib/pdf';
import { makeFile, num, str, throwIfAborted, u8Part } from '../lib/util';

const SIZES: Record<string, [number, number]> = { a4: [595.28, 841.89], letter: [612, 792] };
const MARGINS: Record<string, number> = { none: 0, small: 24, large: 54 };

export const run: RunFn = async (files, params, ctx) => {
	const doc = await PDFDocument.create({ updateMetadata: false });
	const pageSize = str(params.pageSize, 'a4');
	const margin = MARGINS[str(params.margin, 'small')] ?? 24;
	const quality = num(params.quality, 85);
	const maxSide = num(params.maxSide, 2480);

	for (let i = 0; i < files.length; i++) {
		throwIfAborted(ctx.signal);
		const f = files[i]!;
		ctx.progress(i / files.length, phrase('Adding {name}', { name: f.name }));
		const bitmap = await decodeImage(f, ctx.device);
		const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
		const w = Math.round(bitmap.width * scale);
		const h = Math.round(bitmap.height * scale);
		const canvas = scale < 1 ? resizeTo(bitmap, w, h) : (() => {
			const c = createCanvas(w, h);
			ctx2d(c).drawImage(bitmap, 0, 0);
			return c;
		})();
		const alpha = f.type === 'image/png' && hasAlpha(canvas, w, h);
		bitmap.close();
		// Keep JPEGs that need no resizing byte-identical; re-encode everything else.
		let image;
		if (f.type === 'image/jpeg' && scale === 1) {
			image = await doc.embedJpg(new Uint8Array(await f.blob.arrayBuffer()));
		} else if (alpha) {
			image = await doc.embedPng(new Uint8Array(await (await encodeImage(canvas, 'png')).arrayBuffer()));
		} else {
			image = await doc.embedJpg(new Uint8Array(await (await encodeImage(canvas, 'jpeg', quality)).arrayBuffer()));
		}
		let pw: number;
		let ph: number;
		if (pageSize === 'fit') {
			// 1 px ≈ 0.75 pt at 96 dpi feels natural for screenshots and photos.
			pw = image.width * 0.75;
			ph = image.height * 0.75;
			doc.addPage([pw, ph]).drawImage(image, { x: 0, y: 0, width: pw, height: ph });
		} else {
			const [sw, sh] = SIZES[pageSize] ?? SIZES.a4!;
			const landscape = image.width > image.height;
			pw = landscape ? sh : sw;
			ph = landscape ? sw : sh;
			const fit = Math.min((pw - margin * 2) / image.width, (ph - margin * 2) / image.height);
			const dw = image.width * fit;
			const dh = image.height * fit;
			doc.addPage([pw, ph]).drawImage(image, { x: (pw - dw) / 2, y: (ph - dh) / 2, width: dw, height: dh });
		}
		ctx.log(phrase('Page {index}: {name}', { index: i + 1, name: f.name }));
	}
	if (doc.getPageCount() === 0) throw new ToolError('No images to add.');
	let name = str(params.name, 'images.pdf').trim() || 'images.pdf';
	if (!/\.pdf$/i.test(name)) name += '.pdf';
	return [makeFile(name, PDF_MIME, u8Part(await savePdf(doc)))];
};
