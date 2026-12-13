import { parsePageRanges, renameFile, ToolError, type RunFn, type TFile } from '@tiffin/core';
import { canvasToBlob, closePdfjs, openPdfjs, renderPage } from '../lib/pdfjs';
import { encodeImage, createCanvas, ctx2d } from '../lib/image';
import { bytesOf, makeFile, num, str, throwIfAborted } from '../lib/util';

export const run: RunFn = async (files, params, ctx) => {
	const f = files[0]!;
	const doc = await openPdfjs(await bytesOf(f), f.name, ctx.assetUrl, str(params.password) || undefined);
	try {
		const format = str(params.format, 'jpeg');
		const dpi = num(params.dpi, 150);
		const quality = num(params.quality, 88);
		let indices: number[];
		try {
			indices = parsePageRanges(str(params.pages, 'all'), doc.numPages);
		} catch (e) {
			throw new ToolError((e as Error).message);
		}
		const out: TFile[] = [];
		const pad = String(doc.numPages).length;
		for (let k = 0; k < indices.length; k++) {
			throwIfAborted(ctx.signal);
			const n = indices[k]! + 1;
			ctx.progress(k / indices.length, `Rendering page ${n} of ${doc.numPages}`);
			const { canvas, page } = await renderPage(doc, n, dpi);
			let blob: Blob;
			if (format === 'png') blob = await canvasToBlob(canvas, 'image/png');
			else if (format === 'webp') {
				const off = createCanvas(canvas.width, canvas.height);
				ctx2d(off).drawImage(canvas, 0, 0);
				blob = await encodeImage(off, 'webp', quality);
			} else blob = await canvasToBlob(canvas, 'image/jpeg', quality / 100);
			page.cleanup();
			canvas.width = canvas.height = 0;
			const ext = format === 'jpeg' ? 'jpg' : format;
			out.push(makeFile(renameFile(f.name, { ext, suffix: `p${String(n).padStart(pad, '0')}` }), blob.type, blob));
		}
		ctx.log(`Saved ${out.length} page image(s) at ${dpi} dpi`);
		return out;
	} finally {
		await closePdfjs(doc);
	}
};
