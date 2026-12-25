import type { PDFDocumentProxy } from 'pdfjs-dist';
import { findPii, type PiiKind, type PiiOptions } from './pii';

/** A rectangle in PDF user space (origin bottom-left, unrotated page). */
export interface PdfRect {
	page: number;
	x: number;
	y: number;
	w: number;
	h: number;
	kind?: PiiKind | 'manual';
	text?: string;
}

interface Item {
	str: string;
	hasEOL?: boolean;
	transform: number[];
	width: number;
	height: number;
}

/** What pdf.js tells about a form field, comment or link. */
interface Note {
	rect: [number, number, number, number];
	fieldValue?: unknown;
	defaultFieldValue?: unknown;
	contentsObj?: { str?: string };
	richText?: { str?: string } | null;
	titleObj?: { str?: string };
	url?: string;
	unsafeUrl?: string;
}

/** Find PII on a page and return generous rectangles covering each match. */
export async function findPagePii(doc: PDFDocumentProxy, pageNumber: number, opts: PiiOptions): Promise<PdfRect[]> {
	const page = await doc.getPage(pageNumber);
	const content = await page.getTextContent();
	const spans: { start: number; end: number; item: Item }[] = [];
	let text = '';
	for (const raw of content.items as Item[]) {
		if (typeof raw.str !== 'string' || !raw.transform) continue;
		const start = text.length;
		text += raw.str;
		spans.push({ start, end: text.length, item: raw });
		text += raw.hasEOL ? '\n' : '';
	}
	const rects: PdfRect[] = [];
	for (const m of findPii(text, opts)) {
		for (const span of spans) {
			if (span.end <= m.start || span.start >= m.end || span.end === span.start) continue;
			const { item } = span;
			const len = span.end - span.start;
			const f0 = (Math.max(m.start, span.start) - span.start) / len;
			const f1 = (Math.min(m.end, span.end) - span.start) / len;
			const [a = 1, b = 0, , , e = 0, f = 0] = item.transform;
			const h = item.height || Math.hypot(a, b) || 10;
			const angle = Math.atan2(b, a);
			const x0 = e + Math.cos(angle) * item.width * f0;
			const y0 = f + Math.sin(angle) * item.width * f0;
			const x1 = e + Math.cos(angle) * item.width * f1;
			const y1 = f + Math.sin(angle) * item.width * f1;
			// Axis-aligned box around the (possibly rotated) run, padded for ascenders/descenders.
			const pad = h * 0.15;
			const nx = -Math.sin(angle) * h;
			const ny = Math.cos(angle) * h;
			const xs = [x0, x1, x0 + nx, x1 + nx, x0 - nx * 0.3, x1 - nx * 0.3];
			const ys = [y0, y1, y0 + ny, y1 + ny, y0 - ny * 0.3, y1 - ny * 0.3];
			const minX = Math.min(...xs) - pad;
			const minY = Math.min(...ys) - pad;
			rects.push({ page: pageNumber, x: minX, y: minY, w: Math.max(...xs) + pad - minX, h: Math.max(...ys) + pad - minY, kind: m.kind, text: m.text });
		}
	}
	// Form answers, comments and links aren't part of the page's text.
	for (const note of (await page.getAnnotations({ intent: 'any' })) as Note[]) {
		const [x0, y0, x1, y1] = note.rect;
		const link = note.unsafeUrl ?? note.url ?? '';
		// Long numbers in web addresses aren't somebody's.
		const web = /^https?:/i.test(link);
		const texts = [note.fieldValue, note.defaultFieldValue, note.contentsObj?.str, note.richText?.str, note.titleObj?.str].flat();
		const found = [...texts.flatMap((text) => (typeof text === 'string' ? findPii(text, opts) : [])), ...findPii(link, web ? { ...opts, phones: false, ids: false } : opts)];
		for (const { kind, text } of found) rects.push({ page: pageNumber, x: Math.min(x0, x1), y: Math.min(y0, y1), w: Math.abs(x1 - x0), h: Math.abs(y1 - y0), kind, text });
	}
	page.cleanup();
	return rects;
}

export function parseBoxes(json: string): PdfRect[] {
	if (!json.trim()) return [];
	try {
		const arr = JSON.parse(json) as unknown;
		if (!Array.isArray(arr)) return [];
		return arr
			.filter((r): r is PdfRect =>
				!!r && typeof r === 'object' && ['page', 'x', 'y', 'w', 'h'].every((k) => typeof (r as Record<string, unknown>)[k] === 'number')
			)
			.map((r) => ({ ...r, kind: 'manual' as const }));
	} catch {
		return [];
	}
}
