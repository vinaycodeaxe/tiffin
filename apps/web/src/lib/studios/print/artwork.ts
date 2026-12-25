import type { PDFDocument } from '@cantoo/pdf-lib';
import { sniffBlob, type TFile } from '@tiffin/core';
import type { DrawPicture, Picture } from '@tiffin/tools/lib/picture';
import { makeFile, throwIfAborted, u8Part } from '@tiffin/tools/lib/util';
import { getDevice } from '#lib/engine/executor.js';
import { openDocument, pagePreview } from '../applicants/pdf.js';

/** A picture, or one page of a PDF, to print from. */
export interface Artwork {
	name: string;
	/** Pixels for a picture, points for a page. */
	width: number;
	height: number;
	preview: Blob;
	picture?: Picture;
	/** `bytes` is a PDF of just this page as it prints: filled-in forms stay, comments go. */
	page?: { bytes: Uint8Array; number: number; count: number };
}

export async function openArtwork(
	file: TFile,
	signal: AbortSignal,
	{ page = 1, side }: { page?: number; side?: number } = {}
): Promise<Artwork> {
	if ((await sniffBlob(file.blob, file.name)) !== 'application/pdf') {
		const { openPicture } = await import('@tiffin/tools/lib/picture');
		const picture = await openPicture(file, getDevice(), signal, side);
		const { name, width, height, preview } = picture;
		return { name, width, height, preview, picture };
	}
	const [{ PDFDocument }, { reviewPdf }, { drawFit, printPages }, { savePdf }] = await Promise.all([
		import('@cantoo/pdf-lib'),
		import('@tiffin/tools/lib/pdf-review'),
		import('@tiffin/tools/lib/pdf-print'),
		import('@tiffin/tools/lib/pdf')
	]);
	const { doc } = await reviewPdf(file, signal);
	const count = doc.getPageCount();
	const number = Math.min(Math.max(1, Math.round(page) || 1), count);
	const copy = await PDFDocument.create();
	const { views, embedded } = await printPages(doc, copy, number - 1);
	const { width, height } = views[0]!;
	drawFit(copy.addPage([width, height]), embedded[0]!, views[0]!, { x: 0, y: 0, width, height });
	const bytes = await savePdf(copy);
	throwIfAborted(signal);
	const view = await openDocument(makeFile(file.name, 'application/pdf', u8Part(bytes)), signal);
	try {
		const preview = await pagePreview(view.doc, 1, 1600, { signal });
		throwIfAborted(signal);
		return { name: file.name, width, height, preview, page: { bytes, number, count } };
	} finally {
		await view.close();
	}
}

export async function embedArtwork(art: Artwork, doc: PDFDocument): Promise<DrawPicture> {
	if (art.page) {
		const { embedPage } = await import('@tiffin/tools/lib/pdf-print');
		return embedPage(art.page.bytes, art.name, 0, doc);
	}
	const { embedPicture } = await import('@tiffin/tools/lib/picture');
	return embedPicture(doc, art.picture!.data);
}
