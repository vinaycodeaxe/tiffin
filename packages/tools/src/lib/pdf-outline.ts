/**
 * Reads, edits and writes a PDF's bookmarks. Items are kept as they were found, so a renamed or moved bookmark
 * still leads to exactly the same place, and keeps its colour and style.
 */
import { PDFArray, PDFDict, PDFHexString, PDFName, PDFNumber, PDFString, type PDFDocument, type PDFObject, PDFRef } from '@cantoo/pdf-lib';
import { phrase, ToolError, type TFile } from '@tiffin/core';
import { loadUnlockedPdf, PDF_MIME, savePdf } from './pdf';
import { displayToPdf, visiblePage } from './pdf-edit';
import { textRuns, type PageText } from './pdf-form';
import type { ReviewPdf } from './pdf-review';
import { flattenSignatures } from './pdf-signatures';
import { bytesOf, makeFile, throwIfAborted, u8Part } from './util';

const n = PDFName.of;

export const BOOKMARK_LIMIT = 5000;
const DEEPEST = 32;

export interface Bookmark {
	id: string;
	title: string;
	/** 0 for the outermost level. Each item belongs to the nearest one above it with a lower number. */
	depth: number;
	/** From 0. Null when it doesn't lead to a page of this file. */
	page: number | null;
	/** What it does instead: opens a web address, does something else, or nothing at all. */
	kind: 'page' | 'web' | 'action' | 'none';
	/** The web address. */
	detail?: string;
	/** Whether readers show the items inside it to begin with. */
	open: boolean;
	source?: { dict: PDFDict; ref?: PDFRef; title: string; page: number | null };
}

// ── Reading ────────────────────────────────────────────────────────────────

const isText = (item: unknown): item is PDFString | PDFHexString => item instanceof PDFString || item instanceof PDFHexString;
const bytesKey = (bytes: Uint8Array) => {
	let key = '';
	for (const byte of bytes) key += String.fromCharCode(byte);
	return key;
};

/** Places a PDF gives a name to. Both the old list and the newer tree can be there. */
function namedPlaces(doc: PDFDocument): (name: PDFObject) => PDFObject | undefined {
	let places: Map<string, PDFObject | undefined> | undefined;
	const read = () => {
		const found = new Map<string, PDFObject | undefined>();
		const list = doc.catalog.lookup(n('Dests'));
		if (list instanceof PDFDict) for (const [name] of list.entries()) found.set(name.decodeText(), list.lookup(name));
		const names = doc.catalog.lookup(n('Names'));
		const seen = new Set<PDFObject>();
		const visit = (node: PDFObject | undefined, depth: number) => {
			if (!(node instanceof PDFDict) || seen.has(node) || depth > 40) return;
			seen.add(node);
			const pairs = node.lookup(n('Names'));
			if (pairs instanceof PDFArray)
				for (let i = 0; i + 1 < pairs.size(); i += 2) {
					const key = pairs.lookup(i);
					if (isText(key)) found.set(bytesKey(key.asBytes()), pairs.lookup(i + 1));
				}
			const kids = node.lookup(n('Kids'));
			if (kids instanceof PDFArray) for (let i = 0; i < kids.size(); i++) visit(kids.lookup(i), depth + 1);
		};
		if (names instanceof PDFDict) visit(names.lookup(n('Dests')), 0);
		return found;
	};
	return (name) => (places ??= read()).get(name instanceof PDFName ? name.decodeText() : isText(name) ? bytesKey(name.asBytes()) : '');
}

export interface Outline {
	list: Bookmark[];
	/** Items that couldn't be read. */
	lost: number;
	/** Items beyond the limit. Saving would delete them. */
	over: number;
	/** The PDF opens with its bookmarks showing. */
	shown: boolean;
}

export function readBookmarks(doc: PDFDocument): Outline {
	const list: Bookmark[] = [];
	let lost = 0;
	let over = 0;
	const pages = new Map(doc.getPages().map((page, i) => [page.ref.toString(), i]));
	const named = namedPlaces(doc);
	const pageOf = (place: PDFObject | undefined): number | null => {
		let target = place instanceof PDFName || isText(place) ? named(place) : place;
		if (target instanceof PDFDict) target = target.lookup(n('D'));
		if (!(target instanceof PDFArray) || !target.size()) return null;
		const page = target.get(0);
		if (page instanceof PDFRef) return pages.get(page.toString()) ?? null;
		return page instanceof PDFNumber && pages.size > page.asNumber() && page.asNumber() >= 0 ? page.asNumber() : null;
	};
	const seen = new Set<PDFDict>();
	const visit = (parent: PDFDict, depth: number) => {
		let ref = parent.get(n('First'));
		for (let item = parent.lookup(n('First')); item !== undefined; ) {
			if (!(item instanceof PDFDict) || seen.has(item)) {
				lost++;
				return;
			}
			seen.add(item);
			if (list.length >= BOOKMARK_LIMIT) {
				over++;
				if (depth + 1 < DEEPEST) visit(item, depth + 1);
				ref = item.get(n('Next'));
				item = item.lookup(n('Next'));
				continue;
			}
			const label = item.lookup(n('Title'));
			const title = isText(label) ? label.decodeText() : '';
			const action = item.lookup(n('A'));
			const does = action instanceof PDFDict ? action.lookup(n('S')) : undefined;
			const place = item.lookup(n('Dest')) ?? (action instanceof PDFDict && does === n('GoTo') ? action.lookup(n('D')) : undefined);
			const page = pageOf(place);
			const address = action instanceof PDFDict && does === n('URI') ? action.lookup(n('URI')) : undefined;
			const count = item.lookup(n('Count'));
			list.push({
				id: `old-${list.length}`,
				title, depth, page,
				kind: page !== null ? 'page' : isText(address) ? 'web' : does && does !== n('GoTo') ? 'action' : 'none',
				...(isText(address) ? { detail: address.decodeText() } : {}),
				open: count instanceof PDFNumber && count.asNumber() > 0,
				source: { dict: item, ref: ref instanceof PDFRef ? ref : undefined, title, page }
			});
			if (depth + 1 < DEEPEST) visit(item, depth + 1);
			else if (item.has(n('First'))) lost++;
			ref = item.get(n('Next'));
			item = item.lookup(n('Next'));
		}
	};
	const root = doc.catalog.lookup(n('Outlines'));
	if (root instanceof PDFDict) visit(root, 0);
	return { list, lost, over, shown: doc.catalog.lookup(n('PageMode')) === n('UseOutlines') };
}

// ── Editing ────────────────────────────────────────────────────────────────
// The list is in reading order, so an item and everything inside it are always next to each other.

/** Just past the last item inside this one. */
export function branchEnd(list: readonly Pick<Bookmark, 'depth'>[], at: number): number {
	let end = at + 1;
	while (end < list.length && list[end]!.depth > list[at]!.depth) end++;
	return end;
}

/** The previous item on the same level inside the same parent, or -1. */
export function siblingBefore(list: readonly Bookmark[], at: number): number {
	for (let i = at - 1; i >= 0 && list[i]!.depth >= list[at]!.depth; i--) if (list[i]!.depth === list[at]!.depth) return i;
	return -1;
}

export function parentOf(list: readonly Bookmark[], at: number): number {
	for (let i = at - 1; i >= 0; i--) if (list[i]!.depth < list[at]!.depth) return i;
	return -1;
}

const deeper = (items: Bookmark[], by: number) => items.map((item) => ({ ...item, depth: item.depth + by }));

/** Changes places with its neighbour on the same level, along with everything inside. Null when there is none. */
export function moveBookmark(list: Bookmark[], at: number, by: -1 | 1): Bookmark[] | null {
	const end = branchEnd(list, at);
	if (by < 0) {
		const before = siblingBefore(list, at);
		return before < 0 ? null : [...list.slice(0, before), ...list.slice(at, end), ...list.slice(before, at), ...list.slice(end)];
	}
	if (end >= list.length || list[end]!.depth !== list[at]!.depth) return null;
	const after = branchEnd(list, end);
	return [...list.slice(0, at), ...list.slice(end, after), ...list.slice(at, end), ...list.slice(after)];
}

/** Goes inside the item before it. */
export function indentBookmark(list: Bookmark[], at: number): Bookmark[] | null {
	const into = siblingBefore(list, at);
	const end = branchEnd(list, at);
	if (into < 0 || Math.max(...list.slice(at, end).map((item) => item.depth)) + 1 >= DEEPEST) return null;
	return [...list.slice(0, into), { ...list[into]!, open: true }, ...list.slice(into + 1, at), ...deeper(list.slice(at, end), 1), ...list.slice(end)];
}

/** Comes out of its parent and follows it. */
export function outdentBookmark(list: Bookmark[], at: number): Bookmark[] | null {
	const parent = parentOf(list, at);
	if (parent < 0) return null;
	const end = branchEnd(list, at);
	const after = branchEnd(list, parent);
	return [...list.slice(0, at), ...list.slice(end, after), ...deeper(list.slice(at, end), -1), ...list.slice(after)];
}

export const removeBookmark = (list: Bookmark[], at: number): Bookmark[] => [...list.slice(0, at), ...list.slice(branchEnd(list, at))];

/** By page within each level. Items without a page stay behind the one they followed. */
export function sortBookmarks(list: Bookmark[]): Bookmark[] {
	const sort = (from: number, to: number): Bookmark[] => {
		const branches: { page: number; items: Bookmark[] }[] = [];
		for (let at = from, page = -1; at < to; at = branchEnd(list, at)) {
			page = list[at]!.page ?? page;
			branches.push({ page, items: [list[at]!, ...sort(at + 1, branchEnd(list, at))] });
		}
		return branches.sort((a, b) => a.page - b.page).flatMap(({ items }) => items);
	};
	return sort(0, list.length);
}

// ── As text ────────────────────────────────────────────────────────────────

export function bookmarksText(list: readonly Bookmark[]): string {
	return list.map(({ title, depth, page }) => `${'\t'.repeat(depth)}${title.replace(/\s+/g, ' ')}${page === null ? '' : `\t${page + 1}`}`).join('\n');
}

export interface PastedLine {
	title: string;
	depth: number;
	/** From 0, or null when no line so far had a number. */
	page: number | null;
	/** The number points outside the document. */
	outside: boolean;
}

/**
 * One bookmark a line, indented to go inside the line above, with its page number at the end after a tab, dots
 * or two spaces. A single space isn't enough: "Chapter 1" would lead to page 1. Lines without a number go to
 * the same page as the line before. `first` is the page of the file that is numbered 1 on paper.
 */
export function parseBookmarks(text: string, pageCount: number, first = 1): PastedLine[] {
	const indents: number[] = [];
	let last: number | null = null;
	const out: PastedLine[] = [];
	for (const raw of text.replace(/\r\n?/g, '\n').split('\n')) {
		if (!raw.trim() || out.length >= BOOKMARK_LIMIT) continue;
		// Longer lines aren't bookmarks, and a title has at most 500 letters.
		const [, space = '', rest = ''] = /^([\s]*)(?:[-*•–]\s+)?(.*)$/.exec(raw.slice(0, 2000))!;
		const width = [...space].reduce((sum, c) => sum + (c === '\t' ? 4 : 1), 0);
		while (indents.length && indents.at(-1)! >= width) indents.pop();
		const depth = Math.min(indents.length, DEEPEST - 1);
		indents.push(width);
		const numbered = /^(.*?)(?:\t+|\s*(?:[.…·_]\s*){2,}|\s{2,}|\s*[|;]\s*|\s+(?:p\.?|pp\.?|page)\s*)(\d{1,6})\s*$/i.exec(rest);
		const title = (numbered ? numbered[1]! : rest).replace(/[\s.…·_|;]+$/, (end) => (/^[.…]$/.test(end) ? end : '')).trim();
		if (!title) continue;
		let outside = false;
		if (numbered) {
			const page = Number(numbered[2]) + first - 2;
			outside = page < 0 || page >= pageCount;
			if (!outside) last = page;
		}
		out.push({ title: title.slice(0, 500), depth, page: outside ? null : last, outside });
	}
	return out;
}

/** Large, short lines that aren't repeated on every page: most likely the headings. */
export function headingsIn(pages: PageText[][]): PastedLine[] {
	const lines = pages.map((pieces) => textRuns(pieces));
	const weights = new Map<number, number>();
	const repeats = new Map<string, number>();
	const size = (run: PageText) => Math.round(run.h * 2) / 2;
	for (const page of lines) {
		for (const run of page) weights.set(size(run), (weights.get(size(run)) ?? 0) + run.text.length);
		for (const text of new Set(page.map((run) => run.text.trim()))) repeats.set(text, (repeats.get(text) ?? 0) + 1);
	}
	const [body = 0] = [...weights].sort((a, b) => b[1] - a[1])[0] ?? [];
	const large = lines.map((page) => page.filter((run) => size(run) >= body * 1.15 && run.text.trim().length > 1 && run.text.length <= 140 && /\p{L}/u.test(run.text) && repeats.get(run.text.trim())! <= Math.max(2, pages.length * 0.2)));
	// The three largest sizes that are used more than once, or all of them in a short document.
	const uses = new Map<number, number>();
	for (const page of large) for (const run of page) uses.set(size(run), (uses.get(size(run)) ?? 0) + 1);
	const levels = [...uses.keys()].sort((a, b) => b - a).slice(0, 3);
	const out: PastedLine[] = [];
	for (const [page, runs] of large.entries()) {
		let before: PageText | undefined;
		for (const run of runs) {
			const level = levels.indexOf(size(run));
			if (level < 0) continue;
			const title = run.text.replace(/\s+/g, ' ').trim();
			// A heading that wraps is two lines of the same size right below each other.
			if (before && size(before) === size(run) && run.y - before.y - before.h < run.h * 0.8 && Math.abs(run.x - before.x) < run.h * 2) out.at(-1)!.title += ` ${title}`;
			else out.push({ title, depth: Math.min(level, (out.at(-1)?.depth ?? -1) + 1), page, outside: false });
			before = run;
			if (out.length >= BOOKMARK_LIMIT) return out;
		}
	}
	return out;
}

// ── Writing ────────────────────────────────────────────────────────────────

const LINKS = ['Parent', 'Prev', 'Next', 'First', 'Last', 'Count'].map(n);

/** The top left corner of a page as it is shown, at whatever zoom the reader uses. */
function topOf(doc: PDFDocument, index: number): PDFArray {
	const page = doc.getPage(index);
	const { x, y } = displayToPdf(visiblePage(page, index).geometry, 0, 0);
	return doc.context.obj([page.ref, 'XYZ', x, y, null]);
}

export function writeBookmarks(doc: PDFDocument, list: readonly Bookmark[], show: boolean): void {
	const { context, catalog } = doc;
	if (list.length > BOOKMARK_LIMIT) throw new ToolError(phrase('A PDF can have up to {count} bookmarks here.', { count: BOOKMARK_LIMIT }));
	// Titles that were deleted or changed shouldn't stay behind in the file.
	const before = readBookmarks(doc).list;
	const old = catalog.get(n('Outlines'));
	const kept = new Map(before.map((item) => [item.id, item.source!]));
	if (old instanceof PDFRef) context.delete(old);
	for (const { ref } of kept.values()) if (ref) context.delete(ref);

	if (catalog.lookup(n('PageMode')) === n('UseOutlines')) catalog.delete(n('PageMode'));
	if (!list.length) {
		catalog.delete(n('Outlines'));
		return;
	}
	const root = context.obj({ Type: 'Outlines' });
	const rootRef = context.register(root);
	const refs = list.map(() => context.nextRef());
	/** Links the items on one level and returns how many are visible when everything open is open. */
	const level = (from: number, to: number, parent: PDFDict, parentRef: PDFRef): number => {
		let visible = 0;
		let previous: { dict: PDFDict; ref: PDFRef } | undefined;
		for (let at = from; at < to; at = branchEnd(list, at)) {
			const item = list[at]!;
			const ref = refs[at]!;
			const source = item.source && kept.get(item.id);
			const dict = PDFDict.fromMapWithContext(new Map(source?.dict.entries()), context);
			for (const key of LINKS) dict.delete(key);
			if (!source || item.title !== source.title) dict.set(n('Title'), PDFHexString.fromText(item.title));
			if (item.page !== null && (!source || item.page !== source.page)) {
				dict.delete(n('A'));
				dict.delete(n('SE'));
				dict.set(n('Dest'), topOf(doc, item.page));
			}
			dict.set(n('Parent'), parentRef);
			if (previous) {
				dict.set(n('Prev'), previous.ref);
				previous.dict.set(n('Next'), ref);
			} else parent.set(n('First'), ref);
			parent.set(n('Last'), ref);
			const end = branchEnd(list, at);
			visible++;
			if (end > at + 1) {
				const inside = level(at + 1, end, dict, ref);
				dict.set(n('Count'), PDFNumber.of(item.open ? inside : -inside));
				if (item.open) visible += inside;
			}
			context.assign(ref, dict);
			previous = { dict, ref };
		}
		return visible;
	};
	root.set(n('Count'), PDFNumber.of(level(0, list.length, root, rootRef)));
	catalog.set(n('Outlines'), rootRef);
	if (show) catalog.set(n('PageMode'), n('UseOutlines'));
}

/** Titles can't be empty, and no item may skip a level. */
export function settleBookmarks(list: readonly Bookmark[], untitled: string): Bookmark[] {
	let depth = -1;
	return list.map((item) => {
		depth = Math.min(item.depth, depth + 1);
		return { ...item, depth, title: item.title.trim() || untitled };
	});
}

/** Writes to a fresh copy, then reads the result again to make sure every bookmark is there and leads where it should. */
export async function saveBookmarks(pdf: ReviewPdf, list: readonly Bookmark[], show: boolean, name: string, signal: AbortSignal): Promise<TFile> {
	const doc = await loadUnlockedPdf(await bytesOf(pdf.file), pdf.file.name);
	throwIfAborted(signal);
	await flattenSignatures(doc);
	const pages = doc.getPageCount();
	writeBookmarks(doc, list, show);
	const bytes = await savePdf(doc);
	throwIfAborted(signal);
	const reopened = await loadUnlockedPdf(bytes, name);
	const again = readBookmarks(reopened);
	const same = again.list.length === list.length && again.list.every((item, i) => item.title === list[i]!.title && item.depth === list[i]!.depth && item.page === list[i]!.page);
	if (!same || again.lost || reopened.getPageCount() !== pages) throw new ToolError('The saved PDF didn’t match the bookmarks here, so it wasn’t kept.', 'Save it again in the app that made it, then try that copy.');
	return makeFile(name, PDF_MIME, u8Part(bytes));
}
