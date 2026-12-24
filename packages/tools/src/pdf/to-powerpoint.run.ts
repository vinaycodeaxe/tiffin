import { phrase, formatPageRanges, parsePageRanges, renameFile, ToolError, type RunContext, type RunFn } from '@tiffin/core';
import { solidColour } from '../lib/pdf-blank';
import type { LinkArea } from '../lib/pdf-layout';
import { drawings, type Drawing, type OpList } from '../lib/pdf-ops';
import { boxOf, differs, lift, loosePictures, pageRuns, SKETCH, textBoxes, type Measure, type PageFont, type PageRun, type Sketch, type TextItem } from '../lib/pdf-slides';
import { canvasToBlob, closePdfjs, loadPdfjs, openPdfjs, renderPage, toViewportRect, type PDFDocumentProxy } from '../lib/pdfjs';
import { PPTX_MIME, slideSize, writePptx, type Slide, type SlideImage } from '../lib/pptx';
import { bytesOf, makeFile, num, str, throwIfAborted, tick, u8Part } from '../lib/util';

/** Pages at a time: every one is drawn and its pictures are held until the file is written. */
const MAX_SLIDES = 300;

interface PageSlide {
	slide: Slide;
	width: number;
	height: number;
	/** Letters set as text, and letters that stay in the picture because they can't be read. */
	letters: number;
	unread: number;
	/** Nothing to see on it. */
	empty: boolean;
}

/** Free fonts with the same widths, for computers without Microsoft's. */
const SPARE: Record<string, string> = { 'Times New Roman': 'Liberation Serif', 'Courier New': 'Liberation Mono', Arial: 'Liberation Sans', Calibri: 'Carlito', Cambria: 'Caladea' };

/** Measures text in the fonts this computer has. */
function measurer(): Measure {
	const paint = document.createElement('canvas').getContext('2d')!;
	const wide = (font: string, text: string) => {
		paint.font = font;
		return paint.measureText(text).width / 100;
	};
	const known = new Map<string, string | null>();
	/** A font the computer doesn't have looks like whichever font is named after it. */
	const has = (family: string) => ['serif', 'monospace'].some((other) => wide(`100px "${family}", ${other}`, 'Willow mug 150') !== wide(`100px ${other}`, 'Willow mug 150'));
	return (text, { family, bold, italic }) => {
		let use = known.get(family);
		if (use === undefined) known.set(family, (use = [family, SPARE[family]].find((f) => f && has(f)) ?? null));
		return use === null ? null : wide(`${italic ? 'italic ' : ''}${bold ? 'bold ' : ''}100px "${use}"`, text);
	};
}

type Rendered = Awaited<ReturnType<typeof renderPage>>;

const pixels = ({ canvas, ctx }: Rendered) => ctx.getImageData(0, 0, canvas.width, canvas.height);
/** The pixels the page covers completely. The last ones are part page, part nothing, which shows as a pale line. */
const whole = ({ viewport }: Rendered) => ({ width: Math.floor(viewport.width + 0.001), height: Math.floor(viewport.height + 0.001) });
const release = (canvas: HTMLCanvasElement) => void (canvas.width = canvas.height = 0);

/** Part of a picture. PNG keeps text and drawings sharp; photos are far smaller as JPEG. */
async function encode(source: HTMLCanvasElement, area: { x?: number; y?: number; width: number; height: number }): Promise<SlideImage> {
	const canvas = document.createElement('canvas');
	canvas.width = Math.max(1, area.width);
	canvas.height = Math.max(1, area.height);
	canvas.getContext('2d', { alpha: false })!.drawImage(source, -(area.x ?? 0), -(area.y ?? 0));
	const jpeg = await canvasToBlob(canvas, 'image/jpeg', 0.88);
	const png = await canvasToBlob(canvas, 'image/png');
	release(canvas);
	const best = png.size <= Math.max(60_000, jpeg.size * 1.4) ? png : jpeg;
	return { data: new Uint8Array(await best.arrayBuffer()), type: best === png ? 'image/png' : 'image/jpeg' };
}

/** Draws a word small, to compare it with a scan. */
function sketcher(): Sketch {
	const canvas = document.createElement('canvas');
	const paint = canvas.getContext('2d', { willReadFrequently: true })!;
	return (text, serif, columns, rows) => {
		const font = `48px ${serif ? '"Times New Roman", "Liberation Serif", serif' : 'Arial, "Liberation Sans", sans-serif'}`;
		paint.font = font;
		const m = paint.measureText(text);
		const [w, h] = [Math.ceil(m.actualBoundingBoxLeft + m.actualBoundingBoxRight), Math.round((SKETCH.up + SKETCH.down) * 48)];
		if (w < 1 || w > 8000) return null;
		canvas.width = w;
		canvas.height = h;
		paint.font = font;
		paint.fillText(text, m.actualBoundingBoxLeft, SKETCH.up * 48);
		const { data } = paint.getImageData(0, 0, w, h);
		const grid = new Float32Array(columns * rows);
		const cells = new Float32Array(columns * rows);
		for (let y = 0; y < h; y++)
			for (let x = 0; x < w; x++) {
				const cell = Math.floor((y * rows) / h) * columns + Math.floor((x * columns) / w);
				grid[cell]! += data[(y * w + x) * 4 + 3]! / 255;
				cells[cell]!++;
			}
		for (let i = 0; i < grid.length; i++) grid[i]! /= cells[i] || 1;
		return grid;
	};
}

/** Some PDFs from older Macs give the space a meaningless code. A letter without ink is a space. */
function findSpaces(list: OpList, setFont: number, items: TextItem[]): void {
	const paint = document.createElement('canvas').getContext('2d')!;
	const spaces = new Map<string, Map<string, boolean>>();
	let font = '';
	for (let i = 0; i < list.fnArray.length; i++) {
		const [first] = (list.argsArray[i] ?? []) as unknown[];
		if (list.fnArray[i] === setFont) font = String(first);
		if (!Array.isArray(first)) continue;
		for (const glyph of first as ({ unicode?: string; fontChar?: string } | number | null)[]) {
			if (!glyph || typeof glyph !== 'object' || !glyph.fontChar || !/^[\p{Cc}\p{Co}\p{Cn}]$/u.test(glyph.unicode ?? '')) continue;
			const known = spaces.get(font) ?? new Map<string, boolean>();
			spaces.set(font, known);
			let blank = known.get(glyph.unicode!);
			if (blank === undefined) {
				paint.font = `100px "${font}"`;
				const m = paint.measureText(glyph.fontChar);
				blank = m.width > 0 && m.actualBoundingBoxAscent + m.actualBoundingBoxDescent <= 0;
				known.set(glyph.unicode!, blank);
			}
			if (blank) glyph.unicode = ' ';
		}
	}
	for (const item of items) {
		const known = spaces.get(item.fontName ?? '');
		if (known) item.str = [...(item.str ?? '')].map((c) => (known.get(c) ? ' ' : c)).join('');
	}
}

/** What a page draws, read without drawing it, and its text. */
async function pageDrawings(doc: PDFDocumentProxy, number: number, signal: AbortSignal): Promise<{ drawn: Drawing[]; items: TextItem[]; styles: Record<string, { fontFamily?: string; vertical?: boolean }> }> {
	const lib = await loadPdfjs();
	const OPS = lib.OPS as Record<string, number>;
	const layers = await doc.getOptionalContentConfig();
	let list: OpList | undefined;
	// Waiting for a page's fonts and pictures is an operation too: that one is kept, for the fonts' names.
	const { page, canvas, base } = await renderPage(doc, number, 18, { signal, filter: (i, ops) => ((list = ops), ops.fnArray[i] === OPS.dependency) });
	release(canvas);
	const { items, styles } = await page.getTextContent({ disableNormalization: true });
	if (list) findSpaces(list, OPS.setFont!, items as TextItem[]);
	const drawn = list ? drawings(list, OPS, page.getViewport({ scale: 1 }).transform, base, (layer) => layers.isVisible(layer)) : [];
	return { drawn, items: items as TextItem[], styles };
}

async function readPage(doc: PDFDocumentProxy, number: number, dpi: number, signal: AbortSignal, measure: Measure, sketch: Sketch): Promise<PageSlide> {
	const { drawn, items: letters, styles } = await pageDrawings(doc, number, signal);
	const page = await doc.getPage(number);
	const view = page.getViewport({ scale: 1 });
	const { width, height } = view;
	const fonts = new Map<string, PageFont>();
	const font = (id: string): PageFont => {
		let known = fonts.get(id);
		if (!known) {
			const f = (page.commonObjs.has(id) ? page.commonObjs.get(id) : null) as { name?: string; bold?: boolean; black?: boolean; italic?: boolean; isSerifFont?: boolean; isMonospace?: boolean } | null;
			known = { name: f?.name ?? '', fallback: f?.isMonospace ? 'monospace' : f?.isSerifFont ? 'serif' : styles[id]?.fontFamily, bold: !!(f?.bold || f?.black), italic: !!f?.italic, vertical: !!styles[id]?.vertical };
			fonts.set(id, known);
		}
		return known;
	};
	const links: LinkArea[] = ((await page.getAnnotations()) as { subtype?: string; url?: string; rect?: number[] }[])
		.filter((a) => a.subtype === 'Link' && a.rect && /^(https?:|mailto:)/i.test(a.url ?? ''))
		.map((a) => ({ ...toViewportRect(view, a.rect![0]!, a.rect![1]!, a.rect![2]!, a.rect![3]!), url: a.url! }));

	const text = pageRuns(letters, drawn, view.transform, font, measure, links);
	const draw = (leaveOut?: ReadonlySet<number>, at = dpi) => renderPage(doc, number, at, { signal, ...(leaveOut ? { filter: (i) => !leaveOut.has(i) } : {}) });

	let shown = text.shown;
	const doubtful = shown.filter((r) => r.doubtful);
	if (doubtful.length) {
		// Is it covered? Then the page looks the same without it, and it stays hidden.
		const withText = await draw(undefined, 96);
		const without = await draw(text.skip, 96);
		const [a, b] = [pixels(withText), pixels(without)];
		const hidden = new Set(doubtful.filter((r) => !differs(a, b, without.viewport.scale, boxOf(r))));
		shown = shown.filter((r) => !hidden.has(r));
		release(withText.canvas);
		release(without.canvas);
	}

	const pictures = loosePictures(drawn, { width, height });
	const loose = new Set(pictures.flatMap((p) => p.parts));
	const rest = drawn.some((d) => !loose.has(d.index) && !text.skip.has(d.index) && (d.kind === 'text' ? !!d.opacity || d.clips : d.area.w > 0 || d.area.h > 0));
	const items: Slide['items'] = [];
	let background: Slide['background'];
	let lifted: PageRun[] = [];
	if (rest || pictures.length) {
		const clear = (target: Rendered): PageRun[] => {
			if (!text.within.length) return [];
			const image = pixels(target);
			const runs = lift(text.within, image, target.viewport.scale, measure, sketch);
			if (runs.length) target.ctx.putImageData(image, 0, 0);
			return runs;
		};
		let picture = await draw(text.skip);
		lifted = clear(picture);
		for (const p of pictures) {
			const scale = picture.viewport.scale;
			const [x1, y1] = [Math.max(0, Math.round(p.x * scale)), Math.max(0, Math.round(p.y * scale))];
			const [x2, y2] = [Math.min(picture.canvas.width, Math.round((p.x + p.w) * scale)), Math.min(picture.canvas.height, Math.round((p.y + p.h) * scale))];
			if (x2 <= x1 || y2 <= y1) continue;
			const image = await encode(picture.canvas, { x: x1, y: y1, width: x2 - x1, height: y2 - y1 });
			items.push({ kind: 'picture', x: x1 / scale, y: y1 / scale, w: (x2 - x1) / scale, h: (y2 - y1) / scale, image, alt: `Picture from page ${number}` });
		}
		if (rest) {
			if (pictures.length) {
				release(picture.canvas);
				picture = await draw(new Set([...text.skip, ...loose]));
				clear(picture);
			}
			const size = whole(picture);
			const color = solidColour(picture.ctx.getImageData(0, 0, size.width, size.height));
			if (color !== '#ffffff') background = color ? { color } : { image: await encode(picture.canvas, size) };
		}
		release(picture.canvas);
	}
	page.cleanup();
	const runs = [...shown, ...lifted];
	items.push(...textBoxes(runs, { width, height }, measure));
	return {
		slide: { items, ...(background ? { background } : {}) },
		width,
		height,
		letters: runs.reduce((n, r) => n + r.text.replace(/\s/g, '').length, 0),
		unread: text.unread,
		empty: !items.length && !background
	};
}

/** The page as one picture, with its text as the description screen readers use. */
async function picturePage(doc: PDFDocumentProxy, number: number, dpi: number, signal: AbortSignal): Promise<PageSlide> {
	const drawn = await renderPage(doc, number, dpi, { signal });
	const { page, base } = drawn;
	const content = await page.getTextContent();
	const text = (content.items as TextItem[]).map((i) => i.str ?? '').join(' ').replace(/\s+/g, ' ').trim();
	const image = await encode(drawn.canvas, whole(drawn));
	page.cleanup();
	release(drawn.canvas);
	const alt = `Page ${number}${text ? `: ${text.length > 1500 ? `${text.slice(0, 1500)}…` : text}` : ''}`;
	return { slide: { items: [{ kind: 'picture', x: 0, y: 0, w: base.width, h: base.height, image, alt }] }, width: base.width, height: base.height, letters: text.length, unread: 0, empty: false };
}

/** Moves and scales a page's items so it fits the slide, in the middle. */
function placed({ slide, width, height }: PageSlide, size: { width: number; height: number }): Slide {
	const s = Math.min(size.width / width, size.height / height);
	const [dx, dy] = [(size.width - width * s) / 2, (size.height - height * s) / 2];
	if (Math.abs(s - 1) < 0.001 && Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) return slide;
	const times = (v: number | undefined) => (v === undefined ? undefined : v * s);
	const items = slide.items.map((item): Slide['items'][number] => {
		const box = { x: item.x * s + dx, y: item.y * s + dy, w: item.w * s, h: item.h * s };
		if (item.kind === 'picture') return { ...item, ...box };
		return {
			...item,
			...box,
			paragraphs: item.paragraphs.map((p) => ({
				...p,
				lineHeight: times(p.lineHeight),
				before: times(p.before),
				indent: times(p.indent),
				firstLine: times(p.firstLine),
				runs: p.runs.map((r) => ({ ...r, size: r.size * s, spacing: times(r.spacing) }))
			}))
		};
	});
	const fills = Math.abs(dx) < 1 && Math.abs(dy) < 1;
	const bg = slide.background;
	// A background fills the slide, so on a slide of another shape the page's goes on as a picture.
	if (!bg || fills || 'color' in bg) return { ...slide, items };
	return { items: [{ kind: 'picture', x: dx, y: dy, w: width * s, h: height * s, image: bg.image, locked: true }, ...items] };
}

export const run: RunFn = async (files, params, ctx: RunContext) => {
	const file = files[0]!;
	const doc = await openPdfjs(await bytesOf(file), file.name, ctx.assetUrl, str(params.password) || undefined, { signal: ctx.signal, fontNames: true });
	try {
		const indices = parsePageRanges(str(params.pages, 'all'), doc.numPages);
		if (!indices.length) throw new ToolError('No pages matched that range.');
		if (indices.length > MAX_SLIDES) throw new ToolError(phrase('That’s {count} pages. Choose up to {max} at a time.', { count: indices.length, max: MAX_SLIDES }), 'Enter a range such as 1-300 under Pages.');
		const asPictures = params.mode === 'pictures';
		const dpi = num(params.dpi, 150);
		const pages: PageSlide[] = [];
		const [measure, sketch] = [measurer(), sketcher()];
		for (const [k, index] of indices.entries()) {
			throwIfAborted(ctx.signal);
			ctx.progress((k / indices.length) * 0.95, phrase('Making slide {count} of {total}', { count: k + 1, total: indices.length }));
			pages.push(await (asPictures ? picturePage(doc, index + 1, dpi, ctx.signal) : readPage(doc, index + 1, dpi, ctx.signal, measure, sketch)));
			await tick();
		}
		const size = slideSize(pages);
		ctx.progress(0.96, 'Writing the presentation');
		const bytes = writePptx({ ...size, title: file.name.replace(/\.pdf$/i, ''), slides: pages.map((p) => placed(p, size)) });

		const of = (test: (p: PageSlide) => boolean) => indices.filter((_, i) => test(pages[i]!));
		const items = pages.flatMap((p) => p.slide.items);
		const boxes = items.filter((i) => i.kind === 'text').length;
		ctx.log(
			asPictures
				? phrase('{name}: {count} slide(s), each a picture of its page.', { name: file.name, count: pages.length })
				: phrase('{name}: {count} slide(s) with {boxes} text box(es) and {pictures} separate picture(s).', { name: file.name, count: pages.length, boxes, pictures: items.length - boxes })
		);
		const scans = asPictures ? [] : of((p) => p.letters < 3 && !p.empty);
		if (scans.length === pages.length) ctx.log('No page has text to edit, so every slide is a picture. If this is a scan, run OCR PDF on it first, then convert the result.');
		else if (scans.length) ctx.log(phrase('Page(s) {pages} have no text to edit, so they’re pictures. For scans, run OCR PDF first.', { pages: formatPageRanges(scans) }));
		const unread = of((p) => p.unread > 12 && p.letters >= 3);
		if (unread.length) ctx.log(phrase('Page(s) {pages} have letters in a font that can’t be read as text. They stay in the picture behind.', { pages: formatPageRanges(unread) }));
		if (size.others.length) ctx.log(phrase('Page(s) {pages} have another shape, so they’re centred on their slide.', { pages: formatPageRanges(size.others.map((i) => indices[i]!)) }));
		return [makeFile(renameFile(file.name, { ext: 'pptx' }), PPTX_MIME, u8Part(bytes))];
	} finally {
		await closePdfjs(doc);
	}
};
