import { phrase, parsePageRanges, renameFile, ToolError, type RunFn, type TFile } from '@tiffin/core';
import { canvasToBlob, closePdfjs, openPdfjs, renderPage } from '../lib/pdfjs';
import { imageRegion, regionPixels } from '../lib/pdf-crop';
import { encodeImage, createCanvas, ctx2d } from '../lib/image';
import { bytesOf, makeFile, num, str, throwIfAborted } from '../lib/util';

export const run: RunFn = async (files, params, ctx) => {
	const f = files[0]!;
	const selected = params.mode === 'area';
	const region = selected ? imageRegion(params) : null;
	if (selected && !region) throw new ToolError('Keep the entire region inside the page. Left plus width and top plus height must not exceed 100%.');
	if (selected) {
		const { reviewPdf } = await import('../lib/pdf-review');
		await reviewPdf(f, ctx.signal);
	}
	const doc = await openPdfjs(await bytesOf(f), f.name, ctx.assetUrl, selected ? undefined : str(params.password) || undefined, { signal: ctx.signal, strict: selected });
	try {
		const format = str(params.format, 'jpeg');
		const dpi = num(params.dpi, 150);
		const quality = num(params.quality, 88);
		const indices = parsePageRanges(str(params.pages, 'all'), doc.numPages);
		if (!indices.length) throw new ToolError('No pages matched that range.');
		const out: TFile[] = [];
		let bytes = 0;
		const pad = String(doc.numPages).length;
		for (let k = 0; k < indices.length; k++) {
			throwIfAborted(ctx.signal);
			const n = indices[k]! + 1;
			ctx.progress(k / indices.length, phrase('Rendering page {count} of {numPages}', { count: n, numPages: doc.numPages }));
			const { canvas, page } = await renderPage(doc, n, dpi, { signal: ctx.signal });
			const target = region ? document.createElement('canvas') : canvas;
			try {
				if (region) {
					const box = regionPixels(region, canvas.width, canvas.height);
					if (!box.width || !box.height) throw new ToolError(
						phrase('Region smaller than one pixel on page {count}. Choose a larger area.', { count: n })
					);
					target.width = box.width;
					target.height = box.height;
					const paint = target.getContext('2d');
					if (!paint) throw new ToolError('Could not create a canvas for this region.');
					paint.drawImage(canvas, -box.x, -box.y);
				}
				let blob: Blob;
				if (format === 'png') blob = await canvasToBlob(target, 'image/png');
				else if (format === 'webp') {
					const off = createCanvas(target.width, target.height);
					try {
						ctx2d(off).drawImage(target, 0, 0);
						blob = await encodeImage(off, 'webp', quality);
					} finally {
						off.width = off.height = 0;
					}
				} else blob = await canvasToBlob(target, 'image/jpeg', quality / 100);
				throwIfAborted(ctx.signal);
				bytes += blob.size;
				if (selected && bytes > 64 * 1024 * 1024) throw new ToolError('Region images exceed 64 MiB. Choose fewer pages or lower the resolution.');
				const ext = format === 'jpeg' ? 'jpg' : format;
				out.push(makeFile(renameFile(f.name, { ext, suffix: `p${String(n).padStart(pad, '0')}${selected ? '-region' : ''}` }), blob.type, blob));
			} finally {
				page.cleanup();
				canvas.width = canvas.height = target.width = target.height = 0;
			}
		}
		ctx.log(phrase('Saved {count} page image(s) at {dpi} dpi', { count: out.length, dpi }));
		return out;
	} finally {
		await closePdfjs(doc);
	}
};
