import { phrase, formatBytes, formatPageRanges, ToolError, type RunFn, type TFile } from '@tiffin/core';
import { loadPdf, PDF_MIME } from '../lib/pdf';
import { bookmarkParts, everyParts, leftOut, packPages, partName, rangeParts, span, type PartPlan } from '../lib/pdf-parts';
import { SIGNED_COPY } from '../lib/pdf-review';
import { flattenSignatures } from '../lib/pdf-signatures';
import { PageCopier, topBookmarks } from '../lib/pdf-split';
import { bytesOf, makeFile, num, str, throwIfAborted, tick, u8Part } from '../lib/util';

/** More than this is a mistake in the settings, and too many files to handle. */
const MAX_PARTS = 1000;
const tooMany = () => new ToolError('That would create more than 1000 files.', 'Use larger groups.');

/** Splitting at blank pages needs to see the pages: blank.run.ts does that on the page. */
export const run: RunFn = async (files, params, ctx) => {
	const f = files[0]!;
	const mode = str(params.mode, 'ranges');
	// 1 MB as 1,000,000 bytes: such a part is within a limit counted either way.
	const limit = Math.round(num(params.maxMB, 5) * 1_000_000);
	const doc = await loadPdf(await bytesOf(f), f.name, str(params.password) || undefined);
	const signed = await flattenSignatures(doc);
	const count = doc.getPageCount();
	const file = (part: PartPlan, i: number, total: number, bytes: Uint8Array): TFile =>
		makeFile(partName(f.name, part, i, total, mode === 'ranges' || mode === 'every' ? 'pages' : 'number'), PDF_MIME, u8Part(bytes));

	if (mode === 'size') {
		if (!(limit >= 10_000)) throw new ToolError('Choose a size of at least 0.01 MB per part.');
		if (f.blob.size <= limit) {
			ctx.log(phrase('“{name}” is {size}, already within your limit, so it stays in one file.', { name: f.name, size: formatBytes(f.blob.size) }));
			return [f];
		}
		const copier = await PageCopier.of(doc, ctx);
		const parts = await packPages(count, limit, () => copier.estimate(), async (from, to) => {
			// Every group of pages is written to learn its real size: let a cancel in between.
			await tick();
			throwIfAborted(ctx.signal);
			ctx.progress(from / count, phrase('Fitting pages {from}–{to} of {count}', { from: from + 1, to, count }));
			return copier.save(span(from, to));
		});
		if (parts.length > MAX_PARTS) throw tooMany();
		const over = parts.filter((p) => p.over);
		if (over.length)
			ctx.log(
				phrase(
					over.length === 1
						? 'Page {pages} alone is over your limit ({size}), so it’s a file of its own. Compress PDF may make it smaller.'
						: 'Pages {pages} are each over your limit on their own (up to {size}), so each is a separate file. Compress PDF may make them smaller.',
					{ pages: formatPageRanges(over.map((p) => p.from)), size: formatBytes(Math.max(...over.map((p) => p.file.length))) }
				)
			);
		ctx.log(phrase('Split into {count} file(s)', { count: parts.length }));
		if (signed) ctx.log(SIGNED_COPY, true);
		return parts.map((p, i) => file({ pages: span(p.from, p.to) }, i, parts.length, p.file));
	}

	let parts: PartPlan[];
	if (mode === 'bookmarks') {
		const { marks, inside } = topBookmarks(doc);
		if (!marks.length) throw new ToolError('This PDF has no bookmarks to split at.', 'Split it by page ranges or file size instead.');
		parts = bookmarkParts(marks, count);
		if (parts.length < 2) throw new ToolError('This PDF’s only bookmark opens its first page, so there is nothing to split.', 'Split it by page ranges or file size instead.');
		if (inside) ctx.log(phrase('“{title}” holds all the other bookmarks, so the PDF is split at those inside it.', { title: inside }));
	} else if (mode === 'every') parts = everyParts(num(params.every, 1), count);
	else {
		parts = rangeParts(str(params.ranges), count);
		if (!parts.length) throw new ToolError('Nothing to split with those settings.', phrase('It has {count} page(s).', { count }));
		const missed = leftOut(parts, count);
		if (missed.length) ctx.log(phrase('Not in any range, so left out: page(s) {pages}.', { pages: formatPageRanges(missed) }));
	}
	if (parts.length > MAX_PARTS) throw tooMany();
	const copier = await PageCopier.of(doc, ctx);
	const out: TFile[] = [];
	for (const [i, part] of parts.entries()) {
		await tick();
		throwIfAborted(ctx.signal);
		ctx.progress(i / parts.length, phrase('Writing part {value} of {count}', { value: i + 1, count: parts.length }));
		out.push(file(part, i, parts.length, await copier.save(part.pages)));
	}
	ctx.log(phrase('Split into {count} file(s)', { count: out.length }));
	if (signed) ctx.log(SIGNED_COPY, true);
	return out;
};
