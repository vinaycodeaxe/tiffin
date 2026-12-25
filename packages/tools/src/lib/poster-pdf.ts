/** The poster splitter's finished PDF: one copy of the picture, shown through a window on each sheet. */
import { clip, endPath, popGraphicsState, pushGraphicsState, rectangle, type PDFDocument } from '@cantoo/pdf-lib';
import { phrase, type UiMessage } from '@tiffin/core';
import { addSheet, drawArt, printDocument } from './page-pdf';
import { savePdf } from './pdf';
import { MM } from './pdf-crop';
import { StandardTextFonts } from './pdf-text';
import type { DrawPicture } from './picture';
import { guideArt, sheetArt, type PosterPlan } from './poster';
import { throwIfAborted, tick } from './util';

export async function posterPdf(
	plan: PosterPlan,
	/** Start with a page that shows how the sheets go together. */
	guide: boolean,
	unit: 'cm' | 'in',
	embed: (doc: PDFDocument) => Promise<DrawPicture>,
	signal: AbortSignal,
	progress: (message: UiMessage) => void
): Promise<Uint8Array> {
	const doc = await printDocument('Poster');
	const draw = await embed(doc);
	const fonts = new StandardTextFonts(doc);
	throwIfAborted(signal);
	if (guide) {
		const { art, place } = guideArt(plan, unit);
		const page = addSheet(doc, art);
		draw(page, { x: place.x * MM, y: (art.height - place.y - place.height) * MM, width: place.width * MM, height: place.height * MM });
		drawArt(page, art, fonts);
	}
	for (const [i, s] of plan.sheets.entries()) {
		if (i % 10 === 0) {
			progress(phrase('Sheet {index} of {count}…', { index: i + 1, count: plan.sheets.length }));
			await tick();
			throwIfAborted(signal);
		}
		const art = sheetArt(plan, s);
		const page = addSheet(doc, art);
		const m = plan.margin;
		page.pushOperators(
			pushGraphicsState(),
			rectangle(m * MM, (art.height - m - s.height) * MM, s.width * MM, s.height * MM),
			clip(),
			endPath()
		);
		draw(page, { x: (m - s.x) * MM, y: (art.height - m + s.y - plan.height) * MM, width: plan.width * MM, height: plan.height * MM });
		page.pushOperators(popGraphicsState());
		drawArt(page, art, fonts);
	}
	throwIfAborted(signal);
	return savePdf(doc);
}
