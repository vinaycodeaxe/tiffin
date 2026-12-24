import { phrase, renameFile, ToolError, type RunFn } from '@tiffin/core';
import { blocksToDocx, DOCX_MIME } from '../lib/docx';
import { extractPages, looksScanned } from '../lib/pdf-extract';
import { bodySize, buildBlocks, describeBlocks } from '../lib/pdf-layout';
import { closePdfjs, openPdfjs } from '../lib/pdfjs';
import { bool, bytesOf, makeFile, str } from '../lib/util';

export const run: RunFn = async (files, params, ctx) => {
	const f = files[0]!;
	const doc = await openPdfjs(await bytesOf(f), f.name, ctx.assetUrl, str(params.password) || undefined, { fontNames: true });
	try {
		const pages = await extractPages(doc, ctx, { images: bool(params.images) });
		if (looksScanned(pages)) throw new ToolError(
			phrase('“{name}” has no text to convert — it looks like a scan.', { name: f.name }),
			'Run “OCR PDF” on it first, then convert the result.'
		);
		const blocks = buildBlocks(pages, { pageBreaks: bool(params.pageBreaks), tables: bool(params.tables) });
		ctx.progress(0.9, 'Writing the Word document');
		const first = pages[0]!;
		const blob = await blocksToDocx(blocks, { pageWidth: first.width, pageHeight: first.height, bodySize: bodySize(pages.flatMap((p) => p.runs)) });
		ctx.log(
			phrase(pages.length === 1 ? '{name}: {count} page → {value2}' : '{name}: {count} pages → {value2}', {
				name: f.name,
				count: pages.length,
				value2: describeBlocks(blocks) || 'text'
			})
		);
		const blank = pages.filter((p) => !p.runs.length).length;
		if (blank) ctx.log(phrase('{blank} page(s) had no text layer — run OCR PDF first to include scanned pages.', { blank }));
		return [makeFile(renameFile(f.name, { ext: 'docx' }), DOCX_MIME, blob)];
	} finally {
		await closePdfjs(doc);
	}
};
