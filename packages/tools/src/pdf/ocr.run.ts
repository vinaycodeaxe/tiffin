import {
	beginText,
	endText,
	popGraphicsState,
	pushGraphicsState,
	setCharacterSqueeze,
	setFontAndSize,
	setTextMatrix,
	setTextRenderingMode,
	showText,
	StandardFonts,
	TextRenderingMode,
	type PDFFont
} from '@cantoo/pdf-lib';
import { formatCount, phrase, renameFile, type RunFn } from '@tiffin/core';
import { pictureOf, readerOf, withOcr } from '../lib/ocr';
import { isWhole } from '../lib/ocr-scan';
import { readPage } from '../lib/ocr-text';
import { loadPdf, PDF_MIME, savePdf } from '../lib/pdf';
import { SIGNED_COPY } from '../lib/pdf-review';
import { flattenSignatures } from '../lib/pdf-signatures';
import { canvasToBlob, closePdfjs, openPdfjs, renderPage } from '../lib/pdfjs';
import { bool, bytesOf, makeFile, num, str, throwIfAborted, u8Part } from '../lib/util';

/** Helvetica only covers WinAnsi; replace anything else so encoding never throws. */
function encodable(font: PDFFont, text: string): string {
	try {
		font.encodeText(text);
		return text;
	} catch {
		// eslint-disable-next-line no-control-regex
		return text.replace(/[^\u0020-\u007e\u00a0-\u00ff]/g, '?');
	}
}

export const run: RunFn = async (files, params, ctx) => {
	const f = files[0]!;
	const bytes = await bytesOf(f);
	const password = str(params.password) || undefined;
	const lang = str(params.lang, 'eng');
	const dpi = num(params.dpi, 200);
	const skipText = bool(params.skipText);
	ctx.progress(0, 'Loading OCR engine');
	const loading = (p: number, status: string) => {
		if (status.includes('loading')) ctx.progress(p * 0.05, 'Loading OCR engine');
	};
	return withOcr(lang, ctx, loading, async (worker) => {
		const pdfjsDoc = await openPdfjs(bytes, f.name, ctx.assetUrl, password);
		try {
			const doc = await loadPdf(bytes, f.name, password);
			const signed = await flattenSignatures(doc);
			const font = await doc.embedFont(StandardFonts.Helvetica);
			let recognised = 0;
			let skipped = 0;
			let words = 0;
			for (let n = 1; n <= pdfjsDoc.numPages; n++) {
				throwIfAborted(ctx.signal);
				ctx.progress(
					0.05 + ((n - 1) / pdfjsDoc.numPages) * 0.95,
					phrase('Reading page {count} of {numPages}', { count: n, numPages: pdfjsDoc.numPages })
				);
				if (skipText) {
					const page = await pdfjsDoc.getPage(n);
					const content = await page.getTextContent();
					const chars = (content.items as { str?: string }[]).reduce((c, i) => c + (i.str?.trim().length ?? 0), 0);
					page.cleanup();
					if (chars > 20) {
						skipped++;
						continue;
					}
				}
				// What a signature shows is text in the copy already, so it isn't read again.
				const fields = signed ? await (await pdfjsDoc.getPage(n)).getAnnotations() : [];
				const without = fields.filter(({ fieldType }) => fieldType === 'Sig').map(({ id }): string => id);
				const { canvas, ctx: drawn, viewport, page } = await renderPage(pdfjsDoc, n, dpi, without.length ? { without } : {});
				const picture = await pictureOf(drawn, () => canvasToBlob(canvas, 'image/png'));
				// It isn't straightened: the words have to stay where they are on the page.
				const read = readerOf(worker, picture, { dpi, straighten: false });
				const { blocks } = await readPage(
					(mode, area) => {
						throwIfAborted(ctx.signal);
						return read(mode, area);
					},
					(words) => isWhole(words, picture)
				);
				page.cleanup();
				canvas.width = canvas.height = 0;
				const target = doc.getPage(n - 1);
				const fontKey = target.node.newFontDictionary(font.name, font.ref);
				const ops = [pushGraphicsState(), beginText(), setTextRenderingMode(TextRenderingMode.Invisible)];
				for (const block of blocks) {
					for (const para of block.paragraphs) {
						for (const line of para.lines) {
							for (const w of line.words) {
								const text = encodable(font, w.text.trim());
								if (!text || w.confidence < 30) continue;
								const { x0, y0, x1, y1 } = w.place ?? w.bbox;
								const [bx, by] = viewport.convertToPdfPoint(x0, y1) as [number, number];
								const [ex, ey] = viewport.convertToPdfPoint(x1, y1) as [number, number];
								const [tx, ty] = viewport.convertToPdfPoint(x0, y0) as [number, number];
								const width = Math.hypot(ex - bx, ey - by);
								const height = Math.hypot(tx - bx, ty - by);
								if (width < 0.5 || height < 0.5) continue;
								const size = Math.max(1, height * 0.85);
								const natural = font.widthOfTextAtSize(text, size);
								const squeeze = Math.min(500, Math.max(10, (width / Math.max(natural, 0.01)) * 100));
								const angle = Math.atan2(ey - by, ex - bx);
								const cos = Math.cos(angle);
								const sin = Math.sin(angle);
								// Its box ends where letters hang down, such as g and p. Without any, they stand on its lower edge.
								const below = /[gjpqy,;()[\]]/.test(text) ? 0.2 * height : 0;
								ops.push(
									setFontAndSize(fontKey, size),
									setCharacterSqueeze(squeeze),
									setTextMatrix(cos, sin, -sin, cos, bx - sin * below, by + cos * below),
									// pdf-text: latin-only — English OCR output, made encodable above.
									showText(font.encodeText(text))
								);
								words++;
							}
						}
					}
				}
				ops.push(endText(), popGraphicsState());
				target.pushOperators(...ops);
				recognised++;
			}
			ctx.log(
				recognised
					? phrase('Recognised {words} words on {recognised} page(s){value}', {
							words: formatCount(words),
							recognised,
							value: skipped ? phrase('; {skipped} page(s) already had text', { skipped }) : ''
						})
					: 'Every page already has text — nothing to OCR.'
			);
			if (signed) ctx.log(SIGNED_COPY, true);
			return [makeFile(renameFile(f.name, { suffix: 'ocr' }), PDF_MIME, u8Part(await savePdf(doc)))];
		} finally {
			await closePdfjs(pdfjsDoc);
		}
	});
};
