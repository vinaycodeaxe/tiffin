import { AlignmentType, Document, HeadingLevel, ImageRun, Packer, PageOrientation, Paragraph, TextRun } from 'docx';
import PptxGenJS from 'pptxgenjs';
import writeXlsxFile from 'write-excel-file/universal';

/** Small, well-formed Office documents made with independent libraries (not LibreOffice). */

/** `photo`: a JPEG below the text. */
export async function makeDocx(paragraphs: string[], opts: { landscape?: boolean; font?: string; photo?: Uint8Array } = {}): Promise<Uint8Array> {
	const doc = new Document({
		sections: [
			{
				properties: opts.landscape ? { page: { size: { orientation: PageOrientation.LANDSCAPE } } } : {},
				children: [
					new Paragraph({ text: paragraphs[0] ?? '', heading: HeadingLevel.HEADING_1 }),
					...paragraphs.slice(1).map(
						(text) =>
							new Paragraph({
								alignment: AlignmentType.LEFT,
								children: [new TextRun({ text, font: opts.font })]
							})
					),
					...(opts.photo ? [new Paragraph({ children: [new ImageRun({ type: 'jpg', data: opts.photo, transformation: { width: 240, height: 180 } })] })] : [])
				]
			}
		]
	});
	return new Uint8Array(await Packer.toArrayBuffer(doc));
}

/** A workbook with one sheet per entry; each sheet is rows of cells (strings or numbers). */
export async function makeXlsx(sheets: { name: string; rows: (string | number)[][] }[]): Promise<Uint8Array> {
	const buffer = await writeXlsxFile(
		sheets.map((s) => ({ sheet: s.name, data: s.rows.map((r) => r.map((value) => ({ value }))) }))
	).toArrayBuffer();
	return new Uint8Array(buffer);
}

export async function makePptx(slides: string[]): Promise<Uint8Array> {
	const pptx = new PptxGenJS();
	pptx.layout = 'LAYOUT_16x9';
	for (const text of slides) pptx.addSlide().addText(text, { x: 0.5, y: 1, w: 9, h: 1.5, fontSize: 32 });
	return new Uint8Array((await pptx.write({ outputType: 'arraybuffer' })) as ArrayBuffer);
}
