import { degrees, rgb, StandardFonts } from '@cantoo/pdf-lib';
import { renameFile, ToolError, type RunFn } from '@tiffin/core';
import { loadPdf, PDF_MIME, savePdf } from '../lib/pdf';
import { pdfTextFonts } from '../lib/pdf-text';
import { bool, bytesOf, makeFile, num, str, u8Part } from '../lib/util';

function hexToRgb(hex: string) {
	const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
	const n = m ? parseInt(m[1]!, 16) : 0xd4361f;
	return rgb(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255);
}

export const run: RunFn = async (files, params, ctx) => {
	const f = files[0]!;
	const doc = await loadPdf(await bytesOf(f), f.name);
	const font = await doc.embedFont(StandardFonts.Helvetica);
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
	if (!numbers && !watermark) throw new ToolError('Nothing to add.', 'Turn on page numbers or type watermark text.');
	// Latin watermarks use the built-in Helvetica Bold; other scripts are shaped and set in Tiffin's fonts.
	const text = watermark ? await pdfTextFonts(doc, ctx, [watermark], { bold: true }) : null;
	const missing = text?.unsupported([watermark], { bold: true }) ?? [];
	if (missing.length)
		throw new ToolError(`The watermark contains characters Tiffin’s fonts can’t draw: “${missing.slice(0, 8).join('')}”.`, 'Use letters in Latin or India’s scripts, numbers and common punctuation.');

	pages.forEach((page, i) => {
		const { width, height } = page.getSize();
		const rotation = page.getRotation().angle % 360;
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
			text!.draw(page, watermark, { x, y, size: fontSize, bold: true, color, opacity, rotate: angle });
		}
		if (numbers) {
			const n = start + i;
			const label = format === 'n' ? `${n}` : format === 'page-n' ? `Page ${n}` : `Page ${n} of ${start + total - 1}`;
			const w = font.widthOfTextAtSize(label, size);
			const margin = Math.max(18, size * 2);
			// Account for rotated pages so numbers appear upright where the reader expects them.
			const vw = rotation === 90 || rotation === 270 ? height : width;
			const vh = rotation === 90 || rotation === 270 ? width : height;
			const vx = position === 'bottom-center' ? (vw - w) / 2 : vw - margin - w;
			const vy = position === 'top-right' ? vh - margin : margin - size / 2;
			let x = vx;
			let y = vy;
			if (rotation === 90) {
				x = width - vy;
				y = vx;
			} else if (rotation === 180) {
				x = width - vx;
				y = height - vy;
			} else if (rotation === 270) {
				x = vy;
				y = height - vx;
			}
			// pdf-text: ascii-only — "Page n of m".
			page.drawText(label, { x, y, size, font, color: rgb(0.2, 0.2, 0.22), rotate: degrees(rotation) });
		}
	});
	ctx.log(`Stamped ${total} page(s)`);
	return [makeFile(renameFile(f.name, { suffix: 'stamped' }), PDF_MIME, u8Part(await savePdf(doc)))];
};
