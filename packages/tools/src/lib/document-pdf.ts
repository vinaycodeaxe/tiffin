/** Fonts for the resume and biodata makers, and their PDF. */
import { PDFDocument } from '@cantoo/pdf-lib';
import { phrase, ToolError, type UiMessage } from '@tiffin/core';
import type { LatinFamily } from './fonts';
import { rightToLeft } from './page-art';
import { savePdf } from './pdf';
import { pdfTextFonts, type AssetContext, type PdfTextFonts, type TextFontsOptions, type TextStyle } from './pdf-text';
import { textsOf, type SetPage } from './typeset';
import { typesetPdf, type PdfDetails } from './typeset-pdf';
import { graphemes } from './wrap';

/** A typeface with the styles a design uses: regular and bold always, italic only in some. */
export interface Face {
	family: LatinFamily;
	italic?: boolean;
}

/** Texts in a style that they're printed in, or may be. */
export interface Use {
	style: TextStyle;
	texts: string[];
}

/** Missing letters come from a typeface of the same kind, and signs such as ₹ from the one that has most of them. */
const FONTS: TextFontsOptions = {
	mode: 'shaped',
	standIns: { calibri: { letters: ['sans'], signs: ['sans'] }, cambria: { letters: ['serif', 'calibri'], signs: ['calibri', 'serif'] } }
};
/** What the designs themselves add to the texts. */
const OWN = '•·|–/,: 0123456789';

/** Every style of a design's typefaces for texts that could be printed in any of them. */
export const everyUse = (texts: string[], faces: Face[]): Use[] =>
	faces
		.flatMap(({ family, italic }): TextStyle[] => [{ family }, { family, bold: true }, ...(italic ? [{ family, italic }] : [])])
		.map((style) => ({ style, texts: [...texts, OWN] }));

/** Loads the fonts for these texts. Fonts already there aren't loaded again. */
export async function loadDocumentFonts(fonts: PdfTextFonts, uses: Use[]): Promise<void> {
	await Promise.all(uses.map(({ style, texts }) => fonts.prepare!(texts, style)));
}

/** Fonts to lay documents out with. They belong to a PDF that's never saved. */
export const layoutFonts = async (assets: AssetContext): Promise<PdfTextFonts> => pdfTextFonts(await PDFDocument.create(), assets, [], { ...FONTS, family: 'calibri' });

export interface Unprintable {
	/** Everything to leave out, so that no empty boxes are printed. */
	lost: Set<string>;
	/** Letters that would be missed. The document can't be saved with these. */
	problem?: UiMessage;
	/** Symbols such as emoji, which are only left out. */
	symbols: string[];
}

/** Characters of these texts that the loaded fonts can't print, or not in the right order. */
export function unprintable(fonts: PdfTextFonts, uses: Use[]): Unprintable {
	const texts = [...new Set(uses.flatMap((use) => use.texts))];
	const lost = new Set([...texts.join('')].filter((ch) => rightToLeft.test(ch)));
	for (const { style, texts } of uses) for (const ch of fonts.unsupported(texts, style)) lost.add(ch);
	if (!lost.size) return { lost, symbols: [] };
	// An accent is named with its letter, and a keycap with its number.
	const named = (kind: RegExp) => [...new Set(texts.flatMap((text) => graphemes(text).filter((letter) => [...letter].some((ch) => lost.has(ch) && kind.test(ch)))))];
	const letters = named(/[\p{L}\p{N}\p{Mn}\p{Mc}]/u);
	const reversed = letters.some((letter) => rightToLeft.test(letter)) && texts.find((text) => rightToLeft.test(text));
	return {
		lost,
		symbols: letters.length ? [] : named(/[^\s\p{Cf}]/u),
		problem: reversed
			? phrase('“{text}” has letters written from right to left, which can’t be printed here yet. Write it in another script.', { text: reversed.trim().slice(0, 40) })
			: letters.length
				? phrase('The PDF fonts can’t print “{letters}”.', { letters: letters.slice(0, 6).join(' ') })
				: undefined
	};
}

/** What's on these pages, by style. */
function usesOn(pages: SetPage[]): Use[] {
	const uses = new Map<string, Use>();
	for (const { family, bold, italic, text } of textsOf(pages)) {
		const key = `${family} ${!!bold} ${!!italic}`;
		if (!uses.has(key)) uses.set(key, { style: { family, bold, italic }, texts: [] });
		uses.get(key)!.texts.push(text);
	}
	return [...uses.values()];
}

/** The fonts that these pages are printed in: the same as they were laid out with, and no others. */
export async function pageFonts(doc: PDFDocument, pages: SetPage[], assets: AssetContext): Promise<PdfTextFonts> {
	const uses = usesOn(pages);
	const fonts = await pdfTextFonts(doc, assets, [], { ...FONTS, family: uses[0]?.style.family });
	await loadDocumentFonts(fonts, uses);
	const { problem } = unprintable(fonts, uses);
	if (problem) throw new ToolError(problem, 'They cover Latin, Greek, Cyrillic and India’s main scripts. Change those letters and try again.');
	return fonts;
}

/** The same pages the preview shows, as a PDF. */
export async function documentPdf(pages: SetPage[], details: PdfDetails, assets: AssetContext): Promise<Uint8Array> {
	const doc = await PDFDocument.create();
	await typesetPdf(doc, pages, await pageFonts(doc, pages, assets), details);
	return savePdf(doc);
}
