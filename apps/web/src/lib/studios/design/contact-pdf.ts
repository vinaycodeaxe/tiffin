import { PDFDocument } from '@cantoo/pdf-lib';
import { phrase, ToolError, type UiMessage } from '@tiffin/core';
import { savePdf } from '@tiffin/tools/lib/pdf';
import { graphemes, pdfTextFonts } from '@tiffin/tools/lib/pdf-text';
import { canvasToBlob } from '@tiffin/tools/lib/pdfjs';
import { contain, type ContactLayout } from '@tiffin/tools/lib/print';
import { openStill } from '@tiffin/tools/lib/stills';
import { makeFile, throwIfAborted, u8Part } from '@tiffin/tools/lib/util';
import { getDevice } from '#lib/engine/executor.js';
import { assetUrl } from '#lib/paths.js';
import { context, type Artwork } from '../publishing/stills.svelte.js';

export async function contactPdf(
	items: Artwork[],
	layout: ContactLayout,
	labels: string[],
	signal: AbortSignal,
	progress: (message: UiMessage) => void
) {
	throwIfAborted(signal);
	const doc = await PDFDocument.create();
	const { width, height, margin, pages, cells, capacity } = layout;
	const title = 'Contact sheet';
	const texts = [title, 'Page 0123456789 of 0', '…', ...labels];
	const fonts = await pdfTextFonts(doc, { assetUrl }, texts);
	if (fonts.unsupported(texts).length)
		throw new ToolError(
			'Some filenames use characters the PDF fonts cannot draw. Switch to numbers only.'
		);
	const canvas = document.createElement('canvas');
	try {
		for (let i = 0; i < pages; i++) {
			throwIfAborted(signal);
			const page = doc.addPage([width, height]);
			fonts.draw(page, title, { x: margin, y: height - 35, size: 16 });
			fonts.draw(page, `Page ${i + 1} of ${pages}`, {
				x: width - margin,
				y: height - 35,
				size: 10,
				align: 'right'
			});
			for (const cell of cells.slice(i * capacity, (i + 1) * capacity)) {
				throwIfAborted(signal);
				progress(
					phrase('Page {index} of {pages} · Photo {value} of {count}…', {
						index: i + 1,
						pages,
						value: cell.index + 1,
						count: items.length
					})
				);
				const item = items[cell.index]!;
				const fit = contain(item.width, item.height, cell.width, cell.height);
				// At most 144 PPI. Embed the white-backed thumbnail, never the source file or its tags.
				const w = Math.max(1, Math.min(item.width, Math.round(fit.width * 2)));
				const h = Math.max(1, Math.min(item.height, Math.round(fit.height * 2)));
				const { image } = await openStill(item.file, getDevice(), signal, {
					side: Math.max(w, h)
				});
				try {
					const g = context(canvas, w, h);
					g.fillStyle = '#fff';
					g.fillRect(0, 0, w, h);
					g.imageSmoothingQuality = 'high';
					g.drawImage(image, 0, 0, w, h);
				} finally {
					image.close();
				}
				const jpg = await canvasToBlob(canvas, 'image/jpeg', 0.9);
				throwIfAborted(signal);
				const photo = await doc.embedJpg(await jpg.arrayBuffer());
				page.drawImage(photo, {
					x: cell.x + (cell.width - fit.width) / 2,
					y: height - cell.y - (cell.height + fit.height) / 2,
					width: fit.width,
					height: fit.height
				});
				const label = labels[cell.index]!;
				let short = label;
				if (fonts.measure(short, 9) > cell.width) {
					const parts = graphemes(label);
					do {
						parts.pop();
						short = `${parts.join('')}…`;
					} while (parts.length && fonts.measure(short, 9) > cell.width);
				}
				fonts.draw(page, short, {
					x: cell.x + cell.width / 2,
					y: height - cell.y - cell.height - 11,
					size: 9,
					align: 'center'
				});
			}
		}
		throwIfAborted(signal);
		progress('Writing PDF…');
		return makeFile('contact-sheet.pdf', 'application/pdf', u8Part(await savePdf(doc)));
	} finally {
		canvas.width = canvas.height = 0;
	}
}
