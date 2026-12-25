/**
 * Cutting a PDF into parts, with pdf-lib: where its bookmarks lead, a compact copy of some of its pages, and the
 * same document without some. Which pages belong together is planned in pdf-parts.ts.
 */
import {
	decodePDFRawStream,
	PDFArray,
	PDFDict,
	PDFDocument,
	PDFHexString,
	PDFName,
	PDFNull,
	PDFNumber,
	PDFObjectCopier,
	PDFPage,
	PDFPageLeaf,
	PDFRawStream,
	PDFRef,
	PDFStream,
	PDFString,
	type PDFObject
} from '@cantoo/pdf-lib';
import type { RunContext } from '@tiffin/core';
import { savePdf } from './pdf';
import { Scissors } from './pdf-apart';
import { span, type Bookmark } from './pdf-parts';

const n = PDFName.of;

/** Damaged optional structures (bookmarks, links) are skipped, never a reason to refuse the whole PDF. */
function attempt<T>(read: () => T): T | undefined {
	try {
		return read();
	} catch {
		return undefined;
	}
}

// ── Destinations ───────────────────────────────────────────────────────────

/** Where bookmarks and links lead, given directly or by name. */
class Destinations {
	private readonly index: Map<string, number>;
	private names?: Map<string, PDFObject>;

	constructor(private readonly doc: PDFDocument) {
		this.index = new Map(doc.getPages().map((page, i) => [page.ref.toString(), i]));
	}

	private named(): Map<string, PDFObject> {
		if (this.names) return this.names;
		const names = (this.names = new Map<string, PDFObject>());
		const seen = new Set<PDFDict>();
		const walk = (node: PDFDict, depth: number) => {
			if (seen.has(node) || depth > 32 || names.size > 100_000) return;
			seen.add(node);
			const entries = attempt(() => node.lookupMaybe(n('Names'), PDFArray));
			for (let i = 0; entries && i + 1 < entries.size(); i += 2) {
				const key = attempt(() => entries.lookup(i));
				const value = entries.get(i + 1);
				if (value && (key instanceof PDFString || key instanceof PDFHexString)) names.set(key.decodeText(), value);
			}
			const kids = attempt(() => node.lookupMaybe(n('Kids'), PDFArray));
			for (let i = 0; kids && i < kids.size(); i++) {
				const kid = attempt(() => kids.lookup(i));
				if (kid instanceof PDFDict) walk(kid, depth + 1);
			}
		};
		// PDF 1.1 kept them in a plain dictionary, later versions in a name tree.
		const old = attempt(() => this.doc.catalog.lookupMaybe(n('Dests'), PDFDict));
		for (const [key, value] of old?.entries() ?? []) names.set(key.decodeText(), value);
		const tree = attempt(() => this.doc.catalog.lookupMaybe(n('Names'), PDFDict)?.lookupMaybe(n('Dests'), PDFDict));
		if (tree) walk(tree, 0);
		return names;
	}

	/** The destination as [page, view…]. */
	explicit(target: PDFObject | undefined, depth = 0): PDFArray | undefined {
		const value = target instanceof PDFRef ? this.doc.context.lookup(target) : target;
		if (value instanceof PDFArray) return value;
		if (depth > 4) return undefined;
		if (value instanceof PDFDict) return this.explicit(value.get(n('D')), depth + 1);
		if (value instanceof PDFName || value instanceof PDFString || value instanceof PDFHexString) return this.explicit(this.named().get(value.decodeText()), depth + 1);
		return undefined;
	}

	/** What a bookmark or link opens in this document; undefined for web links and other files. */
	of(item: PDFDict): PDFArray | undefined {
		const direct = item.get(n('Dest'));
		if (direct) return this.explicit(direct);
		const action = attempt(() => item.lookup(n('A')));
		return action instanceof PDFDict && action.lookup(n('S')) === n('GoTo') ? this.explicit(action.get(n('D'))) : undefined;
	}

	page(item: PDFDict): number | undefined {
		const first = attempt(() => this.of(item)?.get(0));
		if (first instanceof PDFRef) return this.index.get(first.toString());
		// Some writers store the page's number instead of a reference to it.
		if (first instanceof PDFNumber && first.asNumber() < this.index.size) return Math.max(0, Math.floor(first.asNumber()));
		return undefined;
	}
}

// ── Bookmarks ──────────────────────────────────────────────────────────────

export interface TopBookmarks {
	/** In page order, one per page. */
	marks: Bookmark[];
	/** Set when a single bookmark holds all the others: its title. The marks are then the ones inside it. */
	inside?: string;
}

function outlineItems(parent: PDFDict): PDFDict[] {
	const items: PDFDict[] = [];
	const seen = new Set<PDFObject>();
	let item = attempt(() => parent.lookup(n('First')));
	while (item instanceof PDFDict && !seen.has(item) && items.length < 10_000) {
		seen.add(item);
		items.push(item);
		const current: PDFDict = item;
		item = attempt(() => current.lookup(n('Next')));
	}
	return items;
}

/** Top-level bookmarks that open a page of this PDF. A lone bookmark around all the others (the book's title) is looked inside. */
export function topBookmarks(doc: PDFDocument): TopBookmarks {
	const root = attempt(() => doc.catalog.lookup(n('Outlines')));
	if (!(root instanceof PDFDict)) return { marks: [] };
	const to = new Destinations(doc);
	// A bookmark that only groups others opens where the first of them does. Damaged ones lead in circles, so each is looked into once.
	const known = new Map<PDFDict, number | undefined>();
	const opens = (item: PDFDict, depth = 0): number | undefined => {
		if (known.has(item)) return known.get(item);
		known.set(item, undefined);
		let page = to.page(item);
		for (const below of page === undefined && depth < 50 ? outlineItems(item) : []) {
			page = opens(below, depth + 1);
			if (page !== undefined) break;
		}
		known.set(item, page);
		return page;
	};
	const read = (items: PDFDict[]) =>
		items.flatMap((item) => {
			const page = opens(item);
			if (page === undefined) return [];
			const text = attempt(() => item.lookup(n('Title')));
			const title = text instanceof PDFString || text instanceof PDFHexString ? (attempt(() => text.decodeText()) ?? '') : '';
			return [{ title: title.replace(/\s+/g, ' ').trim(), page }];
		});
	let items = outlineItems(root);
	let inside: string | undefined;
	for (let depth = 0; items.length === 1 && depth < 8; depth++) {
		const below = outlineItems(items[0]!);
		if (new Set(read(below).map((b) => b.page)).size < 2) break;
		inside = read(items)[0]?.title || inside;
		items = below;
	}
	const marks = new Map<number, Bookmark>();
	// Two bookmarks on one page can't start two files: the first one names it.
	for (const mark of read(items)) if (!marks.has(mark.page)) marks.set(mark.page, mark);
	return { marks: [...marks.values()].sort((a, b) => a.page - b.page), ...(inside ? { inside } : {}) };
}

// ── Copying pages ──────────────────────────────────────────────────────────

/** Resources that content streams refer to by name. */
const NAMED = ['XObject', 'Font', 'Pattern', 'Shading', 'ColorSpace', 'ExtGState', 'Properties'].map(n);
/** Colour spaces that apply without being named. */
const UNNAMED = new Set(['DefaultGray', 'DefaultRGB', 'DefaultCMYK'].map(n));

/** Every name in a page's content (more than its resources: harmless), or null when it can't be read. */
function contentNames(page: PDFPageLeaf): Set<PDFName> | null {
	const contents = page.Contents() as PDFObject | undefined;
	const streams = contents instanceof PDFArray ? span(0, contents.size()).map((i) => contents.lookup(i)) : contents ? [contents] : [];
	const names = new Set<PDFName>();
	for (const stream of streams) {
		if (!(stream instanceof PDFStream)) return null;
		const bytes = attempt(() => (stream instanceof PDFRawStream ? decodePDFRawStream(stream).decode() : stream.getContents()));
		if (!bytes) return null;
		for (const [, name] of new TextDecoder('latin1').decode(bytes).matchAll(/\/([^\s/<>[\](){}%\0]+)/g)) {
			// Bytes outside ASCII change in decoding, so such a name couldn't be told from an unused one.
			if (/[^\x21-\x7e]/.test(name!)) return null;
			names.add(PDFName.of(name!));
		}
	}
	return names;
}

/** Old forms, patterns and Type 3 fonts may draw with the page's resources instead of their own. */
function borrowsResources(resources: PDFDict, seen = new Set<PDFDict>()): boolean {
	if (seen.has(resources) || seen.size > 2000) return false;
	seen.add(resources);
	for (const group of ['XObject', 'Pattern', 'Font']) {
		const items = resources.lookup(n(group));
		if (!(items instanceof PDFDict)) continue;
		for (const key of items.keys()) {
			const item = items.lookup(key);
			const dict = item instanceof PDFStream ? item.dict : item;
			if (!(dict instanceof PDFDict)) continue;
			const draws = dict.lookup(n('Subtype')) === n('Form') || dict.lookup(n('PatternType')) instanceof PDFNumber || dict.lookup(n('Subtype')) === n('Type3');
			// Shading patterns draw nothing themselves.
			if (!draws || dict.has(n('Shading'))) continue;
			const own = dict.lookup(n('Resources'));
			if (!(own instanceof PDFDict) || borrowsResources(own, seen)) return true;
		}
	}
	return false;
}

/**
 * Copies pages into new PDFs. Unlike pdf-lib's copyPages:
 * - links between copied pages keep working, and links to pages left out are removed (copyPages would pull
 *   those pages in whole, so one page of contents could be as large as the document);
 * - a page takes only the fonts and pictures it uses, where the PDF lists one set for all of its pages.
 */
export class PageCopier {
	private readonly pages: PDFPage[];
	private readonly refs: Set<PDFRef>;
	private readonly nodes: (PDFPageLeaf | undefined)[] = [];
	private readonly shared = new Set<PDFDict>();
	private readonly scissors?: Scissors;

	/** Copies don't carry the form, so answers that readers were to draw are drawn first. For `gone`, see the constructor. */
	static async of(doc: PDFDocument, ctx: Pick<RunContext, 'assetUrl' | 'log'>, gone?: Iterable<number>): Promise<PageCopier> {
		if (doc.catalog.getAcroForm()) {
			const { drawAnswers } = await import('./pdf-edit');
			if (!(await drawAnswers(doc, ctx))) ctx.log('Some form answers can’t be drawn, so they’re missing from the new file. Print the original to PDF to keep them.');
		}
		return new PageCopier(doc, gone);
	}

	/** Nothing of the pages in `gone` comes along with the others, and a page that might bring something can't be copied. */
	constructor(
		private readonly src: PDFDocument,
		gone?: Iterable<number>
	) {
		this.pages = src.getPages();
		this.refs = new Set(this.pages.map((p) => p.ref));
		const seen = new Set<PDFDict>();
		let to: Destinations | undefined;
		for (const page of this.pages) {
			const resources = attempt(() => page.node.Resources());
			for (const dict of [resources, ...NAMED.map((key) => attempt(() => resources?.lookupMaybe(key, PDFDict)))]) {
				if (!dict) continue;
				if (seen.has(dict)) this.shared.add(dict);
				seen.add(dict);
			}
			// The names of destinations aren't copied along, so point links straight at their page.
			for (const link of links(page.node)) {
				const target = link.get(n('Dest')) ?? attempt(() => link.lookupMaybe(n('A'), PDFDict))?.get(n('D'));
				if (!target || (target instanceof PDFRef ? src.context.lookup(target) : target) instanceof PDFArray) continue;
				to ??= new Destinations(src);
				const direct = to.of(link);
				if (!direct) continue;
				link.set(n('Dest'), direct);
				link.delete(n('A'));
			}
		}
		if (gone) this.scissors = new Scissors(src, [...gone].map((i) => this.pages[i]!.node));
	}

	private node(index: number): PDFPageLeaf {
		const page = this.pages[index]!.node;
		const node = (this.nodes[index] ??= this.scissors ? this.scissors.cut(page) : (attempt(() => this.pruned(page)) ?? page));
		// Whoever wants pages apart asks canCopy() first.
		if (!node) throw new Error();
		return node;
	}

	canCopy(index: number): boolean {
		return !!attempt(() => this.node(index));
	}

	/** The page with only the resources its content names, when it shares them with other pages. */
	private pruned(page: PDFPageLeaf): PDFPageLeaf {
		const resources = page.Resources();
		const groups = NAMED.map((key) => [key, resources?.lookup(key)] as const).filter((g): g is [PDFName, PDFDict] => g[1] instanceof PDFDict);
		if (!resources || !(this.shared.has(resources) || groups.some(([, group]) => this.shared.has(group)))) return page;
		const used = contentNames(page);
		if (!used) return page;
		const { context } = this.src;
		const kept = resources.clone(context);
		for (const [key, group] of groups) {
			const next = context.obj({});
			for (const [name, item] of group.entries()) if (used.has(name) || UNNAMED.has(name)) next.set(name, item);
			kept.set(key, next);
		}
		if (borrowsResources(kept)) return page;
		const copy = page.clone();
		copy.set(n('Resources'), kept);
		return copy;
	}

	/** A new PDF of these pages, in this order. */
	async save(indices: number[]): Promise<Uint8Array> {
		return savePdf(await this.copy([...new Set(indices)].map((from) => ({ from }))));
	}

	/** The same, not saved yet. A blank page is left empty, and links to the page it's `from` lead there. */
	async copy(pages: readonly { from?: number; blank?: boolean }[]): Promise<PDFDocument> {
		const out = await PDFDocument.create({ updateMetadata: false });
		const copier = PDFObjectCopier.for(this.src.context, out.context);
		const copied = (copier as unknown as { traversedObjects: Map<PDFObject, PDFObject> }).traversedObjects;
		const places = pages.map(({ from, blank }) => {
			const empty = blank ? PDFPage.create(out) : undefined;
			return { from, empty, ref: empty?.ref ?? out.context.nextRef() };
		});
		for (const page of this.pages) copied.set(page.ref, PDFNull);
		for (const { from, ref } of places) if (from !== undefined) copied.set(this.pages[from]!.ref, ref);
		const nodes: PDFPageLeaf[] = [];
		for (const { from, empty, ref } of places) {
			if (empty || from === undefined) {
				out.addPage(empty);
				continue;
			}
			nodes.push(this.node(from));
			const node = copier.copy(this.node(from));
			out.context.assign(ref, node);
			dropDeadLinks(node);
			out.addPage(PDFPage.of(node, ref, out));
		}
		// Which layers are hidden belongs to the document, not to its pages.
		const all = this.src.catalog.get(n('OCProperties'));
		const layers = this.scissors ? this.scissors.layers(this.src.catalog.lookup(n('OCProperties')), nodes) : all;
		if (layers) out.catalog.set(n('OCProperties'), copier.copy(layers));
		return out;
	}

	/** Adds up roughly how large a file of the pages given so far would be. */
	estimate(): (index: number) => number {
		const seen = new Set<PDFObject>();
		let total = 1200;
		return (index) => {
			const queue: PDFObject[] = [this.node(index)];
			for (let object = queue.pop(); object; object = queue.pop()) {
				if (object instanceof PDFRef) {
					if (seen.has(object) || this.refs.has(object)) continue;
					seen.add(object);
					const value = this.src.context.lookup(object);
					if (!value) continue;
					// Everything but streams goes into compressed object streams.
					total += value instanceof PDFStream ? value.sizeInBytes() + 40 : value.sizeInBytes() * 0.4;
					queue.push(value);
				} else pushChildren(object, queue);
			}
			total += this.node(index).sizeInBytes() + 40;
			return total;
		};
	}
}

/** Arrays can hold more entries than a call takes arguments, so they're pushed one by one. */
function pushChildren(object: PDFObject, queue: PDFObject[]): void {
	if (object instanceof PDFArray) for (let i = 0; i < object.size(); i++) queue.push(object.get(i));
	else if (object instanceof PDFStream) pushChildren(object.dict, queue);
	else if (object instanceof PDFDict) for (const [key, value] of object.entries()) if (!(object instanceof PDFPageLeaf && key === n('Parent'))) queue.push(value);
}

function links(page: PDFPageLeaf): PDFDict[] {
	const annots = attempt(() => page.Annots());
	if (!annots) return [];
	return span(0, annots.size()).flatMap((i) => {
		const annot = attempt(() => annots.lookup(i));
		return annot instanceof PDFDict && annot.lookup(n('Subtype')) === n('Link') ? [annot] : [];
	});
}

function dropDeadLinks(page: PDFPageLeaf): void {
	const annots = attempt(() => page.Annots());
	for (let i = (annots?.size() ?? 0) - 1; i >= 0; i--) {
		const annot = attempt(() => annots!.lookup(i));
		if (!(annot instanceof PDFDict) || annot.lookup(n('Subtype')) !== n('Link')) continue;
		const action = annot.lookup(n('A'));
		const dest = annot.lookup(n('Dest')) ?? (action instanceof PDFDict ? action.lookup(n('D')) : undefined);
		if (dest instanceof PDFArray && dest.size() && dest.get(0) === PDFNull) annots!.remove(i);
	}
}

/**
 * Takes pages out of a document, keeping its bookmarks, form fields and properties, and drops everything only
 * those pages used: pdf-lib writes every object it holds, needed or not.
 */
export function removePages(doc: PDFDocument, indices: Iterable<number>): void {
	const gone = [...new Set(indices)].sort((a, b) => b - a);
	for (const i of gone) doc.removePage(i);
	// Page labels count from the document's start, so they'd be wrong for every page after a gap.
	doc.catalog.delete(n('PageLabels'));
	const { context } = doc;
	const { Root, Info, Encrypt, ID } = context.trailerInfo;
	const queue: PDFObject[] = [Root, Info, Encrypt, ID].filter((o) => o !== undefined);
	const seen = new Set<PDFObject>();
	for (let object = queue.pop(); object; object = queue.pop()) {
		if (seen.has(object)) continue;
		seen.add(object);
		if (object instanceof PDFRef) {
			const value = context.lookup(object);
			if (value) queue.push(value);
		} else pushChildren(object, queue);
	}
	for (const [ref] of context.enumerateIndirectObjects()) if (!seen.has(ref)) context.delete(ref);
}
