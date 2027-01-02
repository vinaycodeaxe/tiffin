import { rgb } from '@cantoo/pdf-lib';
import { phrase, renameFile, ToolError, type RunFn } from '@tiffin/core';
import { parseISODate, toISODate } from '../lib/dates';
import { loadUnlockedPdf, PDF_MIME, savePdf } from '../lib/pdf';
import { displayToPdf, visiblePage } from '../lib/pdf-edit';
import { checkedPdf, reviewPdf, SIGNED_COPY } from '../lib/pdf-review';
import { flattenSignatures } from '../lib/pdf-signatures';
import { pdfTextFonts } from '../lib/pdf-text';
import { bool, bytesOf, makeFile, num, str, throwIfAborted, u8Part } from '../lib/util';

function hexToRgb(hex: string) {
	const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
	const n = m ? parseInt(m[1]!, 16) : 0xd4361f;
	return rgb(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255);
}

export const run: RunFn = async (files, params, ctx) => {
	const f = files[0]!;
	const header = str(params.header).trim();
	const footer = str(params.footer).trim();
	const fields = !!(header || footer);
	const doc = fields ? (await reviewPdf(f, ctx.signal)).doc : await loadUnlockedPdf(await bytesOf(f), f.name);
	const signed = await flattenSignatures(doc);
	const pages = doc.getPages();
	const total = pages.length;
	const start = Math.floor(num(params.start, 1));
	const numbers = bool(params.numbers);
	const format = str(params.numberFormat, 'n-of-total');
	const position = str(params.numberPosition, 'bottom-center');
	const size = num(params.fontSize, 10);
	const watermark = str(params.watermark).trim();
	const opacity = num(params.opacity, 15) / 100;
	const color = hexToRgb(str(params.color, '#d4361f'));
	if (!numbers && !watermark && !fields) throw new ToolError('Nothing to add.', 'Turn on page numbers or type text.');
	const today = new Date();
	const date = str(params.date).trim() || toISODate({ y: today.getFullYear(), m: today.getMonth() + 1, d: today.getDate() });
	const digits = num(params.digits, 6);
	if (fields && !parseISODate(date)) throw new ToolError('Use a valid date in YYYY-MM-DD format.');
	if (fields && (!Number.isInteger(digits) || digits < 1 || digits > 12)) throw new ToolError('Use 1 to 12 Bates digits.');
	for (const line of [header, footer]) {
		if (line.length > 180 || /[\r\n]/.test(line)) throw new ToolError('Keep each header or footer to one line of up to 180 characters.');
		if (/[{}]/.test(line.replace(/\{(?:date|page|pages|seq|bates)\}/g, '')))
			throw new ToolError('Unknown field. Use {date}, {page}, {pages}, {seq} or {bates}.');
	}
	const lines = fields ? pages.map((_, i) => {
		const seq = String(start + i);
		const values: Record<string, string> = { date, page: String(i + 1), pages: String(total), seq, bates: seq.padStart(digits, '0') };
		const fill = (line: string) => line.replace(/\{(\w+)\}/g, (_, key: string) => values[key]!);
		return [fill(header), fill(footer)];
	}) : [];
	const labels = lines.flat();
	const font = await pdfTextFonts(doc, ctx, labels);
	if (font.unsupported(labels).length) throw new ToolError('The header or footer contains unsupported characters. Try Latin or Indian scripts without emoji.');
	// Latin watermarks use the built-in Helvetica Bold; other scripts are shaped and set in Tiffin's fonts.
	const text = watermark ? await pdfTextFonts(doc, ctx, [watermark], { bold: true }) : null;
	const missing = text?.unsupported([watermark], { bold: true }) ?? [];
	if (missing.length)
		throw new ToolError(
			phrase('The watermark contains characters Tiffin’s fonts can’t draw: “{value}”.', { value: missing.slice(0, 8).join('') }),
			'Use letters in Latin or India’s scripts, numbers and common punctuation.'
		);

	pages.forEach((page, i) => {
		throwIfAborted(ctx.signal);
		const { width, height, geometry, rotation } = visiblePage(page, i);
		if (watermark) {
			const diag = Math.hypot(width, height);
			let fontSize = Math.min(120, (diag * 0.7) / Math.max(1, text!.measure(watermark, 1, { bold: true })));
			fontSize = Math.max(14, fontSize);
			const textWidth = text!.measure(watermark, fontSize, { bold: true });
			const angle = (Math.atan2(height, width) * 180) / Math.PI;
			const rad = (angle * Math.PI) / 180;
			// Centre the rotated baseline on the page.
			const x = width / 2 - (Math.cos(rad) * textWidth) / 2 + (Math.sin(rad) * fontSize) / 3;
			const y = height / 2 - (Math.sin(rad) * textWidth) / 2 - (Math.cos(rad) * fontSize) / 3;
			text!.draw(page, watermark, { ...displayToPdf(geometry, x, height - y), size: fontSize, bold: true, color, opacity, rotate: rotation + angle });
		}
		const margin = Math.max(18, size * 2);
		const ink = rgb(0.2, 0.2, 0.22);
		const topNumber = position === 'top-right';
		for (const [index, line] of (lines[i] ?? []).entries()) {
			if (!line) continue;
			const top = index === 0;
			const inset = margin + (numbers && topNumber === top ? size * 1.6 : 0);
			if (font.measure(line, size) > width - 2 * margin || inset + size > height / 2)
				throw new ToolError(
					phrase('The header or footer does not fit on page {index}.', { index: i + 1 }),
					'Shorten the text or reduce Number size.'
				);
			font.draw(page, line, { ...displayToPdf(geometry, margin, top ? inset : height - inset + size / 2), size, color: ink, rotate: rotation });
		}
		if (numbers) {
			const n = start + i;
			const label = format === 'n' ? `${n}` : format === 'page-n' ? `Page ${n}` : `Page ${n} of ${start + total - 1}`;
			const w = font.measure(label, size);
			const x = position === 'bottom-center' ? (width - w) / 2 : width - margin - w;
			const y = topNumber ? margin : height - margin + size / 2;
			font.draw(page, label, { ...displayToPdf(geometry, x, y), size, color: ink, rotate: rotation });
		}
	});
	ctx.log(phrase('Stamped {total} page(s)', { total }));
	if (signed) ctx.log(SIGNED_COPY, true);
	const name = renameFile(f.name, { suffix: 'stamped' });
	return [fields ? await checkedPdf(doc, pages, name, ctx.signal) : makeFile(name, PDF_MIME, u8Part(await savePdf(doc)))];
};
