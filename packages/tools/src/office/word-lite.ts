import fontkit from '@cantoo/fontkit';
import { PDFDocument, rgb, type PDFPage } from '@cantoo/pdf-lib';
import { phrase, renameFile, ToolError, type RunContext, type TFile } from '@tiffin/core';
import {
	fontPath,
	latinFamilyFor,
	loadFont,
	scriptsIn,
	splitByScript,
	type FontStyle,
	type IndicScript,
	type LatinFamily
} from '../lib/fonts';
import { paperForLocale } from '../lib/office-layout';
import type { TextStyle } from '../lib/pdf-text';
import { ShapedFonts } from '../lib/shaped-text';
import { withXmlParsing } from '../lib/trusted-xml';
import { makeFile, str, throwIfAborted, u8Part } from '../lib/util';
import { extensionOf } from './lok';

/**
 * Word → PDF without the Office engine (no download; phones too). docx-preview (Apache-2.0) turns the DOCX
 * into HTML, the browser lays it out with Tiffin's metric-compatible fonts (Carlito for Calibri, Arimo for
 * Arial, Noto for Indian scripts…), and every word is drawn at its measured position with the same fonts,
 * shaped by HarfBuzz as the browser shapes it, and embedded — so the PDF keeps real, selectable and
 * searchable text in every script. Page size comes from the document's
 * sections; long sections are split into pages between lines; headers and footers repeat on each page.
 * Approximate by design: Word's own line breaking, shapes, charts and text boxes aren't reproduced.
 */

const PT_PER_PX = 0.75;
const LITE_EXTENSIONS = new Set(['docx', 'docm', 'dotx', 'dotm', 'txt']);

/** Unicode ranges of the scripts, for FontFace unicode-range descriptors. */
const RANGES: Record<IndicScript, string> = {
	devanagari: 'U+0900-097F, U+1CD0-1CFF, U+A8E0-A8FF',
	bengali: 'U+0980-09FF',
	gurmukhi: 'U+0A00-0A7F',
	gujarati: 'U+0A80-0AFF',
	oriya: 'U+0B00-0B7F',
	tamil: 'U+0B80-0BFF',
	telugu: 'U+0C00-0C7F',
	kannada: 'U+0C80-0CFF',
	malayalam: 'U+0D00-0D7F'
};

type Rgb = [number, number, number];
type Region = 'header' | 'body' | 'footer';

interface TextItem {
	text: string;
	/** px, relative to the section's top-left. */
	x: number;
	top: number;
	bottom: number;
	sizePx: number;
	/**
	 * The element's primary (Latin) font: browsers size every inline box by it, so the baseline is its
	 * ascent below the box top, whichever font draws the glyphs. Its family and style draw the text too
	 * (with Noto for Indian scripts).
	 */
	lineKey: string;
	color: Rgb;
	underline: boolean;
	strike: boolean;
	region: Region;
}

interface ImageItem {
	x: number;
	top: number;
	width: number;
	height: number;
	src: string;
	region: Region;
}

interface BoxItem {
	x: number;
	top: number;
	width: number;
	height: number;
	fill?: Rgb;
	/** Top, right, bottom and left borders: [width in px, colour], or null. */
	borders: ([number, Rgb] | null)[];
	region: Region;
}

interface Section {
	widthPt: number;
	heightPt: number;
	/** Page height, px. */
	height: number;
	contentTop: number;
	contentBottomMargin: number;
	/** Height of the laid-out section (more than a page when it overflows), px. */
	rendered: number;
	texts: TextItem[];
	images: ImageItem[];
	boxes: BoxItem[];
}

/** Fonts for this document: the Latin stand-in for each family, and the bytes of every face used. */
interface FontBook {
	latin: Map<string, LatinFamily>;
	bytes: Map<string, Uint8Array>;
}

const latinKey = (family: LatinFamily, style: FontStyle) => `${family}:${style}`;
const indicKey = (script: IndicScript, bold: boolean) => `${script}:${bold ? 'bold' : 'regular'}`;
const styleOf = (bold: boolean, italic: boolean): FontStyle =>
	bold && italic ? 'bolditalic' : bold ? 'bold' : italic ? 'italic' : 'regular';

function parseColor(css: string): Rgb | null {
	const m = /rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:[,\s/]+([\d.]+%?))?\s*\)/.exec(css);
	if (!m) return null;
	const alpha = m[4] === undefined ? 1 : m[4].endsWith('%') ? Number(m[4].slice(0, -1)) / 100 : Number(m[4]);
	if (alpha < 0.05) return null;
	return [Number(m[1]) / 255, Number(m[2]) / 255, Number(m[3]) / 255];
}

const firstFamily = (css: string) => (css.split(',')[0] ?? '').trim().replace(/^["']|["']$/g, '') || 'Times New Roman';
const isBold = (weight: string) => (Number(weight) || (weight === 'bold' ? 700 : 400)) >= 600;

/** Decimal, letters and Roman numerals, as Word numbers list items. */
export function formatListNumber(n: number, format: string | undefined): string {
	const roman = (v: number) => {
		const table: [number, string][] = [
			[1000, 'm'], [900, 'cm'], [500, 'd'], [400, 'cd'], [100, 'c'], [90, 'xc'],
			[50, 'l'], [40, 'xl'], [10, 'x'], [9, 'ix'], [5, 'v'], [4, 'iv'], [1, 'i']
		];
		let out = '';
		for (const [k, s] of table)
			while (v >= k) {
				out += s;
				v -= k;
			}
		return out;
	};
	const letters = (v: number) => {
		let out = '';
		for (let x = v; x > 0; x = Math.floor((x - 1) / 26)) out = String.fromCharCode(97 + ((x - 1) % 26)) + out;
		return out;
	};
	switch (format) {
		case 'lowerLetter':
			return letters(n);
		case 'upperLetter':
			return letters(n).toUpperCase();
		case 'lowerRoman':
			return roman(n);
		case 'upperRoman':
			return roman(n).toUpperCase();
		case 'decimalZero':
			return String(n).padStart(2, '0');
		default:
			return String(n);
	}
}

/** Bullets from Word's symbol fonts (private-use code points) as ordinary characters. */
export function bulletText(levelText: string | undefined): string {
	const map: Record<string, string> = { '\uf0b7': '•', '\uf0a7': '▪', '\uf076': '•', '\uf0d8': '•', '\uf0fc': '✓', '\uf06e': '▪', '\uf0a8': '◦', o: '◦', '§': '▪' };
	const t = levelText ?? '•';
	return map[t] ?? (/^[\uf000-\uf0ff]$/.test(t) ? '•' : t);
}

interface Numbering {
	id: string;
	level: number;
	start?: number;
	levelText?: string;
	format?: string;
	bullet?: unknown;
	suff?: string;
}

/** List markers as real text: docx-preview draws them with CSS counters, which can't be measured. */
function addListMarkers(root: HTMLElement, numberings: Numbering[]) {
	const byKey = new Map(numberings.map((n) => [`${n.id}-${n.level}`, n]));
	const counts = new Map<string, (number | undefined)[]>();
	for (const p of root.querySelectorAll<HTMLElement>('p[class*="docx-num-"]')) {
		const m = /docx-num-(\S+)-(\d+)/.exec(p.className);
		if (!m) continue;
		const id = m[1]!;
		const level = Number(m[2]);
		const num = byKey.get(`${id}-${level}`);
		if (!num) continue;
		const c = counts.get(id) ?? [];
		for (let k = level + 1; k < c.length; k++) c[k] = undefined;
		c[level] = (c[level] ?? (num.start ?? 1) - 1) + 1;
		counts.set(id, c);
		let text = '';
		if (num.format === 'bullet' || num.bullet) text = bulletText(num.levelText);
		else if (num.format !== 'none')
			text = (num.levelText ?? '%1.').replace(/%(\d)/g, (_, d: string) => {
				const lv = Number(d) - 1;
				return formatListNumber(c[lv] ?? byKey.get(`${id}-${lv}`)?.start ?? 1, byKey.get(`${id}-${lv}`)?.format);
			});
		const marker = document.createElement('span');
		marker.className = 'tiffin-marker';
		marker.textContent = num.suff === 'space' ? `${text}\u00a0` : text;
		// The marker hangs in the indent, like Word's tab after it.
		const indent = -parseFloat(getComputedStyle(p).textIndent) || 0;
		marker.style.cssText = `display:inline-block;min-width:${Math.max(indent, 18)}px;white-space:pre`;
		p.prepend(marker);
		p.classList.add('tiffin-numbered');
	}
	const style = document.createElement('style');
	style.textContent =
		'p.tiffin-numbered::before{content:none!important}p.tiffin-numbered{display:block!important;list-style:none!important}';
	root.prepend(style);
}

async function renderDocx(root: HTMLElement, bytes: Uint8Array) {
	const { parseAsync, renderDocument } = await import('docx-preview');
	const options = {
		className: 'docx',
		inWrapper: false,
		ignoreWidth: false,
		ignoreHeight: false,
		// Embedded fonts would load from blob: URLs, which the content security policy refuses.
		ignoreFonts: true,
		breakPages: true,
		// Word's own page breaks (saved with the file) come first; Tiffin splits whatever still overflows.
		ignoreLastRenderedPageBreak: false,
		experimental: false,
		renderHeaders: true,
		renderFooters: true,
		renderFootnotes: true,
		renderEndnotes: true,
		renderComments: false,
		renderChanges: false,
		renderAltChunks: false,
		useBase64URL: true
	};
	let doc: { numberingPart?: { domNumberings?: Numbering[] } };
	try {
		doc = await withXmlParsing(() => parseAsync(bytes, options));
	} catch {
		throw new ToolError("This file couldn't be read as a Word document.", 'Check that it opens in Word, or try the Office engine.');
	}
	// Appending the nodes ourselves (unlike renderAsync) never assigns HTML strings: Trusted Types stay happy.
	root.append(...(await withXmlParsing(() => renderDocument(doc, options))));
	addListMarkers(root, doc.numberingPart?.domNumberings ?? []);
}

function renderText(root: HTMLElement, bytes: Uint8Array, paper: 'a4' | 'letter') {
	let text: string;
	try {
		text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
	} catch {
		text = new TextDecoder('windows-1252').decode(bytes);
	}
	const [w, h] = paper === 'a4' ? [595.3, 841.9] : [612, 792];
	const section = document.createElement('section');
	section.className = 'docx';
	section.style.cssText = `box-sizing:border-box;padding:56.7pt;width:${w}pt;min-height:${h}pt;display:flex;flex-direction:column;`;
	const article = document.createElement('article');
	for (const line of text.replace(/^\uFEFF/, '').split(/\r\n|\n|\r/)) {
		const p = document.createElement('p');
		p.style.cssText = 'margin:0;white-space:pre-wrap;overflow-wrap:anywhere;min-height:1.2em;font:10pt/1.2 "Courier New"';
		p.textContent = line;
		article.append(p);
	}
	section.append(article);
	root.append(section);
}

/** Swaps each section's page width and height when the wanted orientation differs. */
function orient(root: HTMLElement, orientation: string) {
	if (orientation !== 'portrait' && orientation !== 'landscape') return;
	for (const s of root.querySelectorAll<HTMLElement>('section.docx')) {
		const w = parseFloat(s.style.width);
		const h = parseFloat(s.style.minHeight);
		if (!w || !h || orientation === 'landscape' === w > h) continue;
		s.style.width = `${h}pt`;
		s.style.minHeight = `${w}pt`;
	}
}

function textNodes(root: Node): Text[] {
	const out: Text[] = [];
	const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
	for (let n = walker.nextNode(); n; n = walker.nextNode()) if ((n as Text).data.trim()) out.push(n as Text);
	return out;
}

/** Registers FontFaces so the browser lays the document out with the very fonts the PDF embeds. */
async function installFonts(root: HTMLElement, ctx: RunContext, faces: FontFace[]): Promise<FontBook> {
	const used = new Map<string, Set<FontStyle>>();
	const indic = new Map<IndicScript, Set<boolean>>();
	for (const node of textNodes(root)) {
		const cs = getComputedStyle(node.parentElement!);
		const family = firstFamily(cs.fontFamily);
		const bold = isBold(cs.fontWeight);
		const styles = used.get(family) ?? new Set<FontStyle>();
		styles.add(styleOf(bold, cs.fontStyle !== 'normal'));
		used.set(family, styles);
		for (const s of scriptsIn(node.data))
			if (s !== 'latin') indic.set(s, (indic.get(s) ?? new Set<boolean>()).add(bold));
	}
	const book: FontBook = { latin: new Map(), bytes: new Map() };
	const get = async (key: string, path: string) => {
		const bytes = book.bytes.get(key) ?? (await loadFont(ctx, path));
		book.bytes.set(key, bytes);
		return bytes;
	};
	const jobs: Promise<void>[] = [];
	for (const [family, styles] of used) {
		const stand = latinFamilyFor(family);
		book.latin.set(family.toLowerCase(), stand);
		for (const style of styles)
			jobs.push(
				get(latinKey(stand, style), fontPath(stand, style)).then((bytes) => {
					const weight = style.startsWith('bold') ? '700' : '400';
					faces.push(new FontFace(family, bytes.slice().buffer, { weight, style: style.endsWith('italic') ? 'italic' : 'normal' }));
				})
			);
		for (const [script, weights] of indic)
			for (const bold of weights)
				jobs.push(
					get(indicKey(script, bold), fontPath(script, bold ? 'bold' : 'regular')).then((bytes) => {
						for (const fontStyle of ['normal', 'italic'])
							faces.push(
								new FontFace(family, bytes.slice().buffer, {
									weight: bold ? '700' : '400',
									style: fontStyle,
									unicodeRange: RANGES[script]
								})
							);
					})
				);
	}
	await Promise.all(jobs);
	await Promise.all(faces.map((f) => f.load()));
	for (const f of faces) document.fonts.add(f);
	await document.fonts.ready;
	return book;
}

function regionOf(node: Node): Region {
	const el = node instanceof Element ? node : node.parentElement;
	if (el?.closest('header')) return 'header';
	if (el?.closest('footer')) return 'footer';
	return 'body';
}

/** Measures one section: every word's box, every picture and every coloured box or border. */
function measure(section: HTMLElement, book: FontBook): Section {
	const box = section.getBoundingClientRect();
	const cs = getComputedStyle(section);
	const widthPt = parseFloat(section.style.width) || box.width * PT_PER_PX;
	const heightPt = parseFloat(section.style.minHeight) || 792;
	const out: Section = {
		widthPt,
		heightPt,
		height: heightPt / PT_PER_PX,
		contentTop: parseFloat(cs.paddingTop) || 0,
		contentBottomMargin: parseFloat(cs.paddingBottom) || 0,
		rendered: box.height,
		texts: [],
		images: [],
		boxes: []
	};
	const rel = (r: DOMRect) => ({ x: r.left - box.left, top: r.top - box.top, bottom: r.bottom - box.top });
	const range = document.createRange();

	for (const node of textNodes(section)) {
		const style = getComputedStyle(node.parentElement!);
		if (style.visibility === 'hidden' || style.display === 'none') continue;
		const bold = isBold(style.fontWeight);
		const italic = style.fontStyle !== 'normal';
		const stand = book.latin.get(firstFamily(style.fontFamily).toLowerCase()) ?? 'sans';
		const decoration = style.textDecorationLine || style.textDecoration;
		const base = {
			sizePx: parseFloat(style.fontSize) || 16,
			lineKey: latinKey(stand, styleOf(bold, italic)),
			color: parseColor(style.color) ?? ([0, 0, 0] as Rgb),
			underline: /underline/.test(decoration),
			strike: /line-through/.test(decoration),
			region: regionOf(node)
		};
		const data = node.data;
		for (const word of data.matchAll(/\S+/g)) {
			let at = word.index!;
			for (const run of splitByScript(word[0])) {
				const start = at;
				const end = (at += run.text.length);
				range.setStart(node, start);
				range.setEnd(node, end);
				const rects = [...range.getClientRects()].filter((r) => r.width > 0 || r.height > 0);
				if (rects.length <= 1) {
					out.texts.push({ ...base, ...rel(rects[0] ?? range.getBoundingClientRect()), text: run.text });
					continue;
				}
				// A word broken over lines: group its characters by line.
				let chunk = '';
				let first: DOMRect | null = null;
				for (let i = start; i < end; i++) {
					range.setStart(node, i);
					range.setEnd(node, i + 1);
					const r = range.getBoundingClientRect();
					if (first && Math.abs(r.top - first.top) > 1) {
						out.texts.push({ ...base, ...rel(first), text: chunk });
						chunk = '';
						first = null;
					}
					first ??= r;
					chunk += data[i];
				}
				if (first && chunk) out.texts.push({ ...base, ...rel(first), text: chunk });
			}
		}
	}

	for (const img of section.querySelectorAll('img')) {
		const r = img.getBoundingClientRect();
		if (r.width < 1 || r.height < 1 || !img.currentSrc) continue;
		out.images.push({ x: r.left - box.left, top: r.top - box.top, width: r.width, height: r.height, src: img.currentSrc, region: regionOf(img) });
	}

	for (const el of section.querySelectorAll<HTMLElement>('*')) {
		if (el.tagName === 'IMG' || el.tagName === 'STYLE') continue;
		const s = getComputedStyle(el);
		const fill = parseColor(s.backgroundColor);
		const borders = (['top', 'right', 'bottom', 'left'] as const).map((side) => {
			const width = parseFloat(s.getPropertyValue(`border-${side}-width`));
			const kind = s.getPropertyValue(`border-${side}-style`);
			const color = parseColor(s.getPropertyValue(`border-${side}-color`));
			return width > 0 && kind !== 'none' && kind !== 'hidden' && color ? ([width, color] as [number, Rgb]) : null;
		});
		if (!fill && !borders.some(Boolean)) continue;
		const r = el.getBoundingClientRect();
		if (r.width < 0.5 && r.height < 0.5) continue;
		out.boxes.push({ x: r.left - box.left, top: r.top - box.top, width: r.width, height: r.height, fill: fill ?? undefined, borders, region: regionOf(el) });
	}
	return out;
}

/**
 * Where a section's body splits into pages: never through a line of text or a picture (unless one is
 * taller than a page). Returns the top of each page's slice of the body, in px from the section top.
 */
export function pageStarts(bands: [number, number][], contentTop: number, contentHeight: number): number[] {
	const sorted = bands.filter(([t, b]) => b > t).sort((a, b) => a[0] - b[0]);
	const starts = [contentTop];
	if (!(contentHeight > 1)) return starts;
	let start = contentTop;
	while (starts.length < 10_000) {
		const end = start + contentHeight;
		if (!sorted.some(([, b]) => b > end + 0.5)) break;
		// A band that starts on this page and doesn't fit moves to the next page whole; one that began at the
		// top of this page (or earlier: taller than a page) is cut at the page end.
		const crossing = sorted.find(([t, b]) => t > start + 0.5 && t < end && b > end + 0.5);
		const next = crossing ? crossing[0] : end;
		starts.push(next);
		start = next;
	}
	return starts;
}

/** A data: URL's bytes (docx-preview inlines pictures as data URLs; fetching them would count as a connection). */
export function dataUrlBlob(src: string): Blob | null {
	const m = /^data:([^;,]*)(;base64)?,(.*)$/s.exec(src);
	if (!m) return null;
	const body = m[2] ? Uint8Array.from(atob(m[3]!), (c) => c.charCodeAt(0)) : new TextEncoder().encode(decodeURIComponent(m[3]!));
	return new Blob([body], { type: m[1] || 'application/octet-stream' });
}

async function imageBytes(src: string): Promise<{ bytes: Uint8Array; kind: 'png' | 'jpg' } | null> {
	try {
		const blob = dataUrlBlob(src);
		if (!blob) return null;
		const head = new Uint8Array(await blob.slice(0, 4).arrayBuffer());
		if (head[0] === 0x89 && head[1] === 0x50) return { bytes: new Uint8Array(await blob.arrayBuffer()), kind: 'png' };
		if (head[0] === 0xff && head[1] === 0xd8) return { bytes: new Uint8Array(await blob.arrayBuffer()), kind: 'jpg' };
		// Anything else the browser can decode (GIF, BMP, WebP, SVG…) is re-encoded as PNG.
		const bitmap = await createImageBitmap(blob);
		const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
		canvas.getContext('2d')!.drawImage(bitmap, 0, 0);
		bitmap.close();
		return { bytes: new Uint8Array(await (await canvas.convertToBlob({ type: 'image/png' })).arrayBuffer()), kind: 'png' };
	} catch {
		return null; // e.g. EMF/WMF pictures, which browsers can't show
	}
}

function drawBox(page: PDFPage, pageHeightPt: number, rect: { x: number; top: number; width: number; height: number }, b: BoxItem, edges: { top: boolean; bottom: boolean }) {
	const { x, top, width, height } = rect;
	const y = pageHeightPt - top - height;
	if (b.fill) page.drawRectangle({ x, y, width, height, color: rgb(...b.fill) });
	const [t, r, bo, l] = b.borders;
	const line = (side: [number, Rgb] | null | undefined, sx: number, sy: number, ex: number, ey: number) => {
		if (side) page.drawLine({ start: { x: sx, y: sy }, end: { x: ex, y: ey }, thickness: side[0] * PT_PER_PX, color: rgb(...side[1]) });
	};
	if (edges.top) line(t, x, y + height, x + width, y + height);
	if (edges.bottom) line(bo, x, y, x + width, y);
	line(l, x, y, x, y + height);
	line(r, x + width, y, x + width, y + height);
}

async function draw(sections: Section[], book: FontBook, ctx: RunContext): Promise<Uint8Array> {
	const pdf = await PDFDocument.create();
	// Each fragment in its element's font and style (the shaper sets Indian scripts in Noto).
	const textStyle = (lineKey: string): TextStyle => {
		const [family, style] = lineKey.split(':') as [LatinFamily, FontStyle];
		return { family, bold: style.startsWith('bold'), italic: style.endsWith('italic') };
	};
	const byStyle = new Map<string, string[]>();
	for (const s of sections) for (const t of s.texts) byStyle.set(t.lineKey, [...(byStyle.get(t.lineKey) ?? []), t.text]);
	const fonts = await ShapedFonts.create(pdf, ctx, [], { family: textStyle(byStyle.keys().next().value ?? 'sans:regular').family });
	for (const [key, texts] of byStyle) await fonts.prepare(texts, textStyle(key));
	const missing = [...new Set([...byStyle].flatMap(([key, texts]) => fonts.unsupported(texts, textStyle(key))))];
	const images = new Map<string, Awaited<ReturnType<typeof pdf.embedPng>> | null>();
	let skipped = 0;
	const image = async (src: string) => {
		if (!images.has(src)) {
			const data = await imageBytes(src);
			images.set(src, data ? await (data.kind === 'png' ? pdf.embedPng(data.bytes) : pdf.embedJpg(data.bytes)) : null);
		}
		return images.get(src)!;
	};
	const pt = (px: number) => px * PT_PER_PX;
	const ascents = new Map<string, number>();
	/** Ascent of a font as a fraction of its size (what browsers put above the baseline). */
	const ascent = (key: string) => {
		let a = ascents.get(key);
		if (a === undefined) {
			const face = fontkit.create(book.bytes.get(key)!) as unknown as { ascent: number; unitsPerEm: number };
			a = face.ascent / face.unitsPerEm;
			ascents.set(key, a);
		}
		return a;
	};

	for (const section of sections) {
		throwIfAborted(ctx.signal);
		const contentHeight = section.height - section.contentTop - section.contentBottomMargin;
		const bands: [number, number][] = [
			...section.texts.filter((t) => t.region === 'body').map((t): [number, number] => [t.top, t.bottom]),
			...section.images.filter((i) => i.region === 'body').map((i): [number, number] => [i.top, i.top + i.height])
		];
		const starts = pageStarts(bands, section.contentTop, contentHeight);
		for (let p = 0; p < starts.length; p++) {
			const from = starts[p]!;
			const to = starts[p + 1] ?? Infinity;
			const page = pdf.addPage([section.widthPt, section.heightPt]);
			/** Page y (px from the top) of a section y: headers stay put, footers keep their distance from the bottom. */
			const place = (y: number, r: Region) =>
				r === 'header' ? y : r === 'footer' ? section.height - (section.rendered - y) : section.contentTop + (y - from);
			const onPage = (top: number, r: Region) => r !== 'body' || (top >= from - 0.5 && top < to - 0.5);

			for (const b of section.boxes) {
				let top = b.top;
				let bottom = b.top + b.height;
				if (b.region === 'body') {
					top = Math.max(top, from);
					bottom = Math.min(bottom, to);
					if (bottom <= top) continue;
				}
				drawBox(page, section.heightPt, { x: pt(b.x), top: pt(place(top, b.region)), width: pt(b.width), height: pt(bottom - top) }, b, {
					top: top === b.top,
					bottom: bottom === b.top + b.height
				});
			}
			for (const i of section.images) {
				if (!onPage(i.top, i.region)) continue;
				const embedded = await image(i.src);
				if (!embedded) {
					skipped++;
					continue;
				}
				page.drawImage(embedded, { x: pt(i.x), y: section.heightPt - pt(place(i.top, i.region) + i.height), width: pt(i.width), height: pt(i.height) });
			}
			for (const t of section.texts) {
				if (!onPage(t.top, t.region)) continue;
				const style = textStyle(t.lineKey);
				const size = pt(t.sizePx);
				const y = section.heightPt - (pt(place(t.top, t.region)) + ascent(t.lineKey) * size);
				const color = rgb(...t.color);
				fonts.draw(page, t.text, { x: pt(t.x), y, size, color, ...style });
				if (t.underline || t.strike) {
					const at = t.underline ? y - size * 0.12 : y + size * 0.3;
					const width = fonts.measure(t.text, size, style);
					page.drawLine({ start: { x: pt(t.x), y: at }, end: { x: pt(t.x) + width, y: at }, thickness: Math.max(0.5, size / 18), color });
				}
			}
		}
	}
	if (skipped) ctx.log(
		phrase(
			skipped === 1
				? "{skipped} picture in a format browsers can't show (such as EMF) left out."
				: "{skipped} pictures in a format browsers can't show (such as EMF) left out.",
			{ skipped }
		)
	);
	if (missing.length) ctx.log(
		phrase('Tiffin’s fonts don’t have {value}: printed as empty boxes.', {
			value: missing.slice(0, 10).join(' ')
		})
	);
	pdf.setProducer('Tiffin (lite engine)');
	return pdf.save();
}

export async function wordToPdfLite(file: TFile, params: Record<string, unknown>, ctx: RunContext): Promise<TFile> {
	const ext = extensionOf(file.name);
	if (!LITE_EXTENSIONS.has(ext))
		throw new ToolError(
			phrase('The lite engine reads .docx and .txt files, not .{ext}.', { ext }),
			'Use a computer to convert this file with the Office engine.'
		);
	if (typeof document === 'undefined') throw new ToolError('The lite engine needs a browser page.');
	ctx.progress(0.1, phrase('Laying out {name}…', { name: file.name }));
	const root = document.createElement('div');
	root.setAttribute('aria-hidden', 'true');
	// Laid out far off-screen (not hidden: hidden text is skipped). Word's default font applies until the
	// document's styles say otherwise.
	root.style.cssText =
		'position:absolute;left:-100000px;top:0;pointer-events:none;font:10pt "Times New Roman";color:#000;line-height:normal;text-align:start;letter-spacing:normal';
	document.body.append(root);
	const faces: FontFace[] = [];
	try {
		const bytes = new Uint8Array(await file.blob.arrayBuffer());
		if (ext === 'txt') renderText(root, bytes, paperForLocale(globalThis.navigator?.language));
		else await renderDocx(root, bytes);
		throwIfAborted(ctx.signal);
		orient(root, str(params.orientation, 'auto'));
		ctx.progress(0.3, 'Loading fonts…');
		const book = await installFonts(root, ctx, faces);
		throwIfAborted(ctx.signal);
		ctx.progress(0.5, 'Measuring the pages…');
		const sections = [...root.querySelectorAll<HTMLElement>('section.docx')].map((s) => measure(s, book));
		if (!sections.length) throw new ToolError('This document has no pages to convert.');
		ctx.progress(0.7, 'Writing the PDF…');
		const pdf = await draw(sections, book, ctx);
		ctx.log(phrase('{name}: converted by the lite engine (layout approximated in the browser)', { name: file.name }));
		return makeFile(renameFile(file.name, { ext: 'pdf' }), 'application/pdf', u8Part(pdf));
	} finally {
		root.remove();
		for (const f of faces) document.fonts.delete(f);
	}
}
