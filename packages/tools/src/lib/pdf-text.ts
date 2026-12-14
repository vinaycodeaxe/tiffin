/**
 * Text for the PDFs Tiffin makes, in every script Tiffin ships fonts for (see fonts.ts).
 *
 *   const fonts = await pdfTextFonts(doc, ctx, [title, ...cells], { bold: true });
 *   drawShapedText(page, 'नमस्ते, ₹ 1,200', { fonts, size: 12, x: 40, y: 700, maxWidth: 300, align: 'right' });
 *   const width = fonts.measure('क्षत्रिय', 12, { bold: true });
 *
 * When the standard PDF fonts can write all of the text (Latin, WinAnsi), it's set in Helvetica & co, which
 * PDFs don't need to embed. Anything else is shaped by HarfBuzz (shaped-text.ts, loaded only then) and set in
 * an embedded subset of Tiffin's fonts — Noto for India's scripts, Arimo & co for Latin — so conjuncts,
 * vowel signs and marks come out as a browser draws them, and the text copies and searches as typed.
 */
import { degrees, StandardFonts, type Color, type PDFDocument, type PDFFont, type PDFPage, type PDFRef } from '@cantoo/pdf-lib';
import type { RunContext } from '@tiffin/core';
import type { LatinFamily } from './fonts';
import { winAnsi } from './winansi';

export interface TextStyle {
	bold?: boolean;
	italic?: boolean;
	/** Latin typeface (default: the family the fonts were made with). */
	family?: LatinFamily;
}

export interface DrawTextOptions extends TextStyle {
	/** Start of the first line's baseline (see `align`). */
	x: number;
	y: number;
	size: number;
	color?: Color;
	opacity?: number;
	/** Degrees, anticlockwise about (x, y). */
	rotate?: number;
	/** Wrap lines to this width; `align` then places each line inside it. */
	maxWidth?: number;
	/** Without maxWidth, x is where each line starts, centres or ends. */
	align?: 'left' | 'center' | 'right';
	/** Baseline to baseline (default 1.2 × size). */
	lineHeight?: number;
}

export interface DrawTextResult {
	/** Width of the widest line, in points. */
	width: number;
	/** Lines × line height. */
	height: number;
	lines: string[];
}

export interface PdfTextFonts {
	/** True when text is shaped and set in embedded fonts; false for the standard PDF fonts. */
	readonly shaped: boolean;
	measure(text: string, size: number, style?: TextStyle): number;
	/** Lines of `text` no wider than maxWidth: breaks at spaces, and inside a word only between letters. */
	wrap(text: string, size: number, maxWidth: number, style?: TextStyle): string[];
	draw(page: PDFPage, text: string, options: DrawTextOptions): DrawTextResult;
	/** Characters of these texts the fonts can't draw (they'd print as "?" or as an empty box). */
	unsupported(texts: Iterable<string>, style?: TextStyle): string[];
	/** Shaped fonts only: a form field appearance (form XObject) showing the text in a box this size. */
	appearance?(text: string, options: DrawTextOptions, box: { width: number; height: number }): PDFRef;
}

export type AssetContext = Pick<RunContext, 'assetUrl'>;

export interface TextFontsOptions {
	/** Latin typeface (default 'sans': Arimo, metric-compatible with Arial and Helvetica). */
	family?: LatinFamily;
	/** Bold text will be drawn too (loads the bold faces when the text is shaped). */
	bold?: boolean;
	/** 'auto' (default): the standard fonts when they can write every text, else shaped text. */
	mode?: 'auto' | 'standard' | 'shaped';
}

/**
 * Fonts for drawing these texts (everything that will be drawn, so the right fonts load up front).
 * Without an asset context (no way to load fonts) the standard fonts are used, with "₹" spelt "Rs." and
 * other characters they lack printed as "?".
 */
export async function pdfTextFonts(
	doc: PDFDocument,
	ctx: AssetContext | null | undefined,
	texts: Iterable<string>,
	opts: TextFontsOptions = {}
): Promise<PdfTextFonts> {
	const all = [...texts];
	const mode = opts.mode ?? 'auto';
	if (!ctx || mode === 'standard' || (mode === 'auto' && all.every(isWinAnsi))) return new StandardTextFonts(doc, opts.family);
	const { ShapedFonts } = await import('./shaped-text');
	return ShapedFonts.create(doc, ctx, all, opts);
}

/** Draws text with these fonts; the same as `fonts.draw(page, text, options)`. */
export function drawShapedText(page: PDFPage, text: string, options: DrawTextOptions & { fonts: PdfTextFonts }): DrawTextResult {
	const { fonts, ...rest } = options;
	return fonts.draw(page, text, rest);
}

const CP1252 = '€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ';
/** Code points the standard fonts can write (WinAnsi). */
export const WIN_ANSI: ReadonlySet<number> = new Set([
	...Array.from({ length: 0x7f - 0x20 }, (_, i) => 0x20 + i),
	...Array.from({ length: 0x100 - 0xa0 }, (_, i) => 0xa0 + i),
	...[...CP1252].map((c) => c.codePointAt(0)!)
]);

/** True when the standard PDF fonts can write all of `text` (line breaks and tabs aside). */
export function isWinAnsi(text: string): boolean {
	for (const ch of text) {
		const c = ch.codePointAt(0)!;
		if (c !== 10 && c !== 13 && c !== 9 && !WIN_ANSI.has(c)) return false;
	}
	return true;
}

const VIRAMAS = new Set([0x094d, 0x09cd, 0x0a4d, 0x0acd, 0x0b4d, 0x0bcd, 0x0c4d, 0x0ccd, 0x0d3b, 0x0d3c, 0x0d4d]);

/** Combining marks, joiners and variation selectors draw with the character before them. */
export function attaches(cp: number, ch: string): boolean {
	return cp === 0x200c || cp === 0x200d || (cp >= 0xfe00 && cp <= 0xfe0f) || (cp >= 0xe0100 && cp <= 0xe01ef) || /\p{M}/u.test(ch);
}

/**
 * Text split where a line may break inside a word: between letters, never between a letter and its marks
 * and never after a virama or a joiner (so conjuncts such as क्ष stay whole).
 */
export function graphemes(text: string): string[] {
	const out: string[] = [];
	let joins = false;
	for (const ch of text) {
		const cp = ch.codePointAt(0)!;
		if (out.length && (joins || attaches(cp, ch))) out[out.length - 1] += ch;
		else out.push(ch);
		joins = VIRAMAS.has(cp) || cp === 0x200d;
	}
	return out;
}

/** Greedy word wrap with a width function; a word wider than a line is split between graphemes. */
export function wrapText(text: string, maxWidth: number, width: (s: string) => number): string[] {
	const out: string[] = [];
	const space = width(' ');
	for (const para of text.replace(/\t/g, ' ').split(/\r\n|\r|\n/)) {
		let line = '';
		let used = 0;
		for (const word of para.split(/ +/)) {
			if (!word) continue;
			const w = width(word);
			if (line && used + space + w <= maxWidth) {
				line += ` ${word}`;
				used += space + w;
				continue;
			}
			if (line) out.push(line);
			line = word;
			used = w;
			if (w <= maxWidth) continue;
			const parts = graphemes(word);
			let i = 0;
			while (i < parts.length) {
				// The most graphemes that fit (at least one, so a single wide letter still makes progress).
				let lo = 1;
				let hi = parts.length - i;
				while (lo < hi) {
					const mid = (lo + hi + 1) >> 1;
					if (width(parts.slice(i, i + mid).join('')) <= maxWidth) lo = mid;
					else hi = mid - 1;
				}
				line = parts.slice(i, i + lo).join('');
				i += lo;
				if (i < parts.length) out.push(line);
			}
			used = width(line);
		}
		out.push(line);
	}
	return out;
}

/** Baseline origin of each line, from its width, the alignment and the rotation. */
export function placeLines(widths: number[], o: DrawTextOptions): { x: number; y: number }[] {
	const angle = ((o.rotate ?? 0) * Math.PI) / 180;
	const cos = Math.cos(angle);
	const sin = Math.sin(angle);
	const box = o.maxWidth ?? 0;
	const lead = o.lineHeight ?? o.size * 1.2;
	return widths.map((w, i) => {
		const dx = o.align === 'center' ? (box - w) / 2 : o.align === 'right' ? box - w : 0;
		const dy = -i * lead;
		return { x: o.x + dx * cos - dy * sin, y: o.y + dx * sin + dy * cos };
	});
}

const STANDARD: Record<'helvetica' | 'times' | 'courier', [StandardFonts, StandardFonts, StandardFonts, StandardFonts]> = {
	helvetica: [StandardFonts.Helvetica, StandardFonts.HelveticaBold, StandardFonts.HelveticaOblique, StandardFonts.HelveticaBoldOblique],
	times: [StandardFonts.TimesRoman, StandardFonts.TimesRomanBold, StandardFonts.TimesRomanItalic, StandardFonts.TimesRomanBoldItalic],
	courier: [StandardFonts.Courier, StandardFonts.CourierBold, StandardFonts.CourierOblique, StandardFonts.CourierBoldOblique]
};

/** The standard PDF fonts (not embedded): Latin only, so other characters are spelt out or printed as "?". */
export class StandardTextFonts implements PdfTextFonts {
	readonly shaped = false;
	private readonly fonts = new Map<StandardFonts, PDFFont>();

	constructor(
		private readonly doc: PDFDocument,
		private readonly family: LatinFamily = 'sans'
	) {}

	private font(style: TextStyle = {}): PDFFont {
		const family = style.family ?? this.family;
		const set = STANDARD[family === 'serif' || family === 'cambria' ? 'times' : family === 'mono' ? 'courier' : 'helvetica'];
		const name = set[(style.bold ? 1 : 0) + (style.italic ? 2 : 0)]!;
		let f = this.fonts.get(name);
		if (!f) {
			f = this.doc.embedStandardFont(name);
			this.fonts.set(name, f);
		}
		return f;
	}

	/** The text as the standard fonts can write it. */
	clean(text: string): string {
		return winAnsi(text.replace(/\t/g, ' '), WIN_ANSI as Set<number>).text;
	}

	measure(text: string, size: number, style?: TextStyle): number {
		const font = this.font(style);
		return Math.max(0, ...this.clean(text).split(/\r\n|\r|\n/).map((l) => font.widthOfTextAtSize(l, size)));
	}

	wrap(text: string, size: number, maxWidth: number, style?: TextStyle): string[] {
		const font = this.font(style);
		return wrapText(this.clean(text), maxWidth, (s) => font.widthOfTextAtSize(s, size));
	}

	draw(page: PDFPage, text: string, o: DrawTextOptions): DrawTextResult {
		const font = this.font(o);
		const lines = o.maxWidth !== undefined ? this.wrap(text, o.size, o.maxWidth, o) : this.clean(text).split(/\r\n|\r|\n/);
		const widths = lines.map((l) => font.widthOfTextAtSize(l, o.size));
		placeLines(widths, o).forEach((at, i) => {
			if (!lines[i]) return;
			page.drawText(lines[i]!, { x: at.x, y: at.y, size: o.size, font, color: o.color, opacity: o.opacity, rotate: degrees(o.rotate ?? 0) });
		});
		return { width: Math.max(0, ...widths), height: lines.length * (o.lineHeight ?? o.size * 1.2), lines };
	}

	unsupported(texts: Iterable<string>): string[] {
		const bad = new Set<string>();
		for (const t of texts) for (const ch of t) if (!'\n\r\t'.includes(ch) && !WIN_ANSI.has(ch.codePointAt(0)!)) bad.add(ch);
		return [...bad];
	}
}
