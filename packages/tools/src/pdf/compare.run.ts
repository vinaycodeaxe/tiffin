import { PDFDocument, rgb } from '@cantoo/pdf-lib';
import { phrase, baseName, ToolError, type RunFn } from '@tiffin/core';
import { ADDED, pixelDiff, REMOVED, textChanges } from '../lib/pdf-compare';
import { PDF_MIME, savePdf } from '../lib/pdf';
import { pdfTextFonts } from '../lib/pdf-text';
import { canvasToBlob, closePdfjs, openPdfjs, renderPage, type PDFDocumentProxy } from '../lib/pdfjs';
import { bytesOf, makeFile, num, str, throwIfAborted, u8Part } from '../lib/util';
import { pageText } from './to-text.run';

/** Fewer changed pixels than this is rendering noise, not an edit. */
const NOISE = 24;

function pixels(canvas: HTMLCanvasElement, width: number, height: number): Uint8ClampedArray {
	let source = canvas;
	if (canvas.width !== width || canvas.height !== height) {
		source = document.createElement('canvas');
		source.width = width;
		source.height = height;
		const g = source.getContext('2d')!;
		g.fillStyle = '#ffffff';
		g.fillRect(0, 0, width, height);
		g.drawImage(canvas, 0, 0);
	}
	return source.getContext('2d')!.getImageData(0, 0, width, height).data;
}

export const run: RunFn = async (files, params, ctx) => {
	if (files.length !== 2) throw new ToolError('Compare needs exactly two PDFs.', 'Add the original first, then the changed version.');
	const [fa, fb] = [files[0]!, files[1]!];
	const password = str(params.password) || undefined;
	const docs: PDFDocumentProxy[] = [];
	try {
		const a = await openPdfjs(await bytesOf(fa), fa.name, ctx.assetUrl, password);
		docs.push(a);
		const b = await openPdfjs(await bytesOf(fb), fb.name, ctx.assetUrl, password);
		docs.push(b);
		const textA: string[][] = [];
		const textB: string[][] = [];
		for (let n = 1; n <= a.numPages; n++) textA.push((await pageText(a, n)).lines);
		for (let n = 1; n <= b.numPages; n++) textB.push((await pageText(b, n)).lines);
		const text = textChanges(fa.name, fb.name, textA, textB);

		const dpi = num(params.dpi, 96);
		const shared = Math.min(a.numPages, b.numPages);
		const overlays: { page: number; jpg: Uint8Array; w: number; h: number; ratio: number }[] = [];
		for (let i = 1; i <= shared; i++) {
			throwIfAborted(ctx.signal);
			ctx.progress(0.1 + ((i - 1) / shared) * 0.8, phrase('Comparing page {index} of {shared}', { index: i, shared }));
			const ra = await renderPage(a, i, dpi);
			const rb = await renderPage(b, i, dpi);
			const w = Math.max(ra.canvas.width, rb.canvas.width);
			const h = Math.max(ra.canvas.height, rb.canvas.height);
			const diff = pixelDiff(pixels(ra.canvas, w, h), pixels(rb.canvas, w, h), w, h);
			ra.page.cleanup();
			rb.page.cleanup();
			if (diff.changed <= NOISE) continue;
			const c = document.createElement('canvas');
			c.width = w;
			c.height = h;
			c.getContext('2d')!.putImageData(new ImageData(diff.data, w, h), 0, 0);
			overlays.push({ page: i, jpg: new Uint8Array(await (await canvasToBlob(c, 'image/jpeg', 0.85)).arrayBuffer()), w, h, ratio: diff.changed / (w * h) });
		}

		const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;
		/** Text, size, bold, and extra space after it. */
		const summary: [string, number, boolean, number?][] = [
			['PDF comparison', 22, true, 6],
			[`Original: ${fa.name} (${plural(a.numPages, 'page')})`, 11, false],
			[`Changed: ${fb.name} (${plural(b.numPages, 'page')})`, 11, false, 8],
			[overlays.length ? `Visual changes on ${overlays.length === 1 ? 'page' : 'pages'} ${overlays.map((o) => o.page).join(', ')}` : 'No visual changes on the pages both files share.', 13, true],
			...(a.numPages !== b.numPages
				? [[a.numPages > b.numPages ? `Pages ${b.numPages + 1}–${a.numPages} are only in the original.` : `Pages ${a.numPages + 1}–${b.numPages} are only in the changed file.`, 11, false] as [string, number, boolean]]
				: []),
			[text.added || text.removed ? `Text: ${plural(text.removed, 'line')} removed, ${text.added} added — see the .txt report.` : 'Text: no differences.', 11, false]
		];
		const legends: [readonly [number, number, number], string][] = [
			[REMOVED, 'Red: only in the original (removed)'],
			[ADDED, 'Blue: only in the changed file (added)'],
			[[200, 200, 200], 'Grey: unchanged']
		];
		const captions = overlays.map((o) => `Page ${o.page} — ${(o.ratio * 100).toFixed(1)}% changed · red: removed · blue: added`);

		const report = await PDFDocument.create();
		// File names in any script print as they are (Latin-only reports use the built-in Helvetica).
		const fonts = await pdfTextFonts(report, ctx, [...summary.map(([t]) => t), ...legends.map(([, t]) => t), ...captions], { bold: true });
		const page1 = report.addPage([595.28, 841.89]);
		let y = 770;
		for (const [t, size, bold, gap = 0] of summary) {
			const drawn = fonts.draw(page1, t, { x: 56, y, size, bold, maxWidth: 480, lineHeight: size * 1.25, color: rgb(0.1, 0.1, 0.12) });
			y -= size * 1.7 + (drawn.lines.length - 1) * size * 1.25 + gap;
		}
		y -= 12;
		for (const [color, label] of legends) {
			page1.drawRectangle({ x: 56, y: y - 2, width: 12, height: 12, color: rgb(color[0] / 255, color[1] / 255, color[2] / 255) });
			fonts.draw(page1, label, { x: 76, y, size: 11 });
			y -= 20;
		}

		const scale = 72 / dpi;
		for (const [i, o] of overlays.entries()) {
			const img = await report.embedJpg(o.jpg);
			const pw = o.w * scale;
			const ph = o.h * scale;
			const page = report.addPage([pw, ph + 26]);
			page.drawImage(img, { x: 0, y: 0, width: pw, height: ph });
			fonts.draw(page, captions[i]!, { x: 8, y: ph + 9, size: 9, color: rgb(0.2, 0.2, 0.25) });
		}
		const base = `${baseName(fa.name)}-vs-${baseName(fb.name)}`;
		ctx.log(
			overlays.length || text.added || text.removed
				? phrase(
						overlays.length === 1
							? 'Changes on page {value2}; text: {removed} removed, {added} added'
							: 'Changes on pages {value2}; text: {removed} removed, {added} added',
						{ value2: overlays.map((o) => o.page).join(', ') || '—', removed: text.removed, added: text.added }
					)
				: 'The two PDFs look the same'
		);
		return [makeFile(`${base}.pdf`, PDF_MIME, u8Part(await savePdf(report))), makeFile(`${base}-changes.txt`, 'text/plain', text.text)];
	} finally {
		for (const d of docs) await closePdfjs(d);
	}
};
