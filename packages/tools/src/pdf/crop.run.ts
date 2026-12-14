import { parsePageRanges, renameFile, ToolError, type RunFn } from '@tiffin/core';
import { autoMargins, contentBounds, cropBox, displaySize, MM, parseArea, areaMargins, type Margins } from '../lib/pdf-crop';
import { pageGeometry } from '../lib/pdf-edit';
import { loadPdf, PDF_MIME, savePdf } from '../lib/pdf';
import { closePdfjs, openPdfjs, renderPage, type PDFDocumentProxy } from '../lib/pdfjs';
import { bytesOf, makeFile, num, str, throwIfAborted, u8Part } from '../lib/util';

/** Smallest page we'll produce: half an inch. */
const MIN_SIDE = 36;

export const run: RunFn = async (files, params, ctx) => {
	const f = files[0]!;
	const bytes = await bytesOf(f);
	const password = str(params.password) || undefined;
	const doc = await loadPdf(bytes, f.name, password);
	const pages = doc.getPages();
	let indices: number[];
	try {
		indices = parsePageRanges(str(params.pages, 'all'), pages.length);
	} catch (e) {
		throw new ToolError((e as Error).message);
	}
	if (!indices.length) throw new ToolError('None of those pages exist in this PDF.', `It has ${pages.length} page(s).`);
	const mode = str(params.mode, 'margins');
	const area = parseArea(str(params.area));
	if (mode === 'area' && !area) throw new ToolError('Draw the area to keep on the page preview first.', 'Or switch to Margins and type the sizes.');

	let pdfjs: PDFDocumentProxy | null = null;
	if (mode === 'auto') pdfjs = await openPdfjs(bytes, f.name, ctx.assetUrl, password);
	try {
		let cropped = 0;
		let blank = 0;
		for (const [k, i] of indices.entries()) {
			throwIfAborted(ctx.signal);
			ctx.progress(k / indices.length, `Cropping page ${i + 1}`);
			const page = pages[i]!;
			const g = pageGeometry(page);
			const box = { x: g.x, y: g.y, width: g.width, height: g.height };
			const display = displaySize(box, g.rotation);
			let m: Margins;
			if (mode === 'auto') {
				const { canvas, ctx: g2 } = await renderPage(pdfjs!, i + 1, 60);
				const image = g2.getImageData(0, 0, canvas.width, canvas.height);
				canvas.width = canvas.height = 0;
				const bounds = contentBounds(image.data, image.width, image.height);
				if (!bounds) {
					blank++;
					continue;
				}
				m = autoMargins(bounds, image.width, image.height, display, num(params.padding, 4) * MM);
			} else if (mode === 'area') {
				m = areaMargins(area!, display);
			} else {
				m = {
					top: num(params.top, 10) * MM,
					right: num(params.right, 10) * MM,
					bottom: num(params.bottom, 10) * MM,
					left: num(params.left, 10) * MM
				};
			}
			const next = cropBox(box, g.rotation, m);
			if (next.width < MIN_SIDE || next.height < MIN_SIDE) {
				throw new ToolError(`Page ${i + 1} would be smaller than half an inch.`, 'Use smaller margins or a bigger area.');
			}
			page.setCropBox(next.x, next.y, next.width, next.height);
			cropped++;
		}
		if (!cropped) throw new ToolError('Nothing to crop — the selected pages are blank.');
		ctx.log(`${f.name}: cropped ${cropped} page${cropped === 1 ? '' : 's'}${blank ? `; ${blank} blank page(s) left as they were` : ''}`);
		return [makeFile(renameFile(f.name, { suffix: 'cropped' }), PDF_MIME, u8Part(await savePdf(doc)))];
	} finally {
		if (pdfjs) await closePdfjs(pdfjs);
	}
};
