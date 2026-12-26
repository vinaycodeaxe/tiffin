/**
 * HarfBuzz-shaped text in pdf-lib documents; callers use it through pdf-text.ts.
 *
 * HarfBuzz (harfbuzzjs: WebAssembly, MIT) shapes every run of text with the font that draws it, as browsers
 * do: conjuncts, reordered and split vowel signs, mark positioning, kerning and ligatures. The glyphs go into
 * the PDF through a subset of that font embedded as a CID font (Type 0, Identity-H, ToUnicode):
 * - each glyph gets a CID whose width is its shaped advance, with the neighbouring glyphs' mark offsets
 *   folded in, so a line is one string of glyphs (no position adjustments that readers mistake for spaces);
 * - each CID maps back to the characters its glyph stands for: a cluster's characters are shared out over
 *   its glyphs in order, so text extraction returns the text exactly as typed;
 * - a glyph left with no characters (the second half of a split vowel sign, e.g. Tamil கொ = ெ + க + ா)
 *   is drawn as an outline instead, since a reader can't map a glyph to nothing.
 * The subsets are written when the document is saved (pdf-lib flushes every font then).
 */
import fontkit from '@cantoo/fontkit';
import {
	appendBezierCurve,
	beginMarkedContent,
	beginText,
	closePath,
	concatTransformationMatrix,
	drawObject,
	endMarkedContent,
	endText,
	fill,
	lineTo,
	moveTo,
	PDFHexString,
	PDFName,
	PDFString,
	popGraphicsState,
	pushGraphicsState,
	rgb,
	setFillingColor,
	setFontAndSize,
	setGraphicsState,
	setTextMatrix,
	setTextRenderingMode,
	setTextRise,
	showText,
	TextRenderingMode,
	type PDFDocument,
	type PDFOperator,
	type PDFPage,
	type PDFRef
} from '@cantoo/pdf-lib';
import { messageDetail, phrase, ToolError } from '@tiffin/core';
import type * as HB from 'harfbuzzjs';
import { fontPath, loadFont, scriptOf, scriptsIn, type FontStyle, type IndicScript, type LatinFamily, type Script } from './fonts';
import {
	attaches,
	graphemes,
	placeLines,
	wrapText,
	type AssetContext,
	type DrawTextOptions,
	type DrawTextResult,
	type GlyphOutline,
	type PdfTextFonts,
	type TextFontsOptions,
	type TextStyle
} from './pdf-text';

type HarfBuzz = typeof HB;

let harfbuzz: Promise<HarfBuzz> | undefined;

/** HarfBuzz, loaded once from /vendor/harfbuzz/ (same-origin, kept for offline use like other engines). */
export function loadHarfBuzz(ctx: AssetContext): Promise<HarfBuzz> {
	if (!harfbuzz) {
		const p = import(/* @vite-ignore */ ctx.assetUrl('/vendor/harfbuzz/index.mjs')) as Promise<HarfBuzz>;
		harfbuzz = p;
		p.catch(() => {
			if (harfbuzz === p) harfbuzz = undefined;
		});
	}
	return harfbuzz;
}

/** What Tiffin uses of a fontkit font. */
interface FontProgram {
	unitsPerEm: number;
	ascent: number;
	descent: number;
	capHeight: number;
	italicAngle: number;
	bbox: { minX: number; minY: number; maxX: number; maxY: number };
	postscriptName: string | null;
	characterSet: number[];
	post?: { isFixedPitch?: number };
	createSubset(): { includeGlyph(glyph: number): number; encode(): Uint8Array };
}

/** A shaped run: glyph IDs, advances and offsets in font units, and the characters each glyph stands for. */
interface Shaped {
	gids: number[];
	advances: number[];
	dx: number[];
	dy: number[];
	texts: string[];
	width: number;
}

/**
 * The characters each glyph stands for. HarfBuzz numbers glyphs by cluster (the UTF-16 offset of the
 * cluster's first character); a cluster's characters go to its glyphs in order, the last glyph taking the
 * rest (a conjunct drawn as one glyph stands for all of its letters), and glyphs beyond the characters get ''.
 */
export function clusterTexts(text: string, clusters: number[]): string[] {
	const starts = [...new Set(clusters)].sort((a, b) => a - b);
	const end = new Map(starts.map((c, i) => [c, starts[i + 1] ?? text.length]));
	const out = new Array<string>(clusters.length).fill('');
	for (let i = 0; i < clusters.length; ) {
		let j = i;
		while (j < clusters.length && clusters[j] === clusters[i]) j++;
		const chars = [...text.slice(clusters[i], end.get(clusters[i]!))];
		const count = j - i;
		for (let k = 0; k < count; k++) out[i + k] = k < count - 1 ? (chars[k] ?? '') : chars.slice(k).join('');
		i = j;
	}
	return out;
}

let buffer: HB.Buffer | undefined;

/** A font file with its HarfBuzz face (shared by every document). */
class FontFile {
	readonly program: FontProgram;
	readonly upem: number;
	/** PostScript name, for the embedded font's name. */
	readonly name: string;
	private readonly chars: Set<number>;
	private readonly font: HB.Font;
	private readonly shapes = new Map<string, Shaped>();
	private readonly outlines = new Map<number, HB.SvgPathCommand[]>();
	private readonly svgs = new Map<number, string>();

	constructor(
		readonly path: string,
		bytes: Uint8Array,
		private readonly hb: HarfBuzz
	) {
		this.program = fontkit.create(bytes) as unknown as FontProgram;
		const face = new hb.Face(new hb.Blob(bytes), 0);
		this.font = new hb.Font(face);
		this.upem = face.upem;
		this.chars = new Set(this.program.characterSet);
		const fallback = path.split('/').pop()!.replace(/\.\w+$/, '');
		this.name = (this.program.postscriptName || fallback).replace(/[^A-Za-z0-9._-]/g, '') || 'Font';
	}

	has(cp: number): boolean {
		return this.chars.has(cp);
	}

	/** Whether it has a letter with all its marks, as they're typed or as one character, which HarfBuzz then takes. */
	covers(letter: string): boolean {
		const all = (text: string) => [...text].every((ch) => this.has(ch.codePointAt(0)!) || isUnseen(ch));
		return all(letter) || all(letter.normalize('NFC'));
	}

	shape(text: string): Shaped {
		let s = this.shapes.get(text);
		if (s) return s;
		// HarfBuzz frees its objects only when they're garbage-collected, so one buffer is reused.
		const buf = (buffer ??= new this.hb.Buffer());
		buf.reset();
		buf.addText(text);
		buf.guessSegmentProperties();
		this.hb.shape(this.font, buf);
		const infos = buf.getGlyphInfos();
		const pos = buf.getGlyphPositions();
		s = { gids: [], advances: [], dx: [], dy: [], texts: clusterTexts(text, infos.map((g) => g.cluster)), width: 0 };
		for (let i = 0; i < infos.length; i++) {
			s.gids.push(infos[i]!.codepoint);
			s.advances.push(pos[i]!.xAdvance);
			s.dx.push(pos[i]!.xOffset);
			s.dy.push(pos[i]!.yOffset);
			s.width += pos[i]!.xAdvance;
		}
		if (this.shapes.size >= 4000) this.shapes.clear();
		this.shapes.set(text, s);
		return s;
	}

	/** A glyph's outline in font units (y up). */
	outline(gid: number): HB.SvgPathCommand[] {
		let o = this.outlines.get(gid);
		if (!o) {
			o = this.font.glyphToJson(gid);
			this.outlines.set(gid, o);
		}
		return o;
	}

	/** The same outline as SVG path data. */
	svg(gid: number): string {
		let d = this.svgs.get(gid);
		if (d === undefined) this.svgs.set(gid, (d = this.font.glyphToPath(gid)));
		return d;
	}
}

const files = new Map<string, Promise<FontFile>>();

function fontFile(ctx: AssetContext, hb: HarfBuzz, path: string): Promise<FontFile> {
	const url = ctx.assetUrl(path);
	let p = files.get(url);
	if (!p) {
		p = loadFont(ctx, path).then((bytes) => new FontFile(path, bytes, hb));
		files.set(url, p);
		p.catch(() => files.delete(url));
	}
	return p;
}

const hex4 = (n: number) => n.toString(16).toUpperCase().padStart(4, '0');

function utf16Hex(text: string): string {
	let out = '';
	for (let i = 0; i < text.length; i++) out += hex4(text.charCodeAt(i));
	return out;
}

/** The ToUnicode CMap: every CID's characters (UTF-16BE). */
function toUnicodeCMap(texts: string[]): string {
	const lines = [
		'/CIDInit /ProcSet findresource begin',
		'12 dict begin',
		'begincmap',
		'/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def',
		'/CMapName /Adobe-Identity-UCS def',
		'/CMapType 2 def',
		'1 begincodespacerange',
		'<0000> <FFFF>',
		'endcodespacerange'
	];
	for (let first = 1; first < texts.length; first += 100) {
		const block = texts.slice(first, first + 100);
		lines.push(`${block.length} beginbfchar`);
		block.forEach((t, i) => lines.push(`<${hex4(first + i)}> <${utf16Hex(t)}>`));
		lines.push('endbfchar');
	}
	lines.push('endcmap', 'CMapName currentdict /CMap defineresource pop', 'end', 'end');
	return lines.join('\n');
}

/** Six capital letters naming a font subset, as the PDF format asks. */
function subsetTag(seed: string): string {
	let h = 2166136261;
	for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619) >>> 0;
	let tag = '';
	for (let i = 0; i < 6; i++, h = Math.floor(h / 26)) tag += String.fromCharCode(65 + (h % 26));
	return tag;
}

/** One font file in one document: the CIDs drawn so far, embedded as a subset when the document is saved. */
class CidFont {
	readonly ref: PDFRef;
	readonly tag: string;
	private readonly index = new Map<string, number>();
	/** By CID; CID 0 is .notdef. */
	private readonly glyphs: { gid: number; text: string; width: number }[] = [{ gid: 0, text: '', width: 0 }];
	private written = 1;
	private refs?: PDFRef[];

	constructor(
		private readonly doc: PDFDocument,
		readonly file: FontFile
	) {
		this.ref = doc.context.nextRef();
		this.tag = subsetTag(`${file.name}#${this.ref.objectNumber}`);
		// pdf-lib embeds every font in this list when the document is saved.
		(doc as unknown as { fonts: { embed(): void }[] }).fonts.push(this);
	}

	get full(): boolean {
		return this.glyphs.length > 0xfffe;
	}

	cid(gid: number, text: string, width: number): number {
		const key = `${gid} ${width} ${text}`;
		let cid = this.index.get(key);
		if (cid === undefined) {
			cid = this.glyphs.length;
			this.glyphs.push({ gid, text, width });
			this.index.set(key, cid);
		}
		return cid;
	}

	has(gid: number, text: string, width: number): boolean {
		return this.index.has(`${gid} ${width} ${text}`);
	}

	embed(): void {
		const count = this.glyphs.length;
		if (count === this.written) return;
		const { context } = this.doc;
		const program = this.file.program;
		const subset = program.createSubset();
		const gids = this.glyphs.map((g) => subset.includeGlyph(g.gid));
		const bytes = subset.encode();
		const map = new Uint8Array(count * 2);
		gids.forEach((g, cid) => {
			map[cid * 2] = g >> 8;
			map[cid * 2 + 1] = g & 0xff;
		});
		const k = 1000 / program.unitsPerEm;
		const name = `${this.tag}+${this.file.name}`;
		// The same objects are rewritten if the document is saved again after more text.
		const [cidFont, descriptor, fontFile, toUnicode, cidToGid] = (this.refs ??= Array.from({ length: 5 }, () => context.nextRef()));
		context.assign(fontFile!, context.flateStream(bytes, { Length1: bytes.length }));
		context.assign(cidToGid!, context.flateStream(map));
		context.assign(toUnicode!, context.flateStream(toUnicodeCMap(this.glyphs.map((g) => g.text))));
		const { minX, minY, maxX, maxY } = program.bbox;
		context.assign(
			descriptor!,
			context.obj({
				Type: 'FontDescriptor',
				FontName: name,
				Flags: 4 | (program.post?.isFixedPitch ? 1 : 0) | (program.italicAngle ? 64 : 0),
				FontBBox: [minX, minY, maxX, maxY].map((v) => Math.round(v * k)),
				ItalicAngle: program.italicAngle,
				Ascent: Math.round(program.ascent * k),
				Descent: Math.round(program.descent * k),
				CapHeight: Math.round((program.capHeight || program.ascent) * k),
				StemV: 80,
				FontFile2: fontFile
			})
		);
		context.assign(
			cidFont!,
			context.obj({
				Type: 'Font',
				Subtype: 'CIDFontType2',
				BaseFont: name,
				CIDSystemInfo: { Registry: PDFString.of('Adobe'), Ordering: PDFString.of('Identity'), Supplement: 0 },
				FontDescriptor: descriptor,
				DW: 0,
				W: [1, this.glyphs.slice(1).map((g) => g.width)],
				CIDToGIDMap: cidToGid
			})
		);
		context.assign(
			this.ref,
			context.obj({
				Type: 'Font',
				Subtype: 'Type0',
				BaseFont: name,
				Encoding: 'Identity-H',
				DescendantFonts: [cidFont],
				ToUnicode: toUnicode
			})
		);
		this.written = count;
	}
}

interface Glyph {
	file: FontFile;
	gid: number;
	/** Characters it stands for ('' = drawn as an outline). */
	text: string;
	advance: number;
	dx: number;
	dy: number;
}

/** Where drawing goes: a page, or a form field's appearance stream. */
interface Target {
	font(font: CidFont): PDFName;
	opacity(alpha: number): PDFName;
	push(ops: PDFOperator[]): void;
}

const styleOf = (s: TextStyle): FontStyle => (s.bold ? (s.italic ? 'bolditalic' : 'bold') : s.italic ? 'italic' : 'regular');
const round = (v: number, places: number) => Math.round(v * 10 ** places) / 10 ** places;

/** Unicode spaces: HarfBuzz draws them with the font's space when the font lacks them. */
const isSpace = (ch: string) => /\p{Zs}/u.test(ch);
/** The danda and double danda: in Devanagari's block, but every Indian script's full stop. */
const DANDAS = /[\u0964\u0965]/g;
const isDanda = (cp: number) => cp === 0x0964 || cp === 0x0965;
/** Whether this starts with anything but a letter or a mark. */
const isSign = (text: string) => !/^[\p{L}\p{M}]/u.test(text);
/** Joiners and variation selectors, which only change how others look. HarfBuzz draws nothing for them, but it does for Korean fillers. */
const isUnseen = (ch: string) => /(?![\u115f\u1160\u3164\uffa0])\p{Default_Ignorable_Code_Point}/u.test(ch);

/** HarfBuzz-shaped text in one document, in Tiffin's fonts (see pdf-text.ts for the interface). */
export class ShapedFonts implements PdfTextFonts {
	readonly shaped = true;
	private readonly loaded = new Map<string, FontFile>();
	private readonly cids = new Map<FontFile, CidFont>();
	private readonly keys = new WeakMap<object, Map<CidFont, PDFName>>();
	/** Translucent drawings already made (a watermark repeated on every page is stored once). */
	private readonly groups = new Map<string, PDFRef | null>();

	private constructor(
		private readonly doc: PDFDocument,
		private readonly ctx: AssetContext,
		private readonly hb: HarfBuzz,
		private readonly family: LatinFamily,
		private readonly standIns?: TextFontsOptions['standIns']
	) {}

	/** Loads HarfBuzz and the fonts these texts need (bold faces too with `bold`). */
	static async create(doc: PDFDocument, ctx: AssetContext, texts: Iterable<string>, opts: TextFontsOptions = {}): Promise<ShapedFonts> {
		let hb: HarfBuzz;
		try {
			hb = await loadHarfBuzz(ctx);
		} catch (e) {
			throw new ToolError(
				"Couldn't load the text shaper.",
				phrase('Check your connection and try again; it downloads once, then works offline. ({value})', {
					value: phrase(messageDetail(e))
				})
			);
		}
		const fonts = new ShapedFonts(doc, ctx, hb, opts.family ?? 'sans', opts.standIns);
		const all = [...texts];
		await fonts.prepare(all);
		if (opts.bold) await fonts.prepare(all, { bold: true });
		return fonts;
	}

	/** Loads the fonts these texts need in this style (call before drawing text not given to `create`). */
	async prepare(texts: Iterable<string>, style: TextStyle = {}): Promise<void> {
		const all = [...texts];
		const scripts = new Set<Script>(['latin']);
		for (const t of all) {
			const found = scriptsIn(t.replace(DANDAS, ''));
			for (const s of found) scripts.add(s);
			// A danda takes the font of the Indian script around it; with none around it, Devanagari's. It may be alone once
			// the text is in lines, so with stand-ins that font is always there.
			if (t.replace(DANDAS, '') !== t && (this.standIns || found.every((s) => s === 'latin'))) scripts.add('devanagari');
		}
		await this.load([...scripts].map((s) => (s === 'latin' ? fontPath(style.family ?? this.family, styleOf(style)) : fontPath(s, style.bold ? 'bold' : 'regular'))));
		if (!this.standIns) return;
		const own = this.latinFile(style)!;
		// All Latin fonts have what's in ASCII, and none has emoji.
		const letters = new Set(all.flatMap((t) => (/[^\t\r\n -~]/.test(t) ? graphemes(t.replace(/[\t\r\n]/g, ' ')) : [])));
		const lost = [...letters].filter((letter) => {
			const script = scriptOf(letter.codePointAt(0)!);
			return (!script || script === 'latin') && !own.covers(letter) && !/^\p{Emoji_Presentation}/u.test(letter);
		});
		for (const signs of [false, true]) {
			let rest = lost.filter((letter) => isSign(letter) === signs);
			// Each is loaded once those before it lack something, whatever else is there already.
			for (const path of this.standInsFor(style, signs)) {
				if (!rest.length) break;
				await this.load([path]);
				rest = rest.filter((letter) => !this.loaded.get(path)!.covers(letter));
			}
		}
	}

	private async load(paths: string[]): Promise<void> {
		await Promise.all(
			paths
				.filter((p) => !this.loaded.has(p))
				.map(async (p) => {
					try {
						this.loaded.set(p, await fontFile(this.ctx, this.hb, p));
					} catch {
						throw new ToolError(
							phrase("Couldn't load the font {value}.", { value: p.split('/').pop() }),
							'Check your connection and try again; fonts download once, then work offline.'
						);
					}
				})
		);
	}

	private latinFile(style: TextStyle): FontFile | undefined {
		const family = style.family ?? this.family;
		return (
			this.loaded.get(fontPath(family, styleOf(style))) ??
			this.loaded.get(fontPath(family, style.bold ? 'bold' : 'regular')) ??
			this.loaded.get(fontPath(family, 'regular')) ??
			this.loaded.get(fontPath('sans', styleOf(style))) ??
			this.loaded.get(fontPath('sans', 'regular')) ??
			this.loaded.values().next().value
		);
	}

	private indicFile(script: IndicScript, style: TextStyle): FontFile | undefined {
		return this.loaded.get(fontPath(script, style.bold ? 'bold' : 'regular')) ?? this.loaded.get(fontPath(script, style.bold ? 'regular' : 'bold'));
	}

	private standInsFor(style: TextStyle, signs: boolean): string[] {
		const families = this.standIns?.[style.family ?? this.family];
		// Signs needn't lean.
		const use = signs ? styleOf({ bold: style.bold }) : styleOf(style);
		return (families?.[signs ? 'signs' : 'letters'] ?? []).map((family) => fontPath(family, use));
	}

	/** Another font with a letter or sign and its marks, by its rank among the stand-ins where there are some. */
	private covering(letter: string, style: TextStyle): FontFile | undefined {
		const fonts = this.standIns ? this.standInsFor(style, isSign(letter)).flatMap((path) => this.loaded.get(path) ?? []) : this.loaded.values();
		for (const f of fonts) if (f.covers(letter)) return f;
		return undefined;
	}

	/**
	 * The text in runs of one font: each script in its own font; digits, spaces and punctuation in the
	 * font of the text around them when it has them; marks with their letter, in a font that has both. Characters
	 * no font has go to `lost` (they print as the font's empty box, still copying as themselves).
	 */
	private runs(text: string, style: TextStyle, lost?: Set<string>): { file: FontFile; text: string }[] {
		const latin = this.latinFile(style);
		if (!latin) return [];
		const chars = [...text];
		const n = chars.length;
		// A strong character's font, null for neutral characters (spaces, digits, punctuation, symbols).
		const strong: (FontFile | null)[] = new Array<FontFile | null>(n).fill(null);
		const attached: boolean[] = new Array<boolean>(n).fill(false);
		/** A character with the marks on it. */
		const letterAt = (i: number) => {
			let letter = chars[i]!;
			for (let k = i + 1; attached[k]; k++) letter += chars[k]!;
			return letter;
		};
		/** The first of these fonts, or else of the others, that has a letter with its marks. Without one, the marks count less. */
		const choose = (i: number, ...first: (FontFile | null | undefined)[]): FontFile | undefined => {
			if (attached[i + 1]) {
				const letter = letterAt(i);
				const found = first.find((f) => f?.covers(letter)) ?? this.covering(letter, style);
				if (found) return found;
			}
			const cp = chars[i]!.codePointAt(0)!;
			return first.find((f) => f?.has(cp)) ?? this.covering(chars[i]!, style);
		};
		for (let i = 1; i < n; i++) attached[i] = attaches(chars[i]!.codePointAt(0)!, chars[i]!);
		for (let i = 0; i < n; i++) {
			const cp = chars[i]!.codePointAt(0)!;
			const script = attached[i] || isDanda(cp) ? null : scriptOf(cp);
			if (script === 'latin') strong[i] = choose(i, latin) ?? latin;
			else if (script) strong[i] = this.indicFile(script, style) ?? this.covering(chars[i]!, style) ?? latin;
		}
		const next: (FontFile | null)[] = new Array<FontFile | null>(n).fill(null);
		for (let i = n - 2; i >= 0; i--) next[i] = strong[i + 1] ?? next[i + 1]!;
		const out: { file: FontFile; text: string }[] = [];
		let prev: FontFile | null = null;
		let current: FontFile | undefined;
		let start = 0;
		for (let i = 0; i < n; i++) {
			const ch = chars[i]!;
			const cp = ch.codePointAt(0)!;
			let file: FontFile;
			if (!attached[i]) start = i;
			if (attached[i]) file = current!;
			else if (strong[i]) prev = file = strong[i]!;
			else file = choose(i, prev, next[i], latin, this.standIns && isDanda(cp) ? this.indicFile('devanagari', style) : null) ?? prev ?? latin;
			if (lost && !file.has(cp) && !file.covers(letterAt(start)) && !isUnseen(ch)) lost.add(ch);
			const last = out[out.length - 1];
			if (last && last.file === file) last.text += ch;
			else out.push({ file, text: ch });
			current = file;
		}
		return out;
	}

	private glyphs(text: string, style: TextStyle): Glyph[] {
		const out: Glyph[] = [];
		for (const run of this.runs(text, style)) {
			const s = run.file.shape(run.text);
			for (let i = 0; i < s.gids.length; i++)
				out.push({ file: run.file, gid: s.gids[i]!, text: s.texts[i]!, advance: s.advances[i]!, dx: s.dx[i]!, dy: s.dy[i]! });
		}
		return out;
	}

	private lineWidth(text: string, size: number, style: TextStyle): number {
		let w = 0;
		for (const run of this.runs(text, style)) w += (run.file.shape(run.text).width * size) / run.file.upem;
		return w;
	}

	measure(text: string, size: number, style: TextStyle = {}): number {
		return Math.max(0, ...text.replace(/\t/g, ' ').split(/\r\n|\r|\n/).map((l) => this.lineWidth(l, size, style)));
	}

	wrap(text: string, size: number, maxWidth: number, style: TextStyle = {}): string[] {
		return wrapText(text, maxWidth, (s) => this.lineWidth(s, size, style));
	}

	unsupported(texts: Iterable<string>, style: TextStyle = {}): string[] {
		const lost = new Set<string>();
		for (const t of texts) if (/[^\t\r\n -~]/.test(t)) this.runs(t.replace(/[\t\r\n]/g, ' '), style, lost);
		return [...lost].filter((ch) => !isSpace(ch));
	}

	outlines(text: string, size: number, style: TextStyle = {}): GlyphOutline[] {
		const out: GlyphOutline[] = [];
		let pen = 0;
		for (const g of this.glyphs(text, style)) {
			const scale = size / g.file.upem;
			const path = g.file.svg(g.gid);
			if (path) out.push({ path, x: pen + g.dx * scale, y: g.dy * scale, scale });
			pen += g.advance * scale;
		}
		return out;
	}

	draw(page: PDFPage, text: string, o: DrawTextOptions): DrawTextResult {
		if (o.opacity === undefined || o.opacity >= 1) return this.render(this.pageTarget(page), text, o);
		// Translucent text: glyphs faded one by one show darker seams where they overlap (like the headline
		// joining Devanagari letters), so the glyphs are drawn as outlines in a transparency group that is
		// faded as a whole, over the same text set invisibly for copying and searching. (Text inside the
		// group would read as running on from whatever text precedes it.) Repeats reuse the group.
		const opaque = { ...o, opacity: undefined };
		const { context } = this.doc;
		const { x, y, width, height } = page.getMediaBox();
		const box = [x, y, x + width, y + height];
		const key = JSON.stringify([text, opaque, box]);
		let group = this.groups.get(key);
		if (!group) {
			const form = this.formTarget();
			this.render(form.target, text, opaque, 'outlines');
			group = form.ops.length
				? context.register(context.formXObject(form.ops, { BBox: box, Resources: form.resources() as never, Group: { Type: 'Group', S: 'Transparency' } }))
				: null;
			this.groups.set(key, group);
		}
		const result = this.render(this.pageTarget(page), text, opaque, 'invisible');
		if (group) {
			const alpha = page.node.newExtGState('GS', context.obj({ Type: 'ExtGState', ca: o.opacity, CA: o.opacity }));
			page.pushOperators(pushGraphicsState(), setGraphicsState(alpha), drawObject(page.node.newXObject('TG', group)), popGraphicsState());
		}
		return result;
	}

	/**
	 * A form XObject showing the text inside a box of this size (a form field's appearance), its operators
	 * wrapped in the /Tx marked content readers expect there.
	 */
	appearance(text: string, o: DrawTextOptions, box: { width: number; height: number }): PDFRef {
		const form = this.formTarget();
		this.render(form.target, text, o);
		const stream = this.doc.context.formXObject([beginMarkedContent('Tx'), ...form.ops, endMarkedContent()], {
			BBox: [0, 0, box.width, box.height],
			Resources: form.resources() as never
		});
		return this.doc.context.register(stream);
	}

	/** Drawing into a form XObject, with resources of its own. */
	private formTarget() {
		const fonts = new Map<CidFont, string>();
		const states: [string, number][] = [];
		const ops: PDFOperator[] = [];
		const target: Target = {
			font: (f) => {
				let key = fonts.get(f);
				if (!key) fonts.set(f, (key = `F${fonts.size + 1}`));
				return PDFName.of(key);
			},
			opacity: (alpha) => {
				states.push([`GS${states.length + 1}`, alpha]);
				return PDFName.of(states[states.length - 1]![0]);
			},
			push: (more) => ops.push(...more)
		};
		const resources = () => {
			const out: Record<string, unknown> = {};
			if (fonts.size) out.Font = Object.fromEntries([...fonts].map(([f, key]) => [key, f.ref]));
			if (states.length) out.ExtGState = Object.fromEntries(states.map(([key, a]) => [key, { Type: 'ExtGState', ca: a, CA: a }]));
			return out;
		};
		return { target, ops, resources };
	}

	private pageTarget(page: PDFPage): Target {
		const node = page.node;
		let keys = this.keys.get(node);
		if (!keys) this.keys.set(node, (keys = new Map()));
		return {
			font: (f) => {
				let key = keys.get(f);
				if (!key) keys.set(f, (key = node.newFontDictionary(f.tag, f.ref)));
				return key;
			},
			opacity: (alpha) => node.newExtGState('GS', page.doc.context.obj({ Type: 'ExtGState', ca: alpha, CA: alpha })),
			push: (ops) => page.pushOperators(...ops)
		};
	}

	private cidFont(g: Glyph, width: number): CidFont {
		let f = this.cids.get(g.file);
		// A font holds 65,535 CIDs; a document that needs more continues in another copy.
		if (!f || (f.full && !f.has(g.gid, g.text, width))) this.cids.set(g.file, (f = new CidFont(this.doc, g.file)));
		return f;
	}

	/**
	 * Draws text through a target: 'fill' as text (glyphs left without characters as outlines),
	 * 'invisible' as text only for copying and searching, 'outlines' as shapes only.
	 */
	private render(target: Target, text: string, o: DrawTextOptions, mode: 'fill' | 'invisible' | 'outlines' = 'fill'): DrawTextResult {
		const lines = o.maxWidth !== undefined ? this.wrap(text, o.size, o.maxWidth, o) : text.replace(/\t/g, ' ').split(/\r\n|\r|\n/);
		const laid = lines.map((l) => this.glyphs(l, o));
		const widths = laid.map((gs) => gs.reduce((w, g) => w + (g.advance * o.size) / g.file.upem, 0));
		const origins = placeLines(widths, o);
		const angle = ((o.rotate ?? 0) * Math.PI) / 180;
		const cos = round(Math.cos(angle), 6);
		const sin = round(Math.sin(angle), 6);
		const ops: PDFOperator[] = [pushGraphicsState()];
		if (o.opacity !== undefined && o.opacity < 1) ops.push(setGraphicsState(target.opacity(o.opacity)));
		if (mode !== 'invisible') ops.push(setFillingColor(o.color ?? rgb(0, 0, 0)));
		const outlines: PDFOperator[] = [];
		let inText = false;
		laid.forEach((glyphs, li) => {
			const { x, y } = origins[li]!;
			// Pen positions along the baseline, in points.
			const placed: { g: Glyph; at: number; rise: number; scale: number }[] = [];
			let pen = 0;
			for (const g of glyphs) {
				const scale = o.size / g.file.upem;
				placed.push({ g, at: pen + g.dx * scale, rise: g.dy * scale, scale });
				pen += g.advance * scale;
			}
			const shown = mode === 'outlines' ? [] : placed.filter((p) => p.g.text);
			if (shown.length) {
				if (!inText) ops.push(beginText(), ...(mode === 'invisible' ? [setTextRenderingMode(TextRenderingMode.Invisible)] : []));
				inText = true;
				const first = shown[0]!.at;
				ops.push(setTextMatrix(cos, sin, -sin, cos, round(x + cos * first, 3), round(y + sin * first, 3)));
				let font: CidFont | undefined;
				let rise = 0;
				let hex = '';
				const flush = () => {
					if (hex) ops.push(showText(PDFHexString.of(hex)));
					hex = '';
				};
				shown.forEach((p, k) => {
					// The width moves the pen to where the next glyph is drawn (offsets included).
					const to = k + 1 < shown.length ? shown[k + 1]!.at : pen;
					const width = round(((to - p.at) / o.size) * 1000, 2);
					const f = this.cidFont(p.g, width);
					const cid = f.cid(p.g.gid, p.g.text, width);
					if (f !== font) {
						flush();
						ops.push(setFontAndSize(target.font(f), o.size));
						font = f;
					}
					const r = round(p.rise, 3);
					if (r !== rise) {
						flush();
						ops.push(setTextRise(r));
						rise = r;
					}
					hex += hex4(cid);
				});
				flush();
				if (rise) ops.push(setTextRise(0));
			}
			if (mode === 'invisible') return;
			for (const p of placed) {
				if (p.g.text && mode === 'fill') continue;
				const ox = x + cos * p.at - sin * p.rise;
				const oy = y + sin * p.at + cos * p.rise;
				const path = outlineOps(p.g.file.outline(p.g.gid));
				if (!path.length) continue;
				outlines.push(
					pushGraphicsState(),
					concatTransformationMatrix(round(p.scale * cos, 6), round(p.scale * sin, 6), round(-p.scale * sin, 6), round(p.scale * cos, 6), round(ox, 3), round(oy, 3)),
					...path,
					fill(),
					popGraphicsState()
				);
			}
		});
		if (inText) ops.push(endText());
		ops.push(...outlines, popGraphicsState());
		if (inText || outlines.length) target.push(ops);
		return { width: Math.max(0, ...widths), height: lines.length * (o.lineHeight ?? o.size * 1.2), lines };
	}
}

/** A glyph outline as path operators (quadratic curves become cubic ones). */
function outlineOps(commands: HB.SvgPathCommand[]): PDFOperator[] {
	const ops: PDFOperator[] = [];
	let cx = 0;
	let cy = 0;
	let sx = 0;
	let sy = 0;
	for (const { type, values: v } of commands) {
		if (type === 'M') {
			ops.push(moveTo(v[0]!, v[1]!));
			cx = sx = v[0]!;
			cy = sy = v[1]!;
		} else if (type === 'L') {
			ops.push(lineTo(v[0]!, v[1]!));
			cx = v[0]!;
			cy = v[1]!;
		} else if (type === 'Q') {
			const [qx, qy, x, y] = v as [number, number, number, number];
			ops.push(appendBezierCurve(cx + (2 / 3) * (qx - cx), cy + (2 / 3) * (qy - cy), x + (2 / 3) * (qx - x), y + (2 / 3) * (qy - y), x, y));
			cx = x;
			cy = y;
		} else if (type === 'C') {
			ops.push(appendBezierCurve(v[0]!, v[1]!, v[2]!, v[3]!, v[4]!, v[5]!));
			cx = v[4]!;
			cy = v[5]!;
		} else if (type === 'Z') {
			ops.push(closePath());
			cx = sx;
			cy = sy;
		}
	}
	return ops;
}
