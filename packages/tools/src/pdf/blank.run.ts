import { phrase, formatPageRanges, renameFile, ToolError, type RunContext, type RunFn, type TFile } from '@tiffin/core';
import { loadPdf, PDF_MIME, savePdf } from '../lib/pdf';
import { findBlankPages, type BlankCheck } from '../lib/pdf-blank';
import { blankParts, partName } from '../lib/pdf-parts';
import { SIGNED_COPY } from '../lib/pdf-review';
import { flattenSignatures } from '../lib/pdf-signatures';
import { PageCopier, removePages } from '../lib/pdf-split';
import { bytesOf, makeFile, num, str, throwIfAborted, tick, u8Part } from '../lib/util';

/**
 * What Organize pages and Split PDF do with blank pages. Finding them means rendering every page, so these run
 * on the page; the tools' other actions stay in the worker (`mainWhen` in pdf/meta.ts).
 */
async function open(file: TFile, params: Record<string, unknown>, ctx: RunContext) {
	const password = str(params.password) || undefined;
	const doc = await loadPdf(await bytesOf(file), file.name, password);
	const signed = await flattenSignatures(doc);
	const found = await findBlankPages(file, {
		check: str(params.blankCheck, 'scans') as BlankCheck,
		password,
		assetUrl: ctx.assetUrl,
		signal: ctx.signal,
		onpage: (count, numPages) => ctx.progress(((count - 1) / numPages) * 0.9, phrase('Checking page {count} of {numPages}', { count, numPages }))
	});
	return { doc, signed, ...found };
}

export const remove: RunFn = async (files, params, ctx) => {
	const file = files[0]!;
	const { doc, signed, blank, count } = await open(file, params, ctx);
	if (!blank.length) {
		ctx.log(phrase('“{name}” has no blank pages, so it’s unchanged.', { name: file.name }));
		return [file];
	}
	if (blank.length >= count) throw new ToolError('Every page looks blank, so none were removed.', 'If the PDF isn’t empty, choose “Completely empty pages” under Count as blank.');
	removePages(doc, blank);
	throwIfAborted(ctx.signal);
	const bytes = await savePdf(doc);
	ctx.log(phrase('{name}: removed {count} blank page(s), {pages}. Kept {kept}.', { name: file.name, count: blank.length, pages: formatPageRanges(blank), kept: count - blank.length }));
	if (signed) ctx.log(SIGNED_COPY, true);
	return [makeFile(renameFile(file.name, { suffix: 'no-blanks' }), PDF_MIME, u8Part(bytes))];
};

export const split: RunFn = async (files, params, ctx) => {
	const file = files[0]!;
	const { doc, signed, blank, count } = await open(file, params, ctx);
	const run = Math.max(1, Math.floor(num(params.blankRun, 1)));
	const { parts, separators } = blankParts(blank, count, run);
	if (blank.length >= count) throw new ToolError('Every page looks blank, so there is nothing to split.');
	if (!separators.length)
		throw new ToolError(
			blank.length ? phrase('No {run} blank pages in a row found.', { run }) : 'No blank pages found to split at.',
			blank.length ? 'Lower “Blank pages in a row”, or split by page ranges instead.' : 'Split by page ranges, file size or bookmarks instead.'
		);
	const copier = await PageCopier.of(doc, ctx);
	const out: TFile[] = [];
	for (const [i, part] of parts.entries()) {
		await tick();
		throwIfAborted(ctx.signal);
		ctx.progress(0.9 + (0.1 * i) / parts.length, phrase('Writing part {value} of {count}', { value: i + 1, count: parts.length }));
		out.push(makeFile(partName(file.name, part, i, parts.length, 'number'), PDF_MIME, u8Part(await copier.save(part.pages))));
	}
	ctx.log(phrase('Split into {count} file(s) at blank page(s) {pages}, which are left out.', { count: out.length, pages: formatPageRanges(separators) }));
	if (signed) ctx.log(SIGNED_COPY, true);
	return out;
};
