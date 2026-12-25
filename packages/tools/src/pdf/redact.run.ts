import { PDFDocument } from '@cantoo/pdf-lib';
import { phrase, renameFile, type RunFn } from '@tiffin/core';
import { canvasToBlob, closePdfjs, openPdfjs, renderPage, toViewportRect } from '../lib/pdfjs';
import { dropUnused, loadPdf, PDF_MIME, savePdf } from '../lib/pdf';
import { stripPdfMetadata } from '../lib/pdf-metadata';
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

		const source = await loadPdf(bytes, f.name, password);
		const out = await PDFDocument.create({ updateMetadata: false });
		const dpi = num(params.dpi, 200);
		let k = 0;
		for (let n = 1; n <= pdfjsDoc.numPages; n++) {
			throwIfAborted(ctx.signal);
			const rects = byPage.get(n);
			if (!rects?.length) {
				const [copied] = await out.copyPages(source, [n - 1]);
				out.addPage(copied!);
				continue;
			}
			ctx.progress(0.5 + k++ / Math.max(1, byPage.size) / 2, phrase('Redacting page {count}', { count: n }));
			const { canvas, ctx: g, viewport, base, page } = await renderPage(pdfjsDoc, n, dpi);
			g.fillStyle = '#000';
			for (const r of rects) {
				const box = toViewportRect(viewport, r.x, r.y, r.x + r.w, r.y + r.h);
				g.fillRect(box.x, box.y, box.w, box.h);
			}
			const jpeg = await canvasToBlob(canvas, 'image/jpeg', 0.88);
			page.cleanup();
			canvas.width = canvas.height = 0;
			const image = await out.embedJpg(new Uint8Array(await jpeg.arrayBuffer()));
			// The rasterised page replaces the original: hidden text under the boxes is gone.
			out.addPage([base.width, base.height]).drawImage(image, { x: 0, y: 0, width: base.width, height: base.height });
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
