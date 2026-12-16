import { ToolError, type TFile } from '@tiffin/core';
import { canvasToBlob, type PDFDocumentProxy } from '@tiffin/tools/lib/pdfjs';
import { pageText } from '@tiffin/tools/pdf/to-text.run';
import { throwIfAborted, u8Part } from '@tiffin/tools/lib/util';

export async function readPages(
	doc: PDFDocumentProxy,
	signal: AbortSignal,
	progress: (n: number) => void
) {
	const pages = [];
	let total = 0;
	for (let n = 1; n <= doc.numPages; n++) {
		throwIfAborted(signal);
		progress(n);
		// Use the actual text layer, never the page separators added by the text export tool.
		const { lines } = await pageText(doc, n);
		const text = lines.join('\n').trim();
		total += text.length;
		if (total > 1_000_000)
			throw new ToolError('Too much text for a résumé preview.', 'Choose a shorter PDF.');
		const letters = text.replace(/[^\p{L}\p{N}]/gu, '').length;
		pages.push({ text, sparse: letters < 40 });
	}
	return pages;
}

/** Identical visible lines, once as PDF text and once as a picture of the page. */
export async function resumeExample(scan: boolean): Promise<TFile> {
	const { PDFDocument, StandardFonts, rgb } = await import('@cantoo/pdf-lib');
	const doc = await PDFDocument.create();
	const page = doc.addPage([420, 520]);
	const lines: [number, number, string][] = [
		[56, 24, 'Sample Applicant'],
		[80, 12, 'sample@example.invalid  /  Portfolio'],
		[132, 16, 'Education'],
		[156, 12, 'BSc in Design  /  Example College'],
		[207, 16, 'Experience'],
		[231, 12, 'Student volunteer  /  Campus library'],
		[252, 12, 'Designed a catalogue for 200 books.'],
		[304, 16, 'Projects'],
		[328, 12, 'Project Atlas: mapped accessible study spaces.'],
		[380, 16, 'Skills'],
		[404, 12, 'Illustration, spreadsheets, public speaking']
	];
	if (scan) {
		const canvas = document.createElement('canvas');
		canvas.width = 840;
		canvas.height = 1040;
		const g = canvas.getContext('2d');
		if (!g) throw new ToolError('Could not draw the sample scan.');
		g.scale(2, 2);
		g.fillStyle = 'white';
		g.fillRect(0, 0, 420, 520);
		for (const [y, size, text] of lines) {
			g.font = `${size > 12 ? 'bold' : 'normal'} ${size}px sans-serif`;
			g.fillStyle = size > 12 ? '#115866' : '#1b1e24';
			g.fillText(text, 36, y);
		}
		const png = await canvasToBlob(canvas, 'image/png');
		page.drawImage(await doc.embedPng(await png.arrayBuffer()), { width: 420, height: 520 });
	} else {
		const body = await doc.embedFont(StandardFonts.Helvetica);
		const bold = await doc.embedFont(StandardFonts.HelveticaBold);
		for (const [y, size, text] of lines) {
			// pdf-text: ascii-only — fixed example lines above, never text from the chosen file.
			page.drawText(text, {
				x: 36,
				y: 520 - y,
				size,
				font: size > 12 ? bold : body,
				color: size > 12 ? rgb(0.07, 0.35, 0.4) : rgb(0.1, 0.12, 0.14)
			});
		}
	}
	const type = 'application/pdf';
	return {
		name: scan ? 'example-scan.pdf' : 'example-text.pdf',
		type,
		blob: new Blob([u8Part(await doc.save())], { type })
	};
}
