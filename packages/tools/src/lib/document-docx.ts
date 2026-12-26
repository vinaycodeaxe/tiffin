/** Word files of the resume and biodata makers, with the `docx` library (MIT), loaded on demand. */
import type { Footer, IParagraphOptions, IRunOptions, ISectionOptions, Paragraph, ParagraphChild, Table } from 'docx';
import { DOCX_MIME } from './docx';
import { INK } from './document-text';
import { scriptsIn, type LatinFamily } from './fonts';
import { svgPath } from './page-art';
import { rowLines, type Measure, type PathMark, type SetPage, type Span, type Type } from './typeset';

export type Docx = typeof import('docx');
/** The library itself, also to have it before going offline. */
export const loadDocx = (): Promise<Docx> => import('docx');

/** Word measures in twentieths of a point, and text in half points. */
export const twips = (points: number) => Math.round(points * 20);
export const halves = (points: number) => Math.round(points * 2);
const EMU = 12_700;

/** The fonts Tiffin's own have the widths of, so lines break in the same places. */
const WORD_FONTS: Partial<Record<LatinFamily, string>> = { calibri: 'Calibri', cambria: 'Cambria' };
/** Has all of India's main scripts. Without it, Word takes the device's own font for each. */
const INDIC_FONT = 'Nirmala UI';
/** Baseline to baseline as Word sets these fonts, as a multiple of the size. */
const NATURAL: Partial<Record<LatinFamily, number>> = { calibri: 1.22, cambria: 1.17 };

export const wordFont = (family: LatinFamily) => ({ ascii: WORD_FONTS[family]!, hAnsi: WORD_FONTS[family]!, cs: INDIC_FONT });
/** Line spacing, `lead` being a multiple of the text's size. The rule is stated because LibreOffice takes an unstated one for a fixed height. */
export const wordLead = (d: Docx, family: LatinFamily, lead: number) => ({ line: Math.round((lead / NATURAL[family]!) * 240), lineRule: d.LineRuleType.AUTO });
export const singleLines = (d: Docx) => ({ line: 240, lineRule: d.LineRuleType.AUTO });
export const wordTab = (d: Docx) => new d.TextRun({ children: [new d.Tab()] });

const colour = (hex: string) => hex.slice(1).toUpperCase();
export { colour as wordColour };

/** Text with its links, as Word runs. A line break stays inside the paragraph. */
export function wordRuns(d: Docx, spans: Span[], base: IRunOptions = {}): ParagraphChild[] {
	return spans.flatMap((s): ParagraphChild[] => {
		if (!s.text) return [];
		const options: IRunOptions = {
			...base, text: s.text,
			...(s.bold === undefined ? {} : { bold: s.bold }),
			...(s.italic === undefined ? {} : { italics: s.italic }),
			...(s.size === undefined ? {} : { size: halves(s.size) }),
			...(s.colour === undefined ? {} : { color: colour(s.colour) })
		};
		const run = new d.TextRun(options);
		return s.href ? [new d.ExternalHyperlink({ link: s.href, children: [run] })] : [run];
	});
}

/** Short texts with a mark between them, in the lines they take on the page. */
export function wordRow(d: Docx, fonts: Measure, items: Span[], type: Type, mark: string, width: number, base?: IRunOptions): ParagraphChild[] {
	return rowLines(fonts, items, type, { text: mark }, width).lines.flatMap((line, i) => [
		...(i ? [new d.TextRun({ text: '', break: 1 })] : []),
		...wordRuns(d, line.flatMap(({ span, parts }, k): Span[] => [...(k ? [{ text: `  ${mark}  ` }] : []), { ...span, text: parts.map((part) => part.text).join('') }]), base)
	]);
}

/** Draws page art on a canvas and returns it as a PNG. */
export type PaintPng = (page: SetPage) => Promise<Uint8Array>;

/** Art behind the text, over the whole page. It's in the header, so it's on every page and out of the way of typing. */
export async function pageArt(d: Docx, marks: PathMark[], width: number, height: number, paint: PaintPng): Promise<Paragraph> {
	const shapes = marks.map(({ path, fill, stroke, width: pen, dash, round }) =>
		`<path d="${svgPath(path)}" fill="${fill ?? 'none'}"${stroke ? ` stroke="${stroke}" stroke-width="${pen ?? 1}"${round ? ' stroke-linecap="round"' : ''}${dash ? ` stroke-dasharray="${dash.join(' ')}"` : ''}` : ''}/>`
	).join('');
	const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${shapes}</svg>`;
	const png = await paint({ width, height, groups: [{ role: 'Artifact', id: 0, marks }] });
	const px = (points: number) => Math.round((points * 96) / 72);
	return new d.Paragraph({
		spacing: { before: 0, after: 0, line: 20, lineRule: d.LineRuleType.EXACT },
		children: [new d.ImageRun({
			type: 'svg', data: new TextEncoder().encode(svg), fallback: { type: 'png', data: png },
			transformation: { width: px(width), height: px(height) },
			altText: { name: 'Border', description: '' },
			floating: {
				horizontalPosition: { relative: d.HorizontalPositionRelativeFrom.PAGE, offset: 0 },
				verticalPosition: { relative: d.VerticalPositionRelativeFrom.PAGE, offset: 0 },
				behindDocument: true, allowOverlap: true, lockAnchor: true, wrap: { type: d.TextWrappingType.NONE }
			}
		})]
	});
}

/** A photo in the text or, with `floating`, beside it. Its place is a distance, as some previews know no “align right”. */
export function photoRun(d: Docx, jpeg: Uint8Array, width: number, height: number, alt: string, floating?: { left: number; top: number; gap: number }) {
	const px = (points: number) => Math.round((points * 96) / 72);
	return new d.ImageRun({
		type: 'jpg', data: jpeg, transformation: { width: px(width), height: px(height) }, altText: { name: alt, description: alt },
		...(floating ? {
			floating: {
				horizontalPosition: { relative: d.HorizontalPositionRelativeFrom.COLUMN, offset: Math.round(floating.left * EMU) },
				verticalPosition: { relative: d.VerticalPositionRelativeFrom.PARAGRAPH, offset: Math.round(floating.top * EMU) },
				wrap: { type: d.TextWrappingType.SQUARE, side: d.TextWrappingSide.LEFT },
				margins: { left: Math.round(floating.gap * EMU), right: 0, top: 0, bottom: Math.round(4 * EMU) }
			}
		} : {})
	});
}

/** Two columns in a table without lines. Word needs a paragraph in every cell. */
export function sideBySide(d: Docx, left: Paragraph[], right: Paragraph[], widths: [number, number], gap: number, vertical?: 'center'): Table {
	const none = { style: d.BorderStyle.NONE, size: 0, color: 'auto' };
	const flush = { left: 0, right: 0, top: 0, bottom: 0 };
	return new d.Table({
		width: { size: twips(widths[0]) + twips(widths[1]), type: d.WidthType.DXA }, columnWidths: widths.map(twips), layout: d.TableLayoutType.FIXED,
		borders: { top: none, bottom: none, left: none, right: none, insideHorizontal: none, insideVertical: none }, margins: flush,
		rows: [new d.TableRow({
			children: [left, right].map((children, i) => new d.TableCell({
				width: { size: twips(widths[i]!), type: d.WidthType.DXA }, verticalAlign: vertical,
				margins: { ...flush, right: i ? 0 : twips(gap) }, children: children.length ? children : [new d.Paragraph({ children: [] })]
			}))
		})]
	});
}

export interface WordPhoto {
	jpeg: Uint8Array;
	alt: string;
}

export interface WordDocument {
	title: string;
	/** Who it's by, as Word shows it. */
	author: string;
	/** A language tag with its region, such as hi-IN. */
	language: string;
	width: number;
	height: number;
	margins: { left: number; right: number; top: number; bottom: number };
	/** How far the page number is under the text. */
	number: number;
	family: LatinFamily;
	body: number;
	lead: number;
	/** Styles for the name and the headings, which Word lists for changing them all at once. */
	styles: { title: WordStyle; heading1: WordStyle; heading2: WordStyle };
	/** How far points are from the left. */
	indent: number;
	section: Pick<ISectionOptions, 'headers' | 'footers' | 'children'>;
	/** The first page has a border of its own. */
	firstDiffers?: boolean;
	texts: string[];
}

interface WordStyle {
	run: IRunOptions;
	paragraph: Pick<IParagraphOptions, 'spacing' | 'alignment' | 'border' | 'shading' | 'indent'>;
}

/** The region that spelling checks need, for languages used in India. */
const INDIC_LANGUAGE = { devanagari: 'hi-IN', bengali: 'bn-IN', gurmukhi: 'pa-IN', gujarati: 'gu-IN', oriya: 'or-IN', tamil: 'ta-IN', telugu: 'te-IN', kannada: 'kn-IN', malayalam: 'ml-IN' };

export async function wordFile(d: Docx, o: WordDocument): Promise<Blob> {
	const font = wordFont(o.family);
	// Word keeps the language of Latin text and of India's scripts apart.
	const indic = scriptsIn(o.texts.join(' ')).find((script) => script !== 'latin');
	const own = Object.values(INDIC_LANGUAGE).includes(o.language) || /^mr\b/.test(o.language);
	const language = { value: own ? 'en-IN' : o.language, bidirectional: own ? o.language : indic ? INDIC_LANGUAGE[indic as keyof typeof INDIC_LANGUAGE] : 'hi-IN' };
	const doc = new d.Document({
		title: o.title,
		creator: o.author,
		lastModifiedBy: o.author,
		description: '',
		styles: {
			default: {
				document: {
					run: { font, size: halves(o.body), color: colour(INK), language },
					paragraph: { spacing: { before: 0, after: 0, ...wordLead(d, o.family, o.lead) } }
				},
				title: o.styles.title,
				// A heading is never alone at the bottom of a page.
				heading1: { ...o.styles.heading1, paragraph: { ...o.styles.heading1.paragraph, keepNext: true } },
				heading2: o.styles.heading2,
				// Links look like the text around them, as in the PDF.
				hyperlink: { run: { color: colour(INK), underline: { type: d.UnderlineType.NONE } } }
			}
		},
		numbering: {
			config: [{
				reference: 'points',
				levels: [{ level: 0, format: d.LevelFormat.BULLET, text: '•', alignment: d.AlignmentType.LEFT, style: { paragraph: { indent: { left: twips(o.indent), hanging: twips(o.indent) } } } }]
			}]
		},
		sections: [{
			...o.section,
			properties: {
				titlePage: o.firstDiffers,
				page: {
					size: { width: twips(o.width), height: twips(o.height) },
					margin: { left: twips(o.margins.left), right: twips(o.margins.right), top: twips(o.margins.top), bottom: twips(o.margins.bottom), header: 0, footer: twips(Math.max(8, o.margins.bottom - o.number - 2.5)) }
				}
			}
		}]
	});
	const blob = await d.Packer.toBlob(doc);
	return blob.type === DOCX_MIME ? blob : new Blob([blob], { type: DOCX_MIME });
}

/** “2 / 3” at the bottom, for a document of more than one page. Word counts them itself. A `name` goes at the other end of the line. */
export function pageNumbers(d: Docx, size: number, tint: string, alignment: IParagraphOptions['alignment'], beside?: { name: string; left: number; right: number }): Footer {
	const run = { size: halves(size), color: colour(tint) };
	return new d.Footer({
		children: [new d.Paragraph({
			alignment: beside ? undefined : alignment, spacing: singleLines(d),
			...(beside ? { indent: { left: twips(beside.left) }, tabStops: [{ type: d.TabStopType.RIGHT, position: twips(beside.right) }] } : {}),
			children: [
				...(beside ? [...wordRuns(d, [{ text: beside.name }], run), wordTab(d)] : []),
				new d.TextRun({ ...run, children: [d.PageNumber.CURRENT, ' / ', d.PageNumber.TOTAL_PAGES] })
			]
		})]
	});
}
