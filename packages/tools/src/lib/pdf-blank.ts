/**
 * Which pages of a PDF are blank. Shared by Split PDF (separator sheets) and Organize pages (removing them), so
 * both agree. A page counts as blank only when nothing is drawn on it, or when it's a scan of an empty sheet:
 * scanner specks, edge shadows and punch holes don't count, but a page number or a faint pencil note does.
 * Whatever can't be read for certain is not blank. Renders pages, so it runs on the page.
 */
import type { TFile } from '@tiffin/core';
import { drawings, type OpList } from './pdf-ops';
import { closePdfjs, loadPdfjs, openPdfjs, renderPage, type PDFDocumentProxy } from './pdfjs';
import { bytesOf, throwIfAborted } from './util';

/** `scans` also accepts scans of empty sheets; `strict` only pages with nothing on them at all. */
export type BlankCheck = 'scans' | 'strict';

export interface Pixels {
	/** RGBA. */
	data: ArrayLike<number>;
	width: number;
	height: number;
}

const luminance = (data: ArrayLike<number>, i: number) => 0.299 * data[i]! + 0.587 * data[i + 1]! + 0.114 * data[i + 2]!;

/** The lowest and highest value of each channel. */
function range({ data, width, height }: Pixels): { low: number[]; high: number[] } {
	const low = [255, 255, 255];
	const high = [0, 0, 0];
	for (let i = 0; i < width * height * 4; i += 4)
		for (let c = 0; c < 3; c++) {
			const v = data[i + c]!;
			if (v < low[c]!) low[c] = v;
			if (v > high[c]!) high[c] = v;
		}
	return { low, high };
}

/** '#rrggbb' when it's one colour from edge to edge. */
export function solidColour(image: Pixels): string | null {
	const { low, high } = range(image);
	return low.every((v, c) => high[c]! - v <= 4) ? `#${high.map((v) => v.toString(16).padStart(2, '0')).join('')}` : null;
}

/** One even, light colour from edge to edge: an empty page, or an empty page on cream paper. */
export function isEven(image: Pixels): boolean {
	const { low, high } = range(image);
	return low.every((v, c) => high[c]! - v <= 4) && luminance(low, 0) >= 215;
}

/** Darker than the paper around it by this much (of 255) is a mark. Print showing through from the back is fainter. */
const CONTRAST = 28;

/**
 * A scan of an empty sheet. `unit` is pixels per point (1 at 72 dpi); sizes below are in points, so about a
 * third of a millimetre each.
 */
export function isEmptySheet({ data, width, height }: Pixels, unit = 1): boolean {
	const count = width * height;
	const light = new Uint8Array(count);
	const histogram = new Uint32Array(256);
	for (let i = 0; i < count; i++) histogram[(light[i] = Math.round(luminance(data, i * 4)))]!++;
	const paper = percentile(histogram, count, 0.7);
	if (paper < 120) return false;

	// The paper's own brightness across the sheet: shadows near a spine or an edge fade in gradually.
	const block = Math.max(8, Math.round(32 * unit));
	const across = Math.ceil(width / block);
	const down = Math.ceil(height / block);
	const level = new Float32Array(across * down);
	const local = new Uint32Array(256);
	for (let by = 0; by < down; by++)
		for (let bx = 0; bx < across; bx++) {
			local.fill(0);
			let n = 0;
			for (let y = by * block; y < Math.min(height, (by + 1) * block); y++)
				for (let x = bx * block; x < Math.min(width, (bx + 1) * block); x++, n++) local[light[y * width + x]!]!++;
			level[by * across + bx] = Math.min(paper, percentile(local, n, 0.8));
		}
	if (hasDarkArea(level, across, down, paper)) return false;

	const ink = new Uint8Array(count);
	let marked = 0;
	for (let y = 0; y < height; y++) {
		const fy = Math.min(down - 1, Math.max(0, (y + 0.5) / block - 0.5));
		const y0 = Math.floor(fy);
		const y1 = Math.min(down - 1, y0 + 1);
		for (let x = 0; x < width; x++) {
			const fx = Math.min(across - 1, Math.max(0, (x + 0.5) / block - 0.5));
			const x0 = Math.floor(fx);
			const x1 = Math.min(across - 1, x0 + 1);
			const top = level[y0 * across + x0]! * (1 - fx + x0) + level[y0 * across + x1]! * (fx - x0);
			const bottom = level[y1 * across + x0]! * (1 - fx + x0) + level[y1 * across + x1]! * (fx - x0);
			if (light[y * width + x]! < top * (1 - fy + y0) + bottom * (fy - y0) - CONTRAST) {
				ink[y * width + x] = 1;
				marked++;
			}
		}
	}
	if (marked > count * 0.08) return false;
	return onlyScannerMarks(ink, width, height, unit);
}

function percentile(histogram: Uint32Array, count: number, share: number): number {
	let seen = 0;
	for (let v = 0; v < 256; v++) {
		seen += histogram[v]!;
		if (seen >= count * share) return v;
	}
	return 255;
}

/** A photo or a filled box: dark blocks that don't reach the edge, or too many of them to be a shadow. */
function hasDarkArea(level: Float32Array, across: number, down: number, paper: number): boolean {
	const dark = Array.from(level, (v) => v < paper - 40);
	const total = dark.filter(Boolean).length;
	if (!total) return false;
	if (total > level.length * 0.15) return true;
	const edge: number[] = [];
	for (let i = 0; i < dark.length; i++) {
		const x = i % across;
		const y = Math.floor(i / across);
		if (dark[i] && (x === 0 || y === 0 || x === across - 1 || y === down - 1)) edge.push(i);
	}
	let reached = 0;
	const seen = new Set(edge);
	for (let i = edge.pop(); i !== undefined; i = edge.pop()) {
		reached++;
		const x = i % across;
		for (const [j, ok] of [[i - 1, x > 0], [i + 1, x < across - 1], [i - across, i >= across], [i + across, i + across < dark.length]] as const)
			if (ok && dark[j] && !seen.has(j)) {
				seen.add(j);
				edge.push(j);
			}
	}
	return reached < total;
}

/** A filled circle: marked all over, and clear in the corners around it. */
function isDisc(ink: Uint8Array, width: number, x1: number, y1: number, x2: number, y2: number): boolean {
	const [rx, ry] = [(x2 - x1 + 1) / 2, (y2 - y1 + 1) / 2];
	let [inside, gaps, corners] = [0, 0, 0];
	for (let y = y1; y <= y2; y++)
		for (let x = x1; x <= x2; x++) {
			const distance = Math.hypot((x + 0.5 - x1) / rx - 1, (y + 0.5 - y1) / ry - 1);
			const marked = ink[y * width + x] !== 0;
			if (distance < 0.85) {
				inside++;
				if (!marked) gaps++;
			} else if (distance > 1.15 && marked) corners++;
		}
	return gaps <= inside * 0.08 && corners <= inside * 0.04;
}

/** True when every mark is a speck, a punch hole, a streak from the scanner's glass or part of a dark edge. */
function onlyScannerMarks(ink: Uint8Array, width: number, height: number, unit: number): boolean {
	const specks: { x: number; y: number; w: number; h: number }[] = [];
	const queue: number[] = [];
	let streaks = 0;
	let holes = 0;
	for (let start = 0; start < ink.length; start++) {
		if (ink[start] !== 1) continue;
		let x1 = width;
		let y1 = height;
		let x2 = 0;
		let y2 = 0;
		/** Distance from the nearest edge, as a share of the page, of the pixel furthest in. */
		let depth = 0;
		ink[start] = 2;
		queue.push(start);
		for (let i = queue.pop(); i !== undefined; i = queue.pop()) {
			const x = i % width;
			const y = (i - x) / width;
			if (x < x1) x1 = x;
			if (x > x2) x2 = x;
			if (y < y1) y1 = y;
			if (y > y2) y2 = y;
			depth = Math.max(depth, Math.min(x / width, (width - 1 - x) / width, y / height, (height - 1 - y) / height));
			for (let dy = -1; dy <= 1; dy++)
				for (let dx = -1; dx <= 1; dx++) {
					const nx = x + dx;
					const ny = y + dy;
					if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
					const j = ny * width + nx;
					if (ink[j] !== 1) continue;
					ink[j] = 2;
					queue.push(j);
				}
		}
		const w = (x2 - x1 + 1) / unit;
		const h = (y2 - y1 + 1) / unit;
		const touches = x1 <= 1 || y1 <= 1 || x2 >= width - 2 || y2 >= height - 2;
		if (touches && depth <= 0.06) continue;
		// Along the edge: bits and lines of the scanner's lid. A page number can be as close to it.
		if (depth <= 0.025 && ((w < 5 && h < 5) || Math.max(w, h) >= 4 * Math.min(w, h))) continue;
		if (w < 5 && h < 5) {
			specks.push({ x: x1 / unit, y: y1 / unit, w, h });
			if (specks.length > 60) return false;
			continue;
		}
		if ((w <= 3 && h >= (height / unit) * 0.9) || (h <= 3 && w >= (width / unit) * 0.9)) {
			if (++streaks > 3) return false;
			continue;
		}
		const cx = (x1 + x2) / 2 / width;
		const cy = (y1 + y2) / 2 / height;
		// 5 to 10 mm across. The digits of a page number can run together to something as large, but not as round.
		const round = Math.min(w, h) >= 13 && Math.max(w, h) <= 30 && Math.abs(w - h) <= 0.15 * Math.max(w, h) && isDisc(ink, width, x1, y1, x2, y2);
		if (round && Math.min(cx, 1 - cx, cy, 1 - cy) <= 0.12 && ++holes <= 8) continue;
		return false;
	}
	// Dust is scattered; specks side by side are very small print or a dotted line.
	return !specks.some((a) => {
		let row = 1;
		let last = a;
		for (;;) {
			const next = specks.find((b) => b !== last && b.x > last.x && b.x - (last.x + last.w) <= 6 && Math.abs(b.y + b.h / 2 - last.y - last.h / 2) <= 3);
			if (!next) return false;
			if (++row >= 4) return true;
			last = next;
		}
	});
}

/** Annotations that show nothing of their own on an otherwise empty page. */
const UNSEEN = new Set(['Link', 'Popup']);

async function isBlankPage(doc: PDFDocumentProxy, number: number, check: BlankCheck, signal: AbortSignal): Promise<boolean> {
	let list: OpList | undefined;
	const { page, canvas, ctx, base, viewport } = await renderPage(doc, number, 72, {
		signal,
		filter: (_, ops) => {
			list = ops;
			return true;
		}
	});
	try {
		const image = ctx.getImageData(0, 0, canvas.width, canvas.height);
		const lib = await loadPdfjs();
		const drawn = list ? drawings(list, lib.OPS as Record<string, number>, page.getViewport({ scale: 1 }).transform, base) : [];
		const pictures = drawn.filter((d) => d.kind === 'picture' || d.kind === 'mask');
		const covered = pictures.reduce((sum, d) => sum + d.area.w * d.area.h, 0);
		const scan = check === 'scans' && covered >= base.width * base.height * 0.5;
		if (!isEven(image) && !(scan && isEmptySheet(image, viewport.scale))) return false;
		// It looks empty. Make sure that isn't because something couldn't be drawn, or is white on white.
		if (drawn.some((d) => d.kind === 'text' && d.opacity! > 0)) return false;
		const missing = pictures.some(({ id }) => {
			if (!id) return false;
			const store = id.startsWith('g_') ? page.commonObjs : page.objs;
			return !store.has(id) || !store.get(id);
		});
		if (missing) return false;
		const annotations = (await page.getAnnotations()) as { subtype?: string }[];
		return annotations.every((a) => UNSEEN.has(a.subtype ?? ''));
	} finally {
		page.cleanup();
		canvas.width = canvas.height = 0;
	}
}

export interface FindBlank {
	check?: BlankCheck;
	password?: string;
	assetUrl: (path: string) => string;
	signal: AbortSignal;
	onpage?: (number: number, count: number) => void;
}

/** Zero-based indices of a PDF's blank pages. */
export async function findBlankPages(file: TFile, o: FindBlank): Promise<{ blank: number[]; count: number }> {
	const doc = await openPdfjs(await bytesOf(file), file.name, o.assetUrl, o.password, { signal: o.signal });
	try {
		const blank: number[] = [];
		for (let number = 1; number <= doc.numPages; number++) {
			throwIfAborted(o.signal);
			o.onpage?.(number, doc.numPages);
			if (await isBlankPage(doc, number, o.check ?? 'scans', o.signal)) blank.push(number - 1);
		}
		return { blank, count: doc.numPages };
	} finally {
		await closePdfjs(doc);
	}
}
