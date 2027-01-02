import { degrees, PDFName, type PDFDocument, type PDFEmbeddedPage, type PDFPage } from '@cantoo/pdf-lib';
import { loadUnlockedPdf } from './pdf';
import type { Box } from './pdf-crop';
import { visiblePage } from './pdf-edit';
import { flattenSignatures } from './pdf-signatures';

/** Use a disposable source document. Embed together to share images and fonts across sheets. */
export async function printPages(src: PDFDocument, out: PDFDocument, only?: number) {
	const pages = only === undefined ? src.getPages() : [src.getPage(only)];
	// Before the other fields: pdf-lib would show hidden ones, and wouldn't fit or turn what they show.
	await flattenSignatures(src);
	if (src.catalog.has(PDFName.of('AcroForm'))) {
		src.getForm().flatten();
		await src.flush();
	}
	const views = pages.map(visiblePage);
	for (const page of pages) {
		page.node.delete(PDFName.Annots);
		page.node.delete(PDFName.of('AA'));
		// A valid blank page may omit Contents. pdf-lib needs a stream array even for an empty form.
		if (!page.node.Contents()) page.node.set(PDFName.Contents, src.context.obj([]));
	}
	const embedded = await out.embedPages(pages, views.map((v) => v.box));
	return { views, embedded };
}

export function drawFit(sheet: PDFPage, page: PDFEmbeddedPage, view: ReturnType<typeof visiblePage>, box: Box) {
	const scale = Math.min(box.width / view.width, box.height / view.height);
	const w = view.width * scale;
	const h = view.height * scale;
	const x = box.x + (box.width - w) / 2;
	const y = box.y + (box.height - h) / 2;
	// /Rotate is clockwise. drawPage turns counter-clockwise about the unrotated bottom left.
	const r = view.rotation;
	sheet.drawPage(page, {
		x: x + (r === 180 || r === 270 ? w : 0),
		y: y + (r === 90 || r === 180 ? h : 0),
		xScale: scale, yScale: scale, rotate: degrees(-r)
	});
	return scale;
}

/** One page of an unlocked PDF, ready to draw at any size and place in another document. */
export async function embedPage(bytes: Uint8Array, name: string, index: number, out: PDFDocument) {
	const { views, embedded } = await printPages(await loadUnlockedPdf(bytes, name), out, index);
	return (sheet: PDFPage, box: Box) => void drawFit(sheet, embedded[0]!, views[0]!, box);
}
