import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist';
import { IDENTITY, multiply, type Matrix } from './pdf-drawing';
import { loadPdfjs } from './pdfjs';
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
	id: string;
	hasAppearance?: boolean;
	rect: [number, number, number, number];
	fieldValue?: unknown;
	defaultFieldValue?: unknown;
	contentsObj?: { str?: string };
	richText?: { str?: string } | null;
	titleObj?: { str?: string };
	url?: string;
	unsafeUrl?: string;
}

type Glyph = { unicode?: string; width?: number } | number;

/** The words in one note's drawing. They can come letter by letter, so the place of each piece says whether it goes on with the last. */
class NoteText {
	text = '';
	/** From the drawing's own units to the page's, and where its line of text starts. */
	place: Matrix = IDENTITY;
	line: Matrix = IDENTITY;
	size = 1;
	spacing = 0;
	leading = 0;
	private pen?: [number, number];
	private moved = true;

	startAt(line: Matrix) {
		this.line = line;
		this.moved = true;
	}

	move(x: number, y: number) {
		this.startAt(multiply([1, 0, 0, 1, x, y], this.line));
	}

	show(glyphs: readonly Glyph[]) {
		const [a, b, , , x, y] = multiply(this.line, this.place);
		let [penX, penY] = this.moved || !this.pen ? [x, y] : this.pen;
		if (this.moved && this.pen) {
			const [right, up] = [x - this.pen[0], y - this.pen[1]];
			// In parts of the letters' height, along the line and across it.
			const height = Math.abs(this.size) * (a * a + b * b) || 1;
			const along = (right * a + up * b) / height;
			if (Math.abs(up * a - right * b) / height > 0.3) this.text += '\n';
			else if (along > 0.15 || along < -0.5) this.text += ' ';
		}
		for (const glyph of glyphs) {
			const width = typeof glyph === 'number' ? (-glyph / 1000) * this.size : ((glyph.width ?? 0) / 1000) * this.size + this.spacing;
			penX += width * a;
			penY += width * b;
			this.text += typeof glyph !== 'number' ? (glyph.unicode ?? '') : glyph < -200 ? ' ' : '';
		}
		this.pen = [penX, penY];
		this.moved = false;
	}
}

/** The words that a page's notes show, by note. A stamp or a signature has them only in its drawing. */
async function noteTexts(page: PDFPageProxy, ops: Record<string, number>): Promise<Map<string, string>> {
	const { fnArray, argsArray } = await page.getOperatorList({ intent: 'any' });
	const names = new Map(Object.entries(ops).map(([name, number]) => [number, name]));
	const texts = new Map<string, string>();
	let id = '';
	let note = new NoteText();
	let outer: Matrix[] = [];
	for (const [i, fn] of fnArray.entries()) {
		const name = names.get(fn);
		const args = (argsArray[i] ?? []) as never[];
		if (name === 'beginAnnotation') [id, note, outer] = [args[0]!, new NoteText(), []];
		// The page's own words are read in another way.
		if (!id) continue;
		switch (name) {
			case 'endAnnotation':
				// A gap beside a space is still one space.
				texts.set(id, note.text.normalize('NFKC').replace(/[^\S\n]+/g, ' '));
				id = '';
				break;
			case 'save': outer.push(note.place); break;
			case 'restore': case 'paintFormXObjectEnd': note.place = outer.pop() ?? note.place; break;
			case 'paintFormXObjectBegin':
				outer.push(note.place);
				if (args[0]) note.place = multiply(Array.from<number>(args[0]) as Matrix, note.place);
				break;
			case 'transform': note.place = multiply(args as unknown as Matrix, note.place); break;
			case 'beginText': note.startAt(IDENTITY); break;
			case 'setTextMatrix': note.startAt(Array.from<number>(args[0]!) as Matrix); break;
			case 'setFont': note.size = args[1]!; break;
			case 'setCharSpacing': note.spacing = args[0]!; break;
			case 'setLeading': note.leading = args[0]!; break;
			case 'setLeadingMoveText': note.leading = -args[1]!; note.move(args[0]!, args[1]!); break;
			case 'moveText': note.move(args[0]!, args[1]!); break;
			case 'nextLine': note.move(0, -note.leading); break;
			case 'showText': note.show(args[0]!); break;
		}
	}
	return texts;
}

/** Find PII on a page and return generous rectangles covering each match. */
export async function findPagePii(doc: PDFDocumentProxy, pageNumber: number, opts: PiiOptions, ops?: Record<string, number>): Promise<PdfRect[]> {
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
	// Form answers, comments, links and stamps aren't part of the page's text.
	const notes = (await page.getAnnotations({ intent: 'any' })) as Note[];
	const shown = notes.some((note) => note.hasAppearance) ? await noteTexts(page, ops ?? (await loadPdfjs()).OPS) : undefined;
	for (const note of notes) {
		const [x0, y0, x1, y1] = note.rect;
		const link = note.unsafeUrl ?? note.url ?? '';
		// Long numbers in web addresses aren't somebody's.
		const web = /^https?:/i.test(link);
		const texts = [note.fieldValue, note.defaultFieldValue, note.contentsObj?.str, note.richText?.str, note.titleObj?.str].flat();
		const found = [...texts.flatMap((text) => (typeof text === 'string' ? findPii(text, opts) : [])), ...findPii(link, web ? { ...opts, phones: false, ids: false } : opts)];
		// What it shows is mostly what it says, and counts once.
		const known = new Set(found.map(({ text }) => text));
		found.push(...findPii(shown?.get(note.id) ?? '', opts).filter(({ text }) => !known.has(text)));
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
