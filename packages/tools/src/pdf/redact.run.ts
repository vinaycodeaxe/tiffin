import { phrase, renameFile, type RunFn } from '@tiffin/core';
import { canvasToBlob, closePdfjs, openPdfjs, renderPage, toViewportRect } from '../lib/pdfjs';
import { dropUnused, loadPdf, PDF_MIME, savePdf } from '../lib/pdf';
import { stripPdfMetadata } from '../lib/pdf-metadata';
import { PageCopier } from '../lib/pdf-split';
import { findPagePii, parseBoxes, type PdfRect } from '../lib/textmap';
import { bool, bytesOf, makeFile, num, str, throwIfAborted, u8Part } from '../lib/util';

export const run: RunFn = async (files, params, ctx) => {
	const f = files[0]!;
	const bytes = await bytesOf(f);
	const password = str(params.password) || undefined;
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

		const all = Array.from({ length: pdfjsDoc.numPages }, (_, i) => i);
		// Pages share resources, links and form fields, so the others are cut loose from the redacted ones first.
		const copier = await PageCopier.of(await loadPdf(bytes, f.name, password), ctx, byPage.size > 0);
		// One that can't be cut loose for sure becomes a picture too.
		const pictures = new Set(all.filter((i) => byPage.has(i + 1) || !copier.canCopy(i)));
		const out = await copier.copy(all, pictures);
		const dpi = num(params.dpi, 200);
		let k = 0;
		for (const i of pictures) {
			throwIfAborted(ctx.signal);
			ctx.progress(0.5 + k++ / pictures.size / 2, phrase('Redacting page {count}', { count: i + 1 }));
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
		stripPdfMetadata(out);
		await dropUnused(out);
		const summary = [...counts.entries()].map(([kind, c]) => `${c} ${kind}`).join(', ');
		ctx.log(
			summary
				? phrase('Redacted {summary} on {size} page(s)', { summary, size: byPage.size })
				: 'Nothing found to redact — metadata removed.'
		);
		return [makeFile(renameFile(f.name, { suffix: 'redacted' }), PDF_MIME, u8Part(await savePdf(out)))];
	} finally {
		await closePdfjs(pdfjsDoc);
	}
};
