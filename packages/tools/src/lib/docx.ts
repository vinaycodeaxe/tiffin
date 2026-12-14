/** Write document blocks as a Word file with the `docx` library (MIT), loaded on demand. */
import type { Paragraph, Table } from 'docx';
import type { Block, Span } from './pdf-layout';

export const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

export interface DocxOptions {
	/** Page size in points (default A4). */
	pageWidth?: number;
	pageHeight?: number;
	/** Body text size in points. */
	bodySize?: number;
	title?: string;
}

export async function blocksToDocx(blocks: Block[], opts: DocxOptions = {}): Promise<Blob> {
	const d = await import('docx');
	const pageWidth = opts.pageWidth ?? 595.28;
	const pageHeight = opts.pageHeight ?? 841.89;
	const margin = Math.round(Math.min(72, pageWidth * 0.1));
	const maxImageWidth = ((pageWidth - margin * 2) * 96) / 72;
	const headings = [d.HeadingLevel.HEADING_1, d.HeadingLevel.HEADING_2, d.HeadingLevel.HEADING_3, d.HeadingLevel.HEADING_4, d.HeadingLevel.HEADING_5, d.HeadingLevel.HEADING_6];

	// A newline inside a span is a line break within the paragraph.
	const runs = (spans: Span[], bold = false) =>
		spans.flatMap((s) =>
			s.text.split('\n').map((text, i) => {
				const run = new d.TextRun({
					text,
					...(i ? { break: 1 } : {}),
					...(bold || s.bold ? { bold: true } : {}),
					...(s.italic ? { italics: true } : {}),
					...(s.code ? { font: 'Consolas' } : {}),
					...(s.link ? { style: 'Hyperlink' } : {})
				});
				return s.link && /^(https?:|mailto:)/i.test(s.link) ? new d.ExternalHyperlink({ link: s.link, children: [run] }) : run;
			})
		);

	const children: (Paragraph | Table)[] = [];
	let listInstance = 0;
	for (const b of blocks) {
		switch (b.kind) {
			case 'heading':
				children.push(new d.Paragraph({ heading: headings[b.level - 1], children: runs(b.spans.map((s) => ({ ...s, bold: false }))) }));
				break;
			case 'paragraph':
				children.push(new d.Paragraph({ children: runs(b.spans) }));
				break;
			case 'quote':
				children.push(
					new d.Paragraph({
						children: runs(b.spans),
						indent: { left: 720 },
						border: { left: { style: d.BorderStyle.SINGLE, size: 12, color: 'BBBBBB', space: 8 } }
					})
				);
				break;
			case 'code':
				for (const line of b.text.split('\n'))
					children.push(new d.Paragraph({ children: [new d.TextRun({ text: line, font: 'Consolas', size: 20 })], shading: { type: d.ShadingType.CLEAR, color: 'auto', fill: 'F2F2F2' } }));
				break;
			case 'list':
				listInstance++;
				for (const item of b.items) children.push(new d.Paragraph({ numbering: { reference: b.ordered ? 'tiffin-numbers' : 'tiffin-bullets', level: 0, instance: listInstance }, children: runs(item) }));
				break;
			case 'table': {
				const cols = Math.max(1, ...b.rows.map((r) => r.length));
				children.push(
					new d.Table({
						width: { size: 100, type: d.WidthType.PERCENTAGE },
						rows: b.rows.map(
							(row, i) =>
								new d.TableRow({
									tableHeader: i === 0,
									children: Array.from({ length: cols }, (_, c) => new d.TableCell({ children: [new d.Paragraph({ children: [new d.TextRun({ text: row[c] ?? '', ...(i === 0 ? { bold: true } : {}) })] })] }))
								})
						)
					}),
					new d.Paragraph({ children: [] })
				);
				break;
			}
			case 'image': {
				let w = (b.width * 96) / 72;
				let h = (b.height * 96) / 72;
				if (w > maxImageWidth) {
					h *= maxImageWidth / w;
					w = maxImageWidth;
				}
				const alt = b.alt ?? 'Picture from the original document';
				children.push(
					new d.Paragraph({
						children: [new d.ImageRun({ type: 'png', data: b.png, transformation: { width: Math.max(1, Math.round(w)), height: Math.max(1, Math.round(h)) }, altText: { name: alt, description: alt, title: alt } })]
					})
				);
				break;
			}
			case 'rule':
				children.push(new d.Paragraph({ children: [], border: { bottom: { style: d.BorderStyle.SINGLE, size: 6, color: 'BBBBBB', space: 1 } } }));
				break;
			case 'pagebreak':
				children.push(new d.Paragraph({ children: [new d.PageBreak()] }));
				break;
		}
	}
	if (!children.length) children.push(new d.Paragraph({ children: [] }));

	const indent = { paragraph: { indent: { left: 720, hanging: 360 } } };
	const doc = new d.Document({
		creator: 'Tiffin',
		title: opts.title ?? '',
		styles: { default: { document: { run: { font: 'Calibri', size: Math.round((opts.bodySize ?? 11) * 2) } } } },
		numbering: {
			config: [
				{ reference: 'tiffin-bullets', levels: [{ level: 0, format: d.LevelFormat.BULLET, text: '•', alignment: d.AlignmentType.LEFT, style: indent }] },
				{ reference: 'tiffin-numbers', levels: [{ level: 0, format: d.LevelFormat.DECIMAL, text: '%1.', alignment: d.AlignmentType.LEFT, style: indent }] }
			]
		},
		sections: [
			{
				properties: {
					page: {
						size: { width: Math.round(pageWidth * 20), height: Math.round(pageHeight * 20) },
						margin: { top: margin * 20, right: margin * 20, bottom: margin * 20, left: margin * 20 }
					}
				},
				children
			}
		]
	});
	return d.Packer.toBlob(doc);
}
