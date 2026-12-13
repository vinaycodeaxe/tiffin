import { PDFDocument } from '@cantoo/pdf-lib';
import { renameFile, type RunFn } from '@tiffin/core';
import { loadPdf, PDF_MIME, savePdf } from '../lib/pdf';
import { bytesOf, makeFile, str, u8Part } from '../lib/util';

export const run: RunFn = async (files, params, ctx) => {
	const f = files[0]!;
	const bytes = await bytesOf(f);
	const doc = await loadPdf(bytes, f.name, str(params.password));
	// Re-create the document so no encryption dictionary survives.
	const out = await PDFDocument.create({ updateMetadata: false });
	const pages = await out.copyPages(doc, doc.getPageIndices());
	for (const p of pages) out.addPage(p);
	const title = doc.getTitle();
	if (title) out.setTitle(title);
	ctx.log('Removed password protection');
	return [makeFile(renameFile(f.name, { suffix: 'unlocked' }), PDF_MIME, u8Part(await savePdf(out)))];
};
