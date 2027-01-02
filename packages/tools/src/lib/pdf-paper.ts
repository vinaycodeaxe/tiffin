import { PageSizes, PDFDocument, PDFName, PDFNumber } from '@cantoo/pdf-lib';
import { phrase, ToolError, type TFile } from '@tiffin/core';
import { MM } from './pdf-crop';
import { drawFit, printPages } from './pdf-print';
import { checkedPdf, reviewPdf } from './pdf-review';
import { flattenSignatures } from './pdf-signatures';
import { throwIfAborted, tick } from './util';

export interface PaperOptions {
	paper: 'original' | 'A3' | 'A4' | 'A5' | 'Letter' | 'Legal';
	margin: number;
	binding: number;
	side: 'left' | 'right' | 'mirror';
}

export async function layoutPdf(file: TFile, options: PaperOptions, signal: AbortSignal) {
	const { paper, margin, binding, side } = options;
	if (!(margin >= 0 && margin <= 50 && binding >= 0 && binding <= 80))
		throw new ToolError('Use a margin from 0 to 50 mm and a binding allowance from 0 to 80 mm.');
	const pdf = await reviewPdf(file, signal);
	await flattenSignatures(pdf.doc);
	const out = await PDFDocument.create({ updateMetadata: false });
	const { views, embedded } = await printPages(pdf.doc, out);
	const sheets = [];
	for (const [i, view] of views.entries()) {
		if (i % 5 === 0) await tick();
		throwIfAborted(signal);
		const unit = pdf.doc.getPage(i).node.lookupMaybe(PDFName.of('UserUnit'), PDFNumber)?.asNumber() ?? 1;
		if (!(unit > 0 && unit <= 75_000)) throw new ToolError(phrase('Page {index} has an invalid unit size.', { index: i + 1 }));
		const sourceWidth = view.width * unit;
		const sourceHeight = view.height * unit;
		const landscape = sourceWidth > sourceHeight;
		const size = paper === 'original' ? undefined : PageSizes[paper];
		const width = size ? size[landscape ? 1 : 0] : sourceWidth;
		const height = size ? size[landscape ? 0 : 1] : sourceHeight;
		const left = side === 'left' || (side === 'mirror' && i % 2 === 0);
		const box = {
			x: (margin + (left ? binding : 0)) * MM, y: margin * MM,
			width: width - (2 * margin + binding) * MM, height: height - 2 * margin * MM
		};
		if (Math.max(width, height) > 14400) throw new ToolError(
			phrase('Page {index} is too large. Choose a standard paper size.', { index: i + 1 })
		);
		if (Math.min(box.width, box.height) < 1) throw new ToolError(
			phrase(
				'No printable area left on page {index}. Reduce the margins or choose larger paper.',
				{ index: i + 1 }
			)
		);
		const scale = drawFit(out.addPage([width, height]), embedded[i]!, view, box);
		sheets.push({ width, height, sourceWidth, sourceHeight, left, scale: scale / unit });
	}
	const copy = await checkedPdf(out, out.getPages(), 'layout.pdf', signal);
	return { copy, sheets };
}
