import type { PDFDocumentProxy } from '@tiffin/tools/lib/pdfjs';

/** Longer PDFs still work in full; only this many pages are drawn. */
const LIMIT = 300;

/** Draws a PDF's pages small, one by one, and hands over an object URL (yours to revoke) as each is ready. */
export async function drawThumbs(
	doc: PDFDocumentProxy,
	signal: AbortSignal,
	add: (url: string) => void
): Promise<void> {
	const last = Math.min(doc.numPages, LIMIT);
	for (let n = 1; n <= last && !signal.aborted; n++) {
		const page = await doc.getPage(n);
		const vp = page.getViewport({ scale: 1 });
		const viewport = page.getViewport({ scale: Math.min(140 / vp.width, 240 / vp.height) });
		const canvas = document.createElement('canvas');
		canvas.width = Math.ceil(viewport.width);
		canvas.height = Math.ceil(viewport.height);
		await page.render({ canvas, viewport }).promise;
		const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/jpeg', 0.7));
		page.cleanup();
		canvas.width = canvas.height = 0;
		if (blob && !signal.aborted) add(URL.createObjectURL(blob));
	}
}
