import { sniffBlob, ToolError, type TFile } from '@tiffin/core';
import {
	canvasToBlob,
	closePdfjs,
	openPdfjs,
	renderPage,
	type PDFDocumentProxy
} from '@tiffin/tools/lib/pdfjs';
import { bytesOf, throwIfAborted } from '@tiffin/tools/lib/util';
import { isLoadFailure, loadFailure } from '#lib/offline.js';
import { assetUrl } from '#lib/paths.js';

export function previewUrl(blob: Blob) {
	return (img: HTMLImageElement) => {
		const url = URL.createObjectURL(blob);
		img.src = url;
		return () => URL.revokeObjectURL(url);
	};
}

export function fileError(error: unknown): string {
	if (error instanceof Error && isLoadFailure(error.message)) error = loadFailure();
	if (error instanceof ToolError) return [error.message, error.hint].filter(Boolean).join(' ');
	return 'Could not read this file. Try exporting a new copy from the original app.';
}

export async function openDocument(file: TFile, signal: AbortSignal) {
	if (file.blob.size > 50_000_000)
		throw new ToolError('This PDF is too large for this preview.', 'Choose a copy under 50 MB.');
	if ((await sniffBlob(file.blob)) !== 'application/pdf')
		throw new ToolError(
			'The file contents are not PDF.',
			'Export a PDF instead of renaming a file.'
		);
	throwIfAborted(signal);
	const doc = await openPdfjs(await bytesOf(file), file.name, assetUrl, undefined, {
		signal,
		strict: true
	});
	async function close() {
		signal.removeEventListener('abort', cancel);
		if (!doc.loadingTask.destroyed) await closePdfjs(doc);
	}
	const cancel = () => void close();
	signal.addEventListener('abort', cancel, { once: true });
	if (signal.aborted || doc.numPages < 1 || doc.numPages > 100) {
		await close();
		throwIfAborted(signal);
		throw new ToolError('Choose a PDF with 1 to 100 pages for this preview.');
	}
	return { doc, close };
}

/** Keep the rendered page, not its canvas or the PDF.js page resources. */
export async function pagePreview(
	doc: PDFDocumentProxy,
	number: number,
	maxSide?: number
): Promise<Blob> {
	let dpi = 120;
	if (maxSide) {
		const view = (await doc.getPage(number)).getViewport({ scale: 1 });
		dpi = Math.min(dpi, (72 * maxSide) / Math.max(view.width, view.height));
	}
	const { page, canvas } = await renderPage(doc, number, dpi);
	try {
		return await canvasToBlob(canvas, 'image/png');
	} finally {
		page.cleanup();
		canvas.width = canvas.height = 0;
	}
}
