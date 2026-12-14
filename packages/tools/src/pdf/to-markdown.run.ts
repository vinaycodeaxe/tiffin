import { renameFile, ToolError, type RunFn } from '@tiffin/core';
import { extractPages, looksScanned } from '../lib/pdf-extract';
import { blocksToMarkdown, buildBlocks, describeBlocks } from '../lib/pdf-layout';
import { closePdfjs, openPdfjs } from '../lib/pdfjs';
import { bool, bytesOf, makeFile, str } from '../lib/util';

export const run: RunFn = async (files, params, ctx) => {
	const f = files[0]!;
	const doc = await openPdfjs(await bytesOf(f), f.name, ctx.assetUrl, str(params.password) || undefined);
	try {
		const pages = await extractPages(doc, ctx);
		if (looksScanned(pages)) throw new ToolError(`“${f.name}” has no text to convert — it looks like a scan.`, 'Run “OCR PDF” on it first, then convert the result.');
		const markers = bool(params.pageMarkers);
		const blocks = buildBlocks(pages, { pageBreaks: markers, tables: bool(params.tables) });
		const md = blocksToMarkdown(blocks, { pageMarkers: markers });
		ctx.log(`${f.name}: ${describeBlocks(blocks) || 'text'} · ${md.length.toLocaleString()} characters`);
		return [makeFile(renameFile(f.name, { ext: 'md' }), 'text/markdown', md)];
	} finally {
		await closePdfjs(doc);
	}
};
