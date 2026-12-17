import { degrees, PDFDocument } from '@cantoo/pdf-lib';
import { parsePageRanges, renameFile, ToolError, type RunFn, type TFile } from '@tiffin/core';
import { loadPdf, PDF_MIME, savePdf } from '../lib/pdf';
import { checkedPdf, requireEditable, reviewedDocument, reviewPdf } from '../lib/pdf-review';
import { bytesOf, makeFile, num, str, throwIfAborted, u8Part } from '../lib/util';

function ranges(text: string, count: number): number[] {
	try {
		return parsePageRanges(text, count);
	} catch (e) {
		throw new ToolError((e as Error).message);
	}
}

async function subset(src: PDFDocument, indices: number[]): Promise<Uint8Array> {
	const out = await PDFDocument.create({ updateMetadata: false });
	const pages = await out.copyPages(src, indices);
	for (const p of pages) out.addPage(p);
	return savePdf(out);
}

export const run: RunFn = async (files, params, ctx) => {
	const f = files[0]!;
	const op = str(params.operation, 'rotate');
	const pdf = op === 'duplicate'
		? await reviewPdf(f, ctx.signal)
		: reviewedDocument(f, await loadPdf(await bytesOf(f), f.name, str(params.password) || undefined));
	requireEditable(pdf);
	const { doc } = pdf;
	const count = doc.getPageCount();
	const pagesText = str(params.pages, 'all');
	const result = (bytes: Uint8Array, suffix: string, name = f.name): TFile =>
		makeFile(renameFile(name, { suffix }), PDF_MIME, u8Part(bytes));

	switch (op) {
		case 'duplicate': {
			const selected = new Set(ranges(pagesText, count));
			const copies = num(params.copies, 1);
			if (!selected.size) throw new ToolError('No pages matched that range.');
			if (!Number.isInteger(copies) || copies < 1 || copies > 10) throw new ToolError('Choose 1 to 10 extra copies per selected page.');
			const order = doc.getPageIndices().flatMap((i) => selected.has(i) ? Array.from({ length: copies + 1 }, () => i) : [i]);
			const out = await PDFDocument.create({ updateMetadata: false });
			const pages = await out.copyPages(doc, order);
			for (const page of pages) out.addPage(page);
			ctx.log(`Added ${order.length - count} page(s) after their originals.`);
			return [await checkedPdf(out, pages, renameFile(f.name, { suffix: 'duplicated', ext: 'pdf' }), ctx.signal)];
		}
		case 'rotate': {
			const angle = num(params.angle, 90);
			const idx = ranges(pagesText, count);
			for (const i of idx) {
				const page = doc.getPage(i);
				page.setRotation(degrees((page.getRotation().angle + angle) % 360));
			}
			ctx.log(`Rotated ${idx.length} page(s) by ${angle}°`);
			return [result(await savePdf(doc), 'rotated')];
		}
		case 'delete': {
			const idx = new Set(ranges(pagesText, count));
			if (idx.size >= count) throw new ToolError("That would delete every page.", 'Leave at least one page.');
			const keep = doc.getPageIndices().filter((i) => !idx.has(i));
			ctx.log(`Removed ${idx.size} page(s), kept ${keep.length}`);
			return [result(await subset(doc, keep), 'edited')];
		}
		case 'extract': {
			const idx = ranges(pagesText, count);
			if (!idx.length) throw new ToolError('No pages matched that range.');
			ctx.log(`Extracted ${idx.length} page(s)`);
			return [result(await subset(doc, idx), 'extract')];
		}
		case 'reorder': {
			const idx = ranges(pagesText, count);
			// Pages not mentioned keep their relative order at the end.
			const rest = doc.getPageIndices().filter((i) => !idx.includes(i));
			ctx.log('Reordered pages');
			return [result(await subset(doc, [...idx, ...rest]), 'reordered')];
		}
		case 'reverse': {
			ctx.log('Reversed page order');
			return [result(await subset(doc, doc.getPageIndices().reverse()), 'reversed')];
		}
		case 'split': {
			const mode = str(params.splitMode, 'each');
			const groups: number[][] = [];
			if (mode === 'each') {
				for (let i = 0; i < count; i++) groups.push([i]);
			} else if (mode === 'every') {
				const n = Math.max(1, Math.floor(num(params.every, 2)));
				for (let i = 0; i < count; i += n) groups.push(doc.getPageIndices().slice(i, i + n));
			} else {
				for (const part of str(params.ranges).split(',').map((s) => s.trim()).filter(Boolean)) {
					const idx = ranges(part, count);
					if (idx.length) groups.push(idx);
				}
			}
			if (!groups.length) throw new ToolError('Nothing to split with those settings.');
			if (groups.length > 1000) throw new ToolError('That would create more than 1000 files.', 'Use larger groups.');
			const out: TFile[] = [];
			for (let g = 0; g < groups.length; g++) {
				throwIfAborted(ctx.signal);
				ctx.progress(g / groups.length, `Writing part ${g + 1} of ${groups.length}`);
				const idx = groups[g]!;
				const label = idx.length === 1 ? `p${idx[0]! + 1}` : `p${idx[0]! + 1}-${idx[idx.length - 1]! + 1}`;
				out.push(result(await subset(doc, idx), label));
			}
			ctx.log(`Split into ${out.length} file(s)`);
			return out;
		}
		default:
			throw new ToolError(`Unknown action "${op}".`);
	}
};
