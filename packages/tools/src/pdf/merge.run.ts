import { PDFDocument } from '@cantoo/pdf-lib';
import { phrase, ToolError, type RunFn } from '@tiffin/core';
import { loadPdf, PDF_MIME, savePdf } from '../lib/pdf';
import { bytesOf, makeFile, str, throwIfAborted, u8Part } from '../lib/util';

export const run: RunFn = async (files, params, ctx) => {
	const out = await PDFDocument.create({ updateMetadata: false });
	const password = str(params.password) || undefined;
	let total = 0;
	for (let i = 0; i < files.length; i++) {
		throwIfAborted(ctx.signal);
		const f = files[i]!;
		ctx.progress(i / files.length, phrase('Adding {name}', { name: f.name }));
		const src = await loadPdf(await bytesOf(f), f.name, password);
		const copied = await out.copyPages(src, src.getPageIndices());
		for (const page of copied) out.addPage(page);
		total += copied.length;
		ctx.log(
			phrase(copied.length === 1 ? 'Added {count} page from {name}' : 'Added {count} pages from {name}', {
				count: copied.length,
				name: f.name
			})
		);
	}
	if (total === 0) throw new ToolError('Those PDFs have no pages to merge.');
	ctx.progress(0.95, 'Writing merged PDF');
	const bytes = await savePdf(out);
	let name = str(params.name, 'merged.pdf').trim() || 'merged.pdf';
	if (!/\.pdf$/i.test(name)) name += '.pdf';
	return [makeFile(name, PDF_MIME, u8Part(bytes))];
};
