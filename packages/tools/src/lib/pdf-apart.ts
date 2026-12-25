/**
 * Cutting a page loose from the rest of its PDF, so that a copy of it can't bring along anything of another page. Pages
 * are tied together in many ways: one set of resources for all of them, links, form fields with what was typed on the
 * others, article threads, tags with the text of the whole document. So this keeps what a page needs to look the same,
 * and nothing else.
 */
import {
	decodePDFRawStream,
	PDFArray,
	PDFCatalog,
	PDFDict,
	PDFFlateStream,
	PDFInvalidObject,
	PDFName,
	PDFNull,
	PDFNumber,
	PDFPageLeaf,
	PDFPageTree,
	PDFRawStream,
	PDFRef,
	PDFStream,
	type PDFDocument,
	type PDFObject
} from '@cantoo/pdf-lib';
import { strFromU8 } from 'fflate';
import { hasSealedObjects, reachable } from './pdf';

const n = PDFName.of;
const names = (text: string) => new Set(text.split(' ').map(n));

/** What a page's look depends on, besides its content, resources and notes. */
const PAGE = names('Type MediaBox CropBox BleedBox TrimBox ArtBox Rotate UserUnit Contents Group Dur Trans');
const NOTE = names(
	'Type Subtype Rect Contents NM M F AP AS Border C CA ca BM BS BE IC RC DA DS Q QuadPoints Vertices L LE LL LLE LLO CL RD RT IT Cap CO CP InkList Path Name Open State StateModel Subj T H MK FT Ff V DV Opt MaxLen TI I OC FS Lang'
);
/** Notes refer to others on the same page: a reply to a comment, and a comment to the window it opens in. */
const BESIDE = ['Popup', 'IRT', 'Parent'].map(n);
const DRAWN = names('Type Subtype Name FormType BBox Matrix Group OC PatternType PaintType TilingType XStep YStep Resources Length Filter DecodeParms');

/** Resources that content refers to by name. */
const GROUPS = ['XObject', 'Font', 'Pattern', 'Shading', 'ColorSpace', 'ExtGState', 'Properties'].map(n);
/** Colour spaces that apply without being named. */
const UNNAMED = names('DefaultGray DefaultRGB DefaultCMYK');

class Tied extends Error {}

/** Something that draws with content of its own: a form, a pattern or a font whose letters are drawings. */
interface Drawing {
	dict: PDFDict;
	contents: (PDFObject | undefined)[];
}

function drawing(item: PDFObject | undefined): Drawing | undefined {
	if (item instanceof PDFInvalidObject) throw new Tied();
	if (item instanceof PDFStream) {
		const draws = item.dict.lookup(n('Subtype')) === n('Form') || (item.dict.lookup(n('PatternType')) as PDFNumber | undefined)?.asNumber() === 1;
		return draws ? { dict: item.dict, contents: [item] } : undefined;
	}
	if (!(item instanceof PDFDict)) return undefined;
	// A transparency setting can have a form as its mask.
	const mask = item.lookup(n('SMask'));
	if (mask instanceof PDFDict) return drawing(mask.lookup(n('G')));
	const letters = item.lookup(n('CharProcs'));
	return letters instanceof PDFDict ? { dict: item, contents: letters.keys().map((key) => letters.lookup(key)) } : undefined;
}

export class Scissors {
	private readonly pages: ReadonlySet<PDFRef>;
	private readonly sealed: boolean;
	private readonly trimmed = new Set<PDFDict>();
	private readonly read = new Map<PDFObject, Set<PDFName>>();

	constructor(doc: PDFDocument) {
		this.pages = new Set(doc.getPages().map((page) => page.ref));
		this.sealed = hasSealedObjects(doc);
	}

	/** Every name in some content, more than its resources: harmless. */
	private namesIn(content: PDFObject): Set<PDFName> {
		let found = this.read.get(content);
		if (!found) {
			const bytes = content instanceof PDFRawStream ? decodePDFRawStream(content).decode() : content instanceof PDFFlateStream ? content.getUnencodedContents() : undefined;
			if (!bytes) throw new Tied();
			found = new Set([...strFromU8(bytes, true).matchAll(/\/([^\0\t\n\f\r /%()<>[\]{}]+)/g)].map(([, name]) => n(name!.replace(/#([\da-f]{2})/gi, (_, hex: string) => String.fromCharCode(parseInt(hex, 16))))));
			this.read.set(content, found);
		}
		return found;
	}

	/** Resources with only what the content names. */
	private trim(resources: PDFDict, contents: (PDFObject | undefined)[]): PDFDict {
		const { context } = resources;
		const groups = GROUPS.flatMap((key) => {
			const group = resources.lookup(key);
			if (group && !(group instanceof PDFDict)) throw new Tied();
			return group ? [{ key, group, kept: context.obj({}) as PDFDict }] : [];
		});
		const used = new Set<PDFName>();
		const queue = contents.filter((content) => content !== undefined);
		for (let content = queue.pop(); content; content = queue.pop())
			for (const name of this.namesIn(content)) {
				if (used.has(name)) continue;
				used.add(name);
				for (const { group, kept } of groups) {
					if (!group.has(name)) continue;
					kept.set(name, group.get(name)!);
					const inner = drawing(group.lookup(name));
					if (!inner) continue;
					if (inner.dict.has(n('Resources'))) this.tidy(inner);
					// One without resources of its own draws with these.
					else for (const more of inner.contents) if (more) queue.push(more);
				}
			}
		const all = context.obj({}) as PDFDict;
		const procedures = resources.get(n('ProcSet'));
		if (procedures) all.set(n('ProcSet'), procedures);
		for (const { key, group, kept } of groups) {
			for (const name of UNNAMED) if (group.has(name)) kept.set(name, group.get(name)!);
			all.set(key, kept);
		}
		return all;
	}

	private tidy({ dict, contents }: Drawing): void {
		if (this.trimmed.has(dict)) return;
		this.trimmed.add(dict);
		if (!dict.has(n('CharProcs'))) for (const key of dict.keys()) if (!DRAWN.has(key)) dict.delete(key);
		if (!dict.has(n('Resources'))) return;
		const resources = dict.lookup(n('Resources'));
		if (!(resources instanceof PDFDict)) throw new Tied();
		dict.set(n('Resources'), this.trim(resources, contents));
	}

	/** The looks of a note: a form, or one for each of its states. */
	private looks(item: PDFObject | undefined): void {
		const form = drawing(item);
		if (form) this.tidy(form);
		else if (item instanceof PDFDict) for (const key of item.keys()) this.looks(item.lookup(key));
	}

	private notes(page: PDFPageLeaf): { list: PDFArray; links: [PDFDict, PDFArray][] } {
		const { context } = page;
		const list = context.obj([]) as PDFArray;
		const links: [PDFDict, PDFArray][] = [];
		const all = page.Annots();
		const copies = new Map<PDFDict, { copy: PDFDict; ref: PDFRef }>();
		for (let i = 0; all && i < all.size(); i++) {
			const note = all.lookup(i);
			if (!(note instanceof PDFDict) || copies.has(note)) continue;
			const copy = context.obj({}) as PDFDict;
			for (const [key, value] of note.entries()) if (NOTE.has(key)) copy.set(key, value);
			// A signature's value leads to all that it signs.
			for (const key of ['V', 'DV'].map(n)) if (copy.lookup(key) instanceof PDFDict) copy.delete(key);
			this.looks(copy.lookup(n('AP')));
			const icons = copy.lookup(n('MK'));
			if (icons instanceof PDFDict) for (const key of ['I', 'RI', 'IX'].map(n)) this.looks(icons.lookup(key));
			const action = note.lookup(n('A'));
			const kind = action instanceof PDFDict ? action.lookup(n('S')) : undefined;
			if (action instanceof PDFDict && kind === n('URI')) copy.set(n('A'), context.obj({ S: 'URI', URI: action.lookup(n('URI')) ?? PDFNull }));
			const target = note.lookup(n('Dest')) ?? (action instanceof PDFDict && kind === n('GoTo') ? action.lookup(n('D')) : undefined);
			const first = target instanceof PDFArray ? target.get(0) : undefined;
			if (target instanceof PDFArray && first instanceof PDFRef && this.pages.has(first)) {
				const view = target.asArray().slice(1).filter((part) => part instanceof PDFName || part instanceof PDFNumber || part === PDFNull);
				links.push([copy, context.obj([first, ...view]) as PDFArray]);
			}
			const ref = context.register(copy);
			copies.set(note, { copy, ref });
			list.push(ref);
		}
		for (const [note, { copy }] of copies)
			for (const key of BESIDE) {
				const other = copies.get(note.lookup(key) as PDFDict);
				if (other) copy.set(key, other.ref);
			}
		return { list, links };
	}

	/** A copy of the page that shares nothing with the others, or nothing if that can't be told for sure. */
	cut(page: PDFPageLeaf): PDFPageLeaf | undefined {
		if (this.sealed) return undefined;
		try {
			const { context } = page;
			const copy = page.clone();
			for (const key of ['MediaBox', 'CropBox', 'Rotate'].map(n)) {
				const value = page.getInheritableAttribute(key);
				if (value) copy.set(key, value);
			}
			for (const key of copy.keys()) if (!PAGE.has(key)) copy.delete(key);
			const content = page.Contents() as PDFObject | undefined;
			const contents = content instanceof PDFArray ? content.asArray().map((_, i) => content.lookup(i)) : [content];
			copy.set(n('Resources'), this.trim(page.Resources() ?? (context.obj({}) as PDFDict), contents));
			const { list, links } = this.notes(page);
			copy.set(n('Annots'), list);
			for (const ref of reachable(context, [copy])) {
				const object = context.lookup(ref);
				if (object instanceof PDFInvalidObject || object instanceof PDFPageLeaf || object instanceof PDFPageTree || object instanceof PDFCatalog) return undefined;
				// Form fields and tags are trees.
				if (object instanceof PDFDict && ['Kids', 'Pg'].some((key) => object.has(n(key)))) return undefined;
			}
			// Links to other pages keep working. Whoever copies the page says what those become.
			for (const [note, target] of links) note.set(n('Dest'), target);
			return copy;
		} catch {
			return undefined;
		}
	}
}
