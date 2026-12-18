/** pdf.js → positioned text, links and images for `pdf-layout.ts` (main thread: crops images via canvas). */
import { phrase, ToolError, type RunContext } from '@tiffin/core';
import type { LinkArea, PageImage, PageText, TextRun } from './pdf-layout';
import { canvasToBlob, loadPdfjs, renderPage, type PDFDocumentProxy } from './pdfjs';
import { throwIfAborted } from './util';

interface TextItemLike {
	str?: string;
	transform?: number[];
	width?: number;
	height?: number;
	fontName?: string;
}

/** pdf.js matrix product (same convention as its Util.transform). */
export function multiply(m1: number[], m2: number[]): number[] {
	const [a1 = 1, b1 = 0, c1 = 0, d1 = 1, e1 = 0, f1 = 0] = m1;
	const [a2 = 1, b2 = 0, c2 = 0, d2 = 1, e2 = 0, f2 = 0] = m2;
	return [a1 * a2 + c1 * b2, b1 * a2 + d1 * b2, a1 * c2 + c1 * d2, b1 * c2 + d1 * d2, a1 * e2 + c1 * f2 + e1, b1 * e2 + d1 * f2 + f1];
}

const SAFE_LINK = /^(https?:|mailto:)/i;

export interface ExtractOptions {
	/** Crop embedded pictures out of the rendered page. */
	images?: boolean;
}

/** Text runs (with bold/italic), web links and pictures of one page, in displayed-page points. */
export async function extractPage(doc: PDFDocumentProxy, n: number, opts: ExtractOptions = {}): Promise<PageText> {
	const lib = await loadPdfjs();
	const page = await doc.getPage(n);
	const viewport = page.getViewport({ scale: 1 });
	const content = await page.getTextContent();
	// The operator list loads fonts (for real font names) and tells where images are painted.
	const ops = await page.getOperatorList();
	const fonts = new Map<string, { bold: boolean; italic: boolean }>();
	const fontStyle = (id: string) => {
		let style = fonts.get(id);
		if (style) return style;
		let name = '';
		let bold = false;
		let italic = false;
		try {
			if (page.commonObjs.has(id)) {
				const f = page.commonObjs.get(id) as { name?: string; bold?: boolean; black?: boolean; italic?: boolean } | null;
				name = f?.name ?? '';
				bold = !!(f?.bold || f?.black);
				italic = !!f?.italic;
			}
		} catch {
			// Font not resolved: fall back to the family name.
		}
		const family = (content.styles as Record<string, { fontFamily?: string }>)[id]?.fontFamily ?? '';
		const label = `${name} ${family}`;
		style = { bold: bold || /bold|black|heavy|semibold|demi/i.test(label), italic: italic || /italic|oblique/i.test(label) };
		fonts.set(id, style);
		return style;
	};

	const runs: TextRun[] = [];
	for (const item of content.items as TextItemLike[]) {
		if (typeof item.str !== 'string' || !item.str || !item.transform) continue;
		const m = multiply(viewport.transform, item.transform);
		const [a = 1, b = 0, c = 0, d = 1, x = 0, y = 0] = m;
		// Skip vertical or rotated text (stamps, margin labels): it doesn't belong to the flow.
		if (Math.abs(b) > Math.abs(a) * 0.3 || a <= 0) continue;
		const size = Math.hypot(c, d) || item.height || 10;
		runs.push({ text: item.str, x, y, w: item.width ?? item.str.length * size * 0.5, size, ...fontStyle(item.fontName ?? '') });
	}

	const links: LinkArea[] = [];
	for (const an of (await page.getAnnotations()) as { subtype?: string; url?: string; rect?: number[] }[]) {
		if (an.subtype !== 'Link' || !an.url || !SAFE_LINK.test(an.url) || !an.rect) continue;
		const [x1 = 0, y1 = 0] = viewport.convertToViewportPoint(an.rect[0] ?? 0, an.rect[1] ?? 0) as number[];
		const [x2 = 0, y2 = 0] = viewport.convertToViewportPoint(an.rect[2] ?? 0, an.rect[3] ?? 0) as number[];
		links.push({ x: Math.min(x1, x2), y: Math.min(y1, y2), w: Math.abs(x2 - x1), h: Math.abs(y2 - y1), url: an.url });
	}

	const images: PageImage[] = [];
	if (opts.images) {
		const OPS = lib.OPS as Record<string, number>;
		const areas: { x: number; y: number; w: number; h: number }[] = [];
		let ctm = viewport.transform.slice();
		const stack: number[][] = [];
		const paint = new Set([OPS.paintImageXObject, OPS.paintInlineImageXObject, OPS.paintImageXObjectRepeat].filter((v): v is number => v !== undefined));
		for (let i = 0; i < ops.fnArray.length; i++) {
			const fn = ops.fnArray[i];
			const args = ops.argsArray[i] as unknown[] | null;
			if (fn === OPS.save) stack.push(ctm);
			else if (fn === OPS.restore) ctm = stack.pop() ?? ctm;
			else if (fn === OPS.transform && args) ctm = multiply(ctm, args as number[]);
			else if (fn === OPS.paintFormXObjectBegin) {
				stack.push(ctm);
				const matrix = args?.[0] as ArrayLike<number> | null | undefined;
				if (matrix && matrix.length === 6) ctm = multiply(ctm, Array.from(matrix));
			} else if (fn === OPS.paintFormXObjectEnd) ctm = stack.pop() ?? ctm;
			else if (fn !== undefined && paint.has(fn)) {
				const pts = [
					[0, 0],
					[1, 0],
					[0, 1],
					[1, 1]
				].map(([u = 0, v = 0]) => [ctm[0]! * u + ctm[2]! * v + ctm[4]!, ctm[1]! * u + ctm[3]! * v + ctm[5]!] as const);
				const xs = pts.map((p) => p[0]);
				const ys = pts.map((p) => p[1]);
				const x = Math.max(0, Math.min(...xs));
				const y = Math.max(0, Math.min(...ys));
				const w = Math.min(viewport.width, Math.max(...xs)) - x;
				const h = Math.min(viewport.height, Math.max(...ys)) - y;
				areas.push({ x, y, w, h });
			}
		}
		const pageArea = viewport.width * viewport.height;
		const textChars = runs.reduce((s, r) => s + r.text.trim().length, 0);
		const keep = areas.filter(
			(a, i) =>
				a.w >= 24 &&
				a.h >= 24 &&
				a.w * a.h >= pageArea * 0.01 &&
				// A full-page picture behind text is a scan or background, not a figure.
				!(a.w * a.h > pageArea * 0.8 && textChars > 40) &&
				!areas.slice(0, i).some((b) => Math.abs(b.x - a.x) < 2 && Math.abs(b.y - a.y) < 2 && Math.abs(b.w - a.w) < 2)
		);
		if (keep.length) {
			const rendered = await renderPage(doc, n, 144);
			const scale = rendered.viewport.scale;
			for (const a of keep.slice(0, 24)) {
				const crop = document.createElement('canvas');
				crop.width = Math.max(1, Math.round(a.w * scale));
				crop.height = Math.max(1, Math.round(a.h * scale));
				crop.getContext('2d')?.drawImage(rendered.canvas, a.x * scale, a.y * scale, a.w * scale, a.h * scale, 0, 0, crop.width, crop.height);
				const png = new Uint8Array(await (await canvasToBlob(crop, 'image/png')).arrayBuffer());
				images.push({ ...a, png });
			}
			rendered.canvas.width = rendered.canvas.height = 0;
		}
	}
	page.cleanup();
	return { width: viewport.width, height: viewport.height, runs, links, images };
}

export async function extractPages(doc: PDFDocumentProxy, ctx: RunContext, opts: ExtractOptions = {}): Promise<PageText[]> {
	const pages: PageText[] = [];
	for (let n = 1; n <= doc.numPages; n++) {
		throwIfAborted(ctx.signal);
		ctx.progress(((n - 1) / doc.numPages) * 0.85, phrase('Reading page {count} of {numPages}', { count: n, numPages: doc.numPages }));
		pages.push(await extractPage(doc, n, opts));
	}
	if (!pages.length) throw new ToolError('This PDF has no pages.');
	return pages;
}

/** True when the document has (almost) no text layer — a scan that needs OCR first. */
export function looksScanned(pages: PageText[]): boolean {
	const chars = pages.reduce((n, p) => n + p.runs.reduce((m, r) => m + r.text.trim().length, 0), 0);
	return chars < 10 * Math.max(1, Math.min(pages.length, 3));
}
