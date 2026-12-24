/** The paper maker's finished PDF. */
import { PDFName } from '@cantoo/pdf-lib';
import { ToolError } from '@tiffin/core';
import { requireGlyphs } from './page-art';
import { addSheet, drawArt, printDocument } from './page-pdf';
import { paperKinds, paperLayout, tidy, type PaperDesign } from './paper-maker';
import { savePdf } from './pdf';
import { pdfTextFonts, type AssetContext } from './pdf-text';

export async function paperPdf(d: PaperDesign, pages: number, assets: AssetContext): Promise<Uint8Array> {
	if (!Number.isInteger(pages) || pages < 1 || pages > 100) throw new ToolError('Make 1 to 100 pages at a time.');
	const kind = paperKinds.find((k) => k.id === d.kind)!;
	const doc = await printDocument(`${kind.label} paper, ${tidy(d.spacing)} mm`);
	const fonts = await pdfTextFonts(doc, assets, [d.heading, '5 cm']);
	requireGlyphs(fonts, [d.heading]);
	const art = paperLayout(d, fonts);
	const first = addSheet(doc, art);
	drawArt(first, art, fonts);
	// Every page is the same, so they share one drawing instead of repeating it.
	for (let i = 1; i < pages; i++) {
		const page = addSheet(doc, art);
		page.node.set(PDFName.Contents, first.node.get(PDFName.Contents)!);
		const resources = first.node.get(PDFName.of('Resources'));
		if (resources) page.node.set(PDFName.of('Resources'), resources);
	}
	return savePdf(doc);
}
