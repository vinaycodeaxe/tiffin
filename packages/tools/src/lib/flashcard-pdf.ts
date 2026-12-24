/** Flashcards as double-sided sheets. */
import { Duplex } from '@cantoo/pdf-lib';
import { phrase, ToolError } from '@tiffin/core';
import { cardPages, type Card, type CardStyle } from './flashcards';
import { requireGlyphs } from './page-art';
import { addSheet, drawArt, printDocument } from './page-pdf';
import { savePdf } from './pdf';
import { pdfTextFonts, type AssetContext } from './pdf-text';

export async function cardsPdf(cards: Card[], style: CardStyle, assets: AssetContext): Promise<Uint8Array> {
	if (!cards.length) throw new ToolError('Add at least one card with both sides.');
	const doc = await printDocument('Flashcards');
	doc.catalog.getOrCreateViewerPreferences().setDuplex(style.flip === 'long' ? Duplex.DuplexFlipLongEdge : Duplex.DuplexFlipShortEdge);
	const texts = cards.flatMap((c) => [c.front, c.back]);
	const fonts = await pdfTextFonts(doc, assets, texts);
	requireGlyphs(fonts, texts.map((t) => t.replace(/\n/g, ' ')));
	const { pages, long } = cardPages(cards, style, fonts);
	if (long.length) throw new ToolError(
		phrase('Too much text for this card size on card {cards}.', { cards: long.slice(0, 8).map((i) => i + 1).join(', ') + (long.length > 8 ? '…' : '') }),
		'Print fewer cards on each sheet, or shorten the text.'
	);
	for (const art of pages) drawArt(addSheet(doc, art), art, fonts);
	return savePdf(doc);
}
