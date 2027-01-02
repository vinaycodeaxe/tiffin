import { phrase, renameFile, type RunFn } from '@tiffin/core';
import { canvasToBlob, closePdfjs, openPdfjs, renderPage, toViewportRect } from '../lib/pdfjs';
import { loadPdf, PDF_MIME, savePdf, unreadable } from '../lib/pdf';
import { stripPdfMetadata } from '../lib/pdf-metadata';
import { SIGNED_COPY } from '../lib/pdf-review';
import { flattenSignatures } from '../lib/pdf-signatures';
import { PageCopier } from '../lib/pdf-split';
import { findPagePii, parseBoxes, type PdfRect } from '../lib/textmap';
import { bool, bytesOf, makeFile, num, str, throwIfAborted, u8Part } from '../lib/util';

/** What a signature shows becomes part of its page first, so that it's searched and blacked out like the rest. */
export async function openForRedaction(bytes: Uint8Array, name: string, password?: string) {
	const source = await loadPdf(bytes, name, password);
	const signed = await flattenSignatures(source);
	return signed ? { source, signed, bytes: await savePdf(source), password: undefined } : { source, signed, bytes, password };
}

export const run: RunFn = async (files, params, ctx) => {
	const f = files[0]!;
	const { source, signed, bytes, password } = await openForRedaction(await bytesOf(f), f.name, str(params.password) || undefined);
	const pdfjsDoc = await openPdfjs(bytes, f.name, ctx.assetUrl, password);
	try {
		const opts = {
			emails: bool(params.emails),
			phones: bool(params.phones),
			ids: bool(params.ids),
			words: str(params.words).split(',').map((w) => w.trim()).filter(Boolean)
		};
		const byPage = new Map<number, PdfRect[]>();
		const counts = new Map<string, number>();
		for (const r of parseBoxes(str(params.boxes))) {
			byPage.set(r.page, [...(byPage.get(r.page) ?? []), r]);
			counts.set('manual', (counts.get('manual') ?? 0) + 1);
		}
		for (let n = 1; n <= pdfjsDoc.numPages; n++) {
			throwIfAborted(ctx.signal);
			ctx.progress((n - 1) / pdfjsDoc.numPages / 2, phrase('Scanning page {count}', { count: n }));
			const found = await findPagePii(pdfjsDoc, n, opts);
			for (const r of found) counts.set(r.kind ?? 'manual', (counts.get(r.kind ?? 'manual') ?? 0) + 1);
			if (found.length) byPage.set(n, [...(byPage.get(n) ?? []), ...found]);
		}

		// The two libraries can number the pages of a slightly damaged PDF differently, so they're matched by their object.
		const numbered = new Map(source.getPages().map((page, i) => [page.ref.objectNumber, i]));
		const from: (number | undefined)[] = [];
		for (let n = 1; n <= pdfjsDoc.numPages; n++) from.push(numbered.get((await pdfjsDoc.getPage(n)).ref?.num ?? -1));
		// A page can be listed more than once.
		for (const [i, index] of from.entries()) {
			const same = from.flatMap((other, k) => (index !== undefined && other === index ? (byPage.get(k + 1) ?? []) : []));
			if (same.length) byPage.set(i + 1, same);
		}
		const marked = from.map((_, i) => byPage.has(i + 1));
		const gone = from.filter((index, i) => index !== undefined && marked[i]) as number[];
		// Pages share resources, links and form fields, so the others are cut loose from the redacted ones first.
		const copier = await PageCopier.of(source, ctx, byPage.size ? gone : undefined);
		const lost = from.some((index, i) => index === undefined && marked[i]);
		// One that can't be cut loose for sure becomes a picture too.
		const places = from.map((index, i) => ({ from: index, blank: lost || marked[i] || index === undefined || !copier.canCopy(index) }));
		const out = await copier.copy(places);
		const pictures = places.flatMap(({ blank }, i) => (blank ? [i] : []));
		const dpi = num(params.dpi, 200);
		for (const [k, i] of pictures.entries()) {
			throwIfAborted(ctx.signal);
			ctx.progress(0.5 + k / pictures.length / 2, phrase('Redacting page {count}', { count: i + 1 }));
			const { canvas, ctx: g, viewport, base, page } = await renderPage(pdfjsDoc, i + 1, dpi);
			g.fillStyle = '#000';
			for (const r of byPage.get(i + 1) ?? []) {
				const box = toViewportRect(viewport, r.x, r.y, r.x + r.w, r.y + r.h);
				g.fillRect(box.x, box.y, box.w, box.h);
			}
			const jpeg = await canvasToBlob(canvas, 'image/jpeg', 0.88);
			page.cleanup();
			canvas.width = canvas.height = 0;
			const image = await out.embedJpg(new Uint8Array(await jpeg.arrayBuffer()));
			// The picture replaces the page: hidden text under the boxes is gone.
			const picture = out.getPage(i);
			picture.setSize(base.width, base.height);
			picture.drawImage(image, { x: 0, y: 0, width: base.width, height: base.height });
		}
		await stripPdfMetadata(out);
		const saved = await savePdf(out);
		// What was found must not be in the new file, whatever is odd about the old one.
		const check = await openPdfjs(saved, f.name, ctx.assetUrl);
		try {
			for (let n = 1; n <= check.numPages; n++) {
				throwIfAborted(ctx.signal);
				if ((await findPagePii(check, n, opts)).length) throw unreadable(f.name);
			}
		} finally {
			await closePdfjs(check);
		}
		const summary = [...counts.entries()].map(([kind, c]) => `${c} ${kind}`).join(', ');
		ctx.log(
			summary
				? phrase('Redacted {summary} on {size} page(s)', { summary, size: byPage.size })
				: 'Nothing found to redact — metadata removed.'
		);
		if (signed) ctx.log(SIGNED_COPY, true);
		return [makeFile(renameFile(f.name, { suffix: 'redacted' }), PDF_MIME, u8Part(saved))];
	} finally {
		await closePdfjs(pdfjsDoc);
	}
};
