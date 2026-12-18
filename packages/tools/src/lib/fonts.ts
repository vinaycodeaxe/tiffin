import { phrase, ToolError, type RunContext } from '@tiffin/core';

/**
 * Fonts that ship with Tiffin (same-origin, /vendor/fonts/, SIL Open Font License) for making PDFs:
 * - Noto Sans for the scripts of India — Devanagari (Hindi, Marathi, Nepali, Sanskrit), Bengali (Bengali,
 *   Assamese), Gurmukhi (Punjabi), Gujarati, Odia, Tamil, Telugu, Kannada and Malayalam — regular and bold;
 * - metric-compatible stand-ins for common Office fonts, so text keeps its width: Arimo (Arial, Helvetica),
 *   Tinos (Times New Roman), Cousine (Courier New), Carlito (Calibri) and Caladea (Cambria).
 *
 *   const scripts = scriptsIn(text);            // ['latin', 'devanagari']
 *   const fonts = await loadFonts(scripts, ctx); // bytes per script (for engines that install fonts)
 *
 * PDFs get their text through pdf-text.ts (pdfTextFonts, drawShapedText), which shapes every script with
 * HarfBuzz in these fonts: pdf-lib's own drawText doesn't shape.
 */

export type IndicScript =
	| 'devanagari'
	| 'bengali'
	| 'gurmukhi'
	| 'gujarati'
	| 'oriya'
	| 'tamil'
	| 'telugu'
	| 'kannada'
	| 'malayalam';
export type Script = 'latin' | IndicScript;
export type LatinFamily = 'sans' | 'serif' | 'mono' | 'calibri' | 'cambria';
export type FontStyle = 'regular' | 'bold' | 'italic' | 'bolditalic';

export const INDIC_SCRIPTS: IndicScript[] = ['devanagari', 'bengali', 'gurmukhi', 'gujarati', 'oriya', 'tamil', 'telugu', 'kannada', 'malayalam'];

/** Unicode blocks of each Indian script (with Devanagari's extended and Vedic blocks). */
const BLOCKS: [IndicScript, number, number][] = [
	['devanagari', 0x0900, 0x097f],
	['bengali', 0x0980, 0x09ff],
	['gurmukhi', 0x0a00, 0x0a7f],
	['gujarati', 0x0a80, 0x0aff],
	['oriya', 0x0b00, 0x0b7f],
	['tamil', 0x0b80, 0x0bff],
	['telugu', 0x0c00, 0x0c7f],
	['kannada', 0x0c80, 0x0cff],
	['malayalam', 0x0d00, 0x0d7f],
	['devanagari', 0x1cd0, 0x1cff],
	['devanagari', 0xa8e0, 0xa8ff]
];

const INDIC_NAMES: Record<IndicScript, string> = {
	devanagari: 'NotoSansDevanagari',
	bengali: 'NotoSansBengali',
	gurmukhi: 'NotoSansGurmukhi',
	gujarati: 'NotoSansGujarati',
	oriya: 'NotoSansOriya',
	tamil: 'NotoSansTamil',
	telugu: 'NotoSansTelugu',
	kannada: 'NotoSansKannada',
	malayalam: 'NotoSansMalayalam'
};

const LATIN_NAMES: Record<LatinFamily, string> = {
	sans: 'Arimo',
	serif: 'Tinos',
	mono: 'Cousine',
	calibri: 'Carlito',
	cambria: 'Caladea'
};

const STYLE_NAMES: Record<FontStyle, string> = { regular: 'Regular', bold: 'Bold', italic: 'Italic', bolditalic: 'BoldItalic' };

/** Script of one code point: an Indian script, 'latin' for letters of Latin, Greek and Cyrillic, else null. */
export function scriptOf(codePoint: number): Script | null {
	for (const [script, lo, hi] of BLOCKS) if (codePoint >= lo && codePoint <= hi) return script;
	if ((codePoint >= 0x41 && codePoint <= 0x5a) || (codePoint >= 0x61 && codePoint <= 0x7a)) return 'latin';
	if (codePoint >= 0xc0 && codePoint <= 0x52f && codePoint !== 0xd7 && codePoint !== 0xf7) return 'latin';
	return null;
}

/** The scripts that letters in this text belong to, in order of first appearance. */
export function scriptsIn(text: string): Script[] {
	const found: Script[] = [];
	for (const ch of text) {
		const s = scriptOf(ch.codePointAt(0)!);
		if (s && !found.includes(s)) found.push(s);
	}
	return found;
}

/**
 * Text split into runs that one font can draw: Indian-script runs, and everything else ('latin', which also
 * carries digits, spaces and punctuation). Marks and joiners stay with the run they belong to.
 */
export function splitByScript(text: string): { script: Script; text: string }[] {
	const runs: { script: Script; text: string }[] = [];
	for (const ch of text) {
		const own = scriptOf(ch.codePointAt(0)!);
		const cp = ch.codePointAt(0)!;
		const neutral = own === null || own === 'latin';
		// ZWJ/ZWNJ and the danda punctuation follow the surrounding Indian script.
		const joiner = cp === 0x200c || cp === 0x200d || cp === 0x0964 || cp === 0x0965;
		const last = runs[runs.length - 1];
		const script: Script = joiner && last ? last.script : neutral ? 'latin' : own;
		if (last && last.script === script) last.text += ch;
		else runs.push({ script, text: ch });
	}
	return runs;
}

/** Root-style path of a bundled font file. Indian scripts come in regular and bold only. */
export function fontPath(font: IndicScript | LatinFamily, style: FontStyle = 'regular'): string {
	if (font in INDIC_NAMES) {
		const weight = style === 'bold' || style === 'bolditalic' ? 'Bold' : 'Regular';
		return `/vendor/fonts/${INDIC_NAMES[font as IndicScript]}-${weight}.ttf`;
	}
	return `/vendor/fonts/${LATIN_NAMES[font as LatinFamily]}-${STYLE_NAMES[style]}.ttf`;
}

/** Every bundled font file (for engines that install fonts up front, and for offline downloads). */
export function allFontPaths(): string[] {
	const out: string[] = [];
	for (const s of INDIC_SCRIPTS) out.push(fontPath(s, 'regular'), fontPath(s, 'bold'));
	for (const f of Object.keys(LATIN_NAMES) as LatinFamily[])
		for (const st of Object.keys(STYLE_NAMES) as FontStyle[]) out.push(fontPath(f, st));
	return out;
}

/** The Latin stand-in for an Office font name ("Calibri Light" → calibri, "Times New Roman" → serif). */
export function latinFamilyFor(name: string | undefined): LatinFamily {
	const n = (name ?? '').toLowerCase();
	if (/calibri|aptos|segoe|verdana|tahoma|trebuchet/.test(n)) return 'calibri';
	if (/cambria|georgia|garamond|book antiqua|palatino/.test(n)) return 'cambria';
	if (/courier|consolas|mono|menlo|lucida console|code/.test(n)) return 'mono';
	if (/times|serif|roman|minion|baskerville|bookman|century/.test(n) && !/sans/.test(n)) return 'serif';
	return 'sans';
}

const loaded = new Map<string, Promise<Uint8Array>>();

/** Fetches one bundled font (the service worker serves it offline after the first time). */
export function loadFont(ctx: Pick<RunContext, 'assetUrl'>, path: string): Promise<Uint8Array> {
	const url = ctx.assetUrl(path);
	let p = loaded.get(url);
	if (!p) {
		p = fetch(url).then(async (res) => {
			if (!res.ok) throw new ToolError(
				phrase("Couldn't load the font {value} (HTTP {status}).", {
					value: path.split('/').pop(),
					status: res.status
				})
			);
			return new Uint8Array(await res.arrayBuffer());
		});
		loaded.set(url, p);
		p.catch(() => loaded.delete(url));
	}
	return p;
}

export interface LoadedFonts {
	/** Regular (and, when asked for, bold) font bytes for each requested script. */
	regular: Map<Script, Uint8Array>;
	bold: Map<Script, Uint8Array>;
}

/**
 * Loads the fonts for these scripts ('latin' uses `latin`, Arimo by default). Pass `bold: true` for bold
 * faces too. Fonts that can't be loaded are left out rather than failing the caller.
 */
export async function loadFonts(
	scripts: Iterable<Script>,
	ctx: Pick<RunContext, 'assetUrl'>,
	opts: { bold?: boolean; latin?: LatinFamily } = {}
): Promise<LoadedFonts> {
	const out: LoadedFonts = { regular: new Map(), bold: new Map() };
	const jobs: Promise<void>[] = [];
	for (const script of new Set(scripts)) {
		const family = script === 'latin' ? (opts.latin ?? 'sans') : script;
		const styles: FontStyle[] = opts.bold ? ['regular', 'bold'] : ['regular'];
		for (const style of styles)
			jobs.push(
				loadFont(ctx, fontPath(family, style)).then(
					(bytes) => void (style === 'bold' ? out.bold : out.regular).set(script, bytes),
					() => {}
				)
			);
	}
	await Promise.all(jobs);
	return out;
}
