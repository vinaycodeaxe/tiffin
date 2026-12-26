/** Fonts for the resume and biodata makers, and their PDF. */
import { PDFDocument } from '@cantoo/pdf-lib';
import { phrase, ToolError, type UiMessage } from '@tiffin/core';
import type { LatinFamily } from './fonts';
import { rightToLeft } from './page-art';
import { savePdf } from './pdf';
import { pdfTextFonts, type AssetContext, type PdfTextFonts, type TextStyle } from './pdf-text';
import { textsOf, type SetPage } from './typeset';
import { typesetPdf, type PdfDetails } from './typeset-pdf';

/** A typeface with the styles a design uses: regular and bold always, italic only in some. */
export interface Face {
	family: LatinFamily;
	italic?: boolean;
}

/**
 * Loads what these texts need in a design's typefaces. Fonts already there aren't loaded again. For letters that the
 * first typeface lacks, such as Greek in the look-alike of Cambria, one with more of them is loaded too.
 */
export async function loadDocumentFonts(fonts: PdfTextFonts, texts: string[], faces: Face[]): Promise<void> {
	const styles = faces.flatMap(({ family, italic }): TextStyle[] => [{ family }, { family, bold: true }, ...(italic ? [{ family, italic }] : [])]);
	await Promise.all(styles.map((style) => fonts.prepare!(texts, style)));
	await loadMissing(fonts, texts, styles);
}

async function loadMissing(fonts: PdfTextFonts, texts: string[], styles: TextStyle[]): Promise<void> {
	if (styles.some((style) => fonts.unsupported(texts, style).length))
		await Promise.all([{ family: 'sans' }, { family: 'sans', bold: true }].map((style) => fonts.prepare!([], style as TextStyle)));
}

/** Fonts to lay documents out with. They belong to a PDF that's never saved. */
export async function layoutFonts(assets: AssetContext): Promise<PdfTextFonts> {
	return pdfTextFonts(await PDFDocument.create(), assets, [], { mode: 'shaped', family: 'calibri' });
}

export interface Unprintable {
	/** Everything to leave out, so that no empty boxes are printed. */
	lost: Set<string>;
	/** Letters that would be missed. The document can't be saved with these. */
	problem?: UiMessage;
	/** Symbols such as emoji, which are only left out. */
	symbols: string[];
}

/** Characters of these texts that none of the loaded fonts can print, or not in the right order. */
export function unprintable(fonts: PdfTextFonts, texts: string[]): Unprintable {
	const all = new Set([...texts.join('')].filter((ch) => rightToLeft.test(ch)));
	for (const ch of fonts.unsupported(texts)) all.add(ch);
	const letters = [...all].filter((ch) => /[\p{L}\p{N}]/u.test(ch));
	const reversed = letters.some((ch) => rightToLeft.test(ch)) && texts.find((text) => rightToLeft.test(text));
	return {
		lost: all,
		symbols: letters.length ? [] : [...all].filter((ch) => /\S/u.test(ch) && !/\p{M}|\p{Cf}/u.test(ch)),
		problem: reversed
			? phrase('“{text}” has letters written from right to left, which can’t be printed here yet. Write it in another script.', { text: reversed.trim().slice(0, 40) })
			: letters.length
				? phrase('The PDF fonts can’t print “{letters}”.', { letters: letters.slice(0, 6).join(' ') })
				: undefined
	};
}

/** The same pages the preview shows, as a PDF. */
export async function documentPdf(pages: SetPage[], details: PdfDetails, assets: AssetContext): Promise<Uint8Array> {
	const doc = await PDFDocument.create();
	const marks = textsOf(pages);
	const fonts = await pdfTextFonts(doc, assets, [], { mode: 'shaped', family: marks[0]?.family });
	// Only the styles that are on the pages, each with its own text.
	const styles = new Map<string, { style: TextStyle; texts: string[] }>();
	for (const { family, bold, italic, text } of marks) {
		const key = `${family} ${!!bold} ${!!italic}`;
		if (!styles.has(key)) styles.set(key, { style: { family, bold, italic }, texts: [] });
		styles.get(key)!.texts.push(text);
	}
	const used = [...styles.values()];
	await Promise.all(used.map(({ style, texts }) => fonts.prepare!(texts, style)));
	const all = used.flatMap(({ texts }) => texts);
	await loadMissing(fonts, all, used.map(({ style }) => style));
	const { problem } = unprintable(fonts, all);
	if (problem) throw new ToolError(problem, 'They cover Latin, Greek, Cyrillic and India’s main scripts. Change those letters and try again.');
	await typesetPdf(doc, pages, fonts, details);
	return savePdf(doc);
}
