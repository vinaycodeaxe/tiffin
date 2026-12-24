/** Splitting a PDF, on paper: which pages go into which file, and what the files are called. Pure, no PDF library. */
import { parsePageRanges, renameFile } from '@tiffin/core';
import { graphemes } from './wrap';

export interface Bookmark {
	title: string;
	/** Zero-based. */
	page: number;
}

export interface PartPlan {
	/** Zero-based page indices, in order. */
	pages: number[];
	/** From a bookmark. */
	title?: string;
}

/** Whole numbers from `from` up to, not including, `to`. */
export const span = (from: number, to: number) => Array.from({ length: Math.max(0, to - from) }, (_, i) => from + i);

/** Each comma-separated range is a part of its own. */
export function rangeParts(ranges: string, count: number): PartPlan[] {
	return ranges
		.split(',')
		.map((s) => s.trim())
		.filter(Boolean)
		.map((s) => ({ pages: parsePageRanges(s, count) }))
		.filter((part) => part.pages.length);
}

export function everyParts(size: number, count: number): PartPlan[] {
	const step = Math.max(1, Math.floor(size));
	return Array.from({ length: Math.ceil(count / step) }, (_, i) => ({ pages: span(i * step, Math.min(count, (i + 1) * step)) }));
}

/** A part per bookmark; pages before the first one keep together. */
export function bookmarkParts(marks: Bookmark[], count: number): PartPlan[] {
	const starts = marks.filter((m) => m.page < count);
	if (!starts.length) return [];
	const parts: PartPlan[] = starts[0]!.page > 0 ? [{ pages: span(0, starts[0]!.page) }] : [];
	starts.forEach((mark, i) => parts.push({ pages: span(mark.page, starts[i + 1]?.page ?? count), title: mark.title }));
	return parts;
}

/**
 * Parts between separators: `run` or more blank pages in a row are left out and start a new part. Fewer are
 * kept where they are, such as the empty back of a sheet scanned on both sides.
 */
export function blankParts(blank: Iterable<number>, count: number, run = 1): { parts: PartPlan[]; separators: number[] } {
	const empty = new Set(blank);
	const parts: PartPlan[] = [];
	const separators: number[] = [];
	let pages: number[] = [];
	for (let i = 0; i < count; ) {
		let end = i;
		while (end < count && empty.has(end)) end++;
		if (end - i >= Math.max(1, run)) {
			separators.push(...span(i, end));
			if (pages.length) parts.push({ pages });
			pages = [];
			i = end;
		} else {
			// A short run of blanks and the page after it stay in this part.
			const next = Math.min(count, end + 1);
			pages.push(...span(i, next));
			i = next;
		}
	}
	if (pages.length) parts.push({ pages });
	return { parts, separators };
}

/** Pages no part holds, so nothing is left out without a word. */
export function leftOut(parts: PartPlan[], count: number): number[] {
	const used = new Set(parts.flatMap((p) => p.pages));
	return span(0, count).filter((i) => !used.has(i));
}

export interface Packed<T> {
	/** Pages [from, to). */
	from: number;
	to: number;
	file: T;
	/** A page that's over the limit all by itself. */
	over: boolean;
}

/**
 * Consecutive pages in as few files as possible, none over `limit` bytes unless a single page already is.
 * `estimate` adds up roughly how large a file gets; `make` writes the real one, which decides.
 */
export async function packPages<T extends { length: number }>(
	count: number,
	limit: number,
	estimate: () => (page: number) => number,
	make: (from: number, to: number) => Promise<T>
): Promise<Packed<T>[]> {
	const out: Packed<T>[] = [];
	for (let from = 0; from < count; ) {
		const add = estimate();
		add(from);
		let to = from + 1;
		while (to < count && add(to) <= limit) to++;
		let file = await make(from, to);
		/** Fewest pages known not to fit. */
		let tooMany = Infinity;
		while (file.length > limit && to > from + 1) {
			tooMany = to;
			const share = Math.floor((to - from) * (limit / file.length));
			to = from + Math.min(to - from - 1, Math.max(1, share));
			file = await make(from, to);
		}
		// The estimate can be high too: take as many more pages as should fit, then close in on the most that do.
		while (file.length <= limit && to < count && to + 1 < tooMany) {
			const most = Math.min(count, tooMany - 1) - to;
			const guess = Math.floor(((limit - file.length) * (to - from)) / file.length);
			const step = Math.max(1, Math.min(most, tooMany === Infinity ? guess : most >> 1));
			const next = await make(from, to + step);
			if (next.length > limit) tooMany = to + step;
			else {
				file = next;
				to += step;
			}
		}
		out.push({ from, to, file, over: file.length > limit });
		from = to;
	}
	return out;
}

// ── Names ──────────────────────────────────────────────────────────────────

/** A bookmark's title as part of a file name that every system accepts. */
export function fileTitle(title: string): string {
	const clean = title
		.normalize('NFC')
		.replace(/[\p{Cc}\u200e\u200f\u202a-\u202e\u2066-\u2069]/gu, ' ')
		.replace(/[\\/:*?"<>|]+/g, '-')
		.replace(/\s+/g, ' ')
		.trim();
	return graphemes(clean).slice(0, 60).join('').replace(/^[\s.-]+|[\s.-]+$/g, '');
}

/** "p4" or "p4-9", as Organize pages names its parts; the first and last page of a list with gaps. */
const pageLabel = (pages: number[]) => (pages.length === 1 ? `p${pages[0]! + 1}` : `p${pages[0]! + 1}-${pages.at(-1)! + 1}`);

export function partName(name: string, part: PartPlan, index: number, count: number, style: 'pages' | 'number'): string {
	const number = String(index + 1).padStart(String(count).length, '0');
	const title = part.title === undefined ? '' : fileTitle(part.title);
	const suffix = title ? `${number}-${title}` : style === 'pages' ? pageLabel(part.pages) : `part-${number}`;
	return renameFile(name, { suffix, ext: 'pdf' });
}
