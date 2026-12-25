/** PDF print colours in the browser: finds dark pages, recolours the chosen ones and rewrites their pictures. */
import { PDFDict, PDFDocument, PDFName, PDFNumber, PDFObjectCopier, PDFRawStream } from '@cantoo/pdf-lib';
import { parsePageRanges, phrase, ToolError, type RunContext } from '@tiffin/core';
import { dropUnused, loadPdf, mayBeSigned, savePdf } from './pdf';
import { pageTone, PrintRecolourer, type PictureCodec, type PrintMode, type RecolourReport } from './pdf-colours';
import { canvasToBlob, closePdfjs, openPdfjs, renderPage, type PDFDocumentProxy } from './pdfjs';
import { throwIfAborted, tick } from './util';

const n = PDFName.of;

export interface PrintColours {
	mode: PrintMode;
	/** Page ranges, as typed. */
	pages: string;
	/** Swap light and dark only on pages that are mostly dark. */
	darkOnly: boolean;
	/** Greyscale: also swap light and dark on dark pages. */
	lighten: boolean;
	keepPhotos: boolean;
	password?: string;
}

export interface PrintReport extends RecolourReport {
	/** Page numbers from 1. */
	changed: number[];
	/** Chosen, but already light, so left alone. */
	light: number[];
	/** Chosen, but not readable enough to change, so left alone. */
	kept: number[];
}

type Assets = Pick<RunContext, 'assetUrl' | 'signal'> & Partial<Pick<RunContext, 'progress'>>;

/** How light a dark page's background is, or null for a light page and for one that can't be shown. */
async function darkBase(doc: PDFDocumentProxy, page: number, signal?: AbortSignal): Promise<number | null> {
	const rendered = await renderPage(doc, page, 18, { signal }).catch(() => null);
	if (signal) throwIfAborted(signal);
	if (!rendered) return null;
	const { width, height } = rendered.canvas;
	const { dark, base } = pageTone(rendered.ctx.getImageData(0, 0, width, height).data);
	rendered.page.cleanup();
	rendered.canvas.width = rendered.canvas.height = 0;
	return dark > 0.5 ? base : null;
}

/** Lets pdf.js decode pictures: each becomes a page of its own size in a throwaway PDF. */
function browserCodec(name: string, { assetUrl, signal }: Assets): PictureCodec {
	return {
		async open(pictures) {
			const sheet = await PDFDocument.create({ updateMetadata: false });
			for (const { dict, contents } of pictures) {
				const plain = PDFDict.fromMapWithContext(new Map(dict.entries()), dict.context);
				for (const key of ['SMask', 'Mask', 'SMaskInData', 'OC', 'Metadata']) plain.delete(n(key));
				// One without a proper size gets a blank page, which reads as "can't be decoded".
				const side = (key: string) => {
					const value = dict.lookup(n(key));
					return value instanceof PDFNumber && value.asNumber() >= 1 ? value.asNumber() : 1;
				};
				const page = sheet.addPage([side('Width'), side('Height')]);
				const copy = PDFObjectCopier.for(dict.context, sheet.context).copy(PDFRawStream.of(plain, contents));
				page.node.set(PDFName.Resources, sheet.context.obj({ XObject: { P: sheet.context.register(copy) } }));
				page.node.set(PDFName.Contents, sheet.context.register(sheet.context.flateStream(`${side('Width')} 0 0 ${side('Height')} 0 0 cm /P Do`)));
			}
			const doc = await openPdfjs(await sheet.save(), name, assetUrl, undefined, { signal });
			return {
				async read(index) {
					const { page, canvas, ctx } = await renderPage(doc, index + 1, 72, { signal });
					const { width, height } = canvas;
					const { data } = ctx.getImageData(0, 0, width, height);
					page.cleanup();
					canvas.width = canvas.height = 0;
					// pdf.js leaves out a picture it can't decode, which would otherwise come out as a white box.
					return data.every((value) => value === 255) ? null : { width, height, data };
				},
				close: () => closePdfjs(doc)
			};
		},
		async jpeg({ width, height, data }, grey) {
			const pixels = new ImageData(data as Uint8ClampedArray<ArrayBuffer>, width, height);
			if (grey) {
				// Browsers always write three channels, which printers count as colour.
				const { encode } = await import('@jsquash/jpeg');
				return new Uint8Array(await encode(pixels, { quality: 86, color_space: 1 }));
			}
			const canvas = document.createElement('canvas');
			canvas.width = width;
			canvas.height = height;
			canvas.getContext('2d')!.putImageData(pixels, 0, 0);
			const blob = await canvasToBlob(canvas, 'image/jpeg', 0.88);
			canvas.width = canvas.height = 0;
			return new Uint8Array(await blob.arrayBuffer());
		}
	};
}

export async function printColours(bytes: Uint8Array, name: string, options: PrintColours, ctx: Assets): Promise<{ bytes: Uint8Array; report: PrintReport }> {
	const { mode } = options;
	const progress = ctx.progress ?? (() => {});
	const doc = await loadPdf(bytes, name, options.password);
	if (mayBeSigned(doc)) throw new ToolError('This PDF may be digitally signed.', 'Changing its colours would break the signature. Use an unsigned copy.');
	const chosen = parsePageRanges(options.pages, doc.getPageCount());
	if (!chosen.length) throw new ToolError('No pages match that range.', 'Try “all” or something like 1-3, 5.');
	const dark = new Map<number, number>();
	if (mode === 'invert' || (mode === 'grey' && options.lighten)) {
		const view = await openPdfjs(bytes, name, ctx.assetUrl, options.password, { signal: ctx.signal });
		try {
			for (const [i, index] of chosen.entries()) {
				progress(0.35 * (i / chosen.length), phrase('Looking for dark pages: {index} of {count}', { index: i + 1, count: chosen.length }));
				const base = await darkBase(view, index + 1, ctx.signal);
				if (base !== null) dark.set(index, base);
			}
		} finally {
			await closePdfjs(view);
		}
	}
	const recolourer = new PrintRecolourer(doc, mode, options.keepPhotos);
	const changed: number[] = [];
	const light: number[] = [];
	const kept: number[] = [];
	let pause = 0;
	for (const [i, index] of chosen.entries()) {
		throwIfAborted(ctx.signal);
		if (mode === 'invert' && options.darkOnly && !dark.has(index)) {
			light.push(index + 1);
			continue;
		}
		if (performance.now() > pause) {
			await tick();
			throwIfAborted(ctx.signal);
			pause = performance.now() + 50;
		}
		progress(0.35 + 0.3 * (i / chosen.length), phrase('Changing page {index} of {count}', { index: i + 1, count: chosen.length }));
		const swap = mode === 'invert' || (mode === 'grey' && dark.has(index));
		// Pages that rely on white paper need dark paper when they are swapped on purpose.
		try {
			recolourer.page(doc.getPage(index), index, { swap, base: dark.get(index), paper: mode === 'invert' && !dark.has(index) });
			changed.push(index + 1);
		} catch {
			// Better one page in its old colours than no copy at all.
			kept.push(index + 1);
		}
	}
	await recolourer.finish(browserCodec(name, ctx), async (index, count) => {
		throwIfAborted(ctx.signal);
		progress(0.65 + 0.3 * (index / count), phrase('Changing picture {index} of {count}', { index: index + 1, count }));
		await tick();
	});
	throwIfAborted(ctx.signal);
	const report = { ...recolourer.report, changed, light, kept };
	if (!changed.length) return { bytes, report };
	// The pictures and drawing instructions that were replaced.
	await dropUnused(doc);
	return { bytes: await savePdf(doc), report };
}

/** One page as a PDF of its own, to try settings on without waiting for a whole document. */
export async function singlePage(source: PDFDocument, index: number): Promise<Uint8Array> {
	const out = await PDFDocument.create({ updateMetadata: false });
	for (const page of await out.copyPages(source, [index])) out.addPage(page);
	return savePdf(out);
}
