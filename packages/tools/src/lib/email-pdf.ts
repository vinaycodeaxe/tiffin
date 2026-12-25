/** A printable copy of an email: its details and text. Pictures and the sender's layout stay in the original. */
import { PDFDocument, rgb, type PDFPage } from '@cantoo/pdf-lib';
import type { EmailMessage } from './email';
import { blocksToText, detailRows, spanText, type EmailBlock } from './email-text';
import { pdfTextFonts, type AssetContext } from './pdf-text';

const MARGIN = 48;
const [WIDTH, HEIGHT] = [595.28, 841.89];
const INK = rgb(0.08, 0.09, 0.11);
const MUTED = rgb(0.38, 0.4, 0.45);
const RULE = rgb(0.8, 0.82, 0.85);
/** About 1,000 pages, unless its lines are short. */
const MAX_TEXT = 4_000_000;
const MAX_PAGES = 1200;

export interface EmailPdf {
	bytes: Uint8Array;
	pages: number;
	/** Characters the fonts don't have, printed as empty boxes. */
	missing: string[];
	/** The text was too long to print in full. */
	cut: boolean;
}

export async function emailPdf(message: EmailMessage, blocks: readonly EmailBlock[], assets: AssetContext, timeZone?: string): Promise<EmailPdf> {
	const doc = await PDFDocument.create();
	const title = message.subject || 'Email';
	doc.setTitle(title);
	doc.setProducer('Tiffin (on-device)');
	doc.setCreator('Tiffin');
	const details = detailRows(message, timeZone).filter(([name]) => name !== 'Subject');
	const body: { block: EmailBlock; text: string }[] = [];
	let left = MAX_TEXT;
	for (const block of blocks) {
		if (left < 0) break;
		const text = block.kind === 'heading' || block.kind === 'paragraph' || block.kind === 'quote' ? spanText(block.spans) : blocksToText([block]);
		body.push({ block, text: text.slice(0, left) });
		left -= text.length;
	}
	let cut = left < 0;
	const texts = [title, ...details.flat(), ...body.map((part) => part.text), 'Page 1234567890 of'];
	const fonts = await pdfTextFonts(doc, assets, texts, { bold: true });

	let page!: PDFPage;
	let count = 0;
	let y = 0;
	const width = WIDTH - MARGIN * 2;
	const newPage = () => {
		page = doc.addPage([WIDTH, HEIGHT]);
		count++;
		y = HEIGHT - MARGIN;
	};
	const write = (text: string, { size = 10.5, bold = false, indent = 0, color = INK, bar = false } = {}) => {
		const lead = size * 1.42;
		for (const line of fonts.wrap(text, size, width - indent, { bold })) {
			if (y - lead < MARGIN) {
				if (count === MAX_PAGES) {
					cut = true;
					return;
				}
				newPage();
			}
			fonts.draw(page, line, { x: MARGIN + indent, y: y - size, size, bold, color });
			if (bar) page.drawLine({ start: { x: MARGIN + 3, y: y + 1 }, end: { x: MARGIN + 3, y: y - lead + 1 }, thickness: 1.5, color: RULE });
			y -= lead;
		}
	};
	const rule = () => {
		if (y - 14 < MARGIN) newPage();
		page.drawLine({ start: { x: MARGIN, y: y - 5 }, end: { x: WIDTH - MARGIN, y: y - 5 }, thickness: 0.7, color: RULE });
		y -= 14;
	};

	newPage();
	write(title, { size: 16, bold: true });
	y -= 6;
	for (const [name, value] of details) {
		if (y - 16 < MARGIN) newPage();
		fonts.draw(page, name, { x: MARGIN, y: y - 9.5, size: 9.5, bold: true, color: MUTED });
		write(value, { size: 9.5, indent: 76 });
	}
	rule();
	y -= 4;

	for (const { block, text } of body) {
		if (count === MAX_PAGES && cut) break;
		if (block.kind === 'rule') rule();
		else if (block.kind === 'heading') write(text, { size: Math.max(11, 15 - block.level), bold: true });
		else if (block.kind === 'quote') write(text, { indent: 12, color: MUTED, bar: true });
		else write(text, { indent: block.kind === 'list' ? 8 : 0 });
		y -= 7;
	}
	if (cut) {
		newPage();
		write('The message is longer than this copy.', { bold: true });
	}
	const pages = doc.getPages();
	pages.forEach((p, i) => fonts.draw(p, `Page ${i + 1} of ${pages.length}`, { x: WIDTH - MARGIN, y: MARGIN / 2, size: 8, align: 'right', color: MUTED }));
	return { bytes: await doc.save(), pages: pages.length, missing: fonts.unsupported(texts), cut };
}
