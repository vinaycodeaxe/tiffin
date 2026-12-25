/**
 * Cutting a page loose from the rest of its PDF, so that a copy of it can't bring along anything of a page that has to go.
 * Pages are tied together in many ways: one set of resources for all of them, links, form fields with what was typed on
 * the others, article threads, tags with the text of the whole document. So this keeps what a page needs to look the same,
 * and nothing else. Where that can't be told for sure, there is no copy.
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
import { cutOff, inverse, multiply, overlap, paints, scan, straight, transform, Unclear, use, WHOLE, type Box, type Kind, type Matrix, type Scan, type Uses, type Window } from './pdf-content';

const n = PDFName.of;
const names = (text: string) => new Set(text.split(' ').map(n));

/** What a page's look depends on, besides its content, resources and notes. */
const PAGE = names('Type MediaBox CropBox BleedBox TrimBox ArtBox Rotate UserUnit Contents Group Dur Trans');
const NOTE = names(
	'Type Subtype Rect Contents NM M F AP AS Border C CA ca BM BS BE IC RC DA DS Q QuadPoints Vertices L LE LL LLE LLO CL RD RT IT Cap CO CP InkList Path Name Open State StateModel Subj T H MK FT Ff V DV Opt MaxLen TI I OC FS Lang'
);
/** Notes refer to others on the same page: a reply to a comment, and a comment to the window it opens in. */
const BESIDE = ['Popup', 'IRT', 'Parent'].map(n);
const FORM = names('Type Subtype Name FormType BBox Matrix Group OC PatternType PaintType TilingType XStep YStep Resources Length Filter DecodeParms');
/** Colour spaces that apply without being named. */
const UNNAMED = names('DefaultGray DefaultRGB DefaultCMYK');
const KINDS: Kind[] = ['XObject', 'Font', 'Pattern', 'Shading', 'ColorSpace', 'ExtGState', 'Properties'];

/** Forms and the cells of patterns draw with content of their own. */
const draws = (item: PDFObject | undefined): item is PDFStream =>
	item instanceof PDFStream && (item.dict.lookup(n('Subtype')) === n('Form') || (item.dict.lookup(n('PatternType')) as PDFNumber | undefined)?.asNumber() === 1);

function merge(into: Uses, more: Uses): void {
	for (const [kind, all] of more) for (const [name, codes] of all) use(into, kind, name, codes);
}

function numbers(list: PDFObject | undefined, count: number): number[] | undefined {
	if (!(list instanceof PDFArray)) return undefined;
	const all = list.asArray().map((_, i) => list.lookup(i));
	if (all.length < count || all.some((item) => !(item instanceof PDFNumber))) throw new Unclear();
	return all.map((item) => (item as PDFNumber).asNumber());
}

function boxOf(list: PDFObject | undefined): Box | undefined {
	const [a, b, c, d] = numbers(list, 4) ?? [];
	return a === undefined ? undefined : [Math.min(a, c!), Math.min(b!, d!), Math.max(a, c!), Math.max(b!, d!)];
}

const windowOf = (page: PDFPageLeaf): Box => {
	const paper = boxOf(page.context.lookup(page.getInheritableAttribute(n('MediaBox')))) ?? [0, 0, 612, 792];
	const crop = boxOf(page.context.lookup(page.getInheritableAttribute(n('CropBox'))));
	return crop ? overlap(paper, crop) : paper;
};

/** Adds what a page shows of something, unless it's known already. Some draw one thing thousands of times. */
function note(parts: Window[], more: Window): void {
	if (parts.some(({ box, rough }) => !rough === !more.rough && box.every((side, i) => Math.abs(side - more.box[i]!) < 1e-6))) return;
	if (parts.length > 500) throw new Unclear();
	parts.push(more);
}

/** Compares streams that aren't the same object: a scan can be in the file twice. */
class Twins {
	private readonly known = new Map<number, PDFRawStream[]>();

	add(item: PDFObject): void {
		if (!(item instanceof PDFRawStream)) return;
		const { length } = item.contents;
		this.known.set(length, [...(this.known.get(length) ?? []), item]);
	}

	of(item: PDFObject): PDFObject[] {
		if (!(item instanceof PDFRawStream)) return [];
		return (this.known.get(item.contents.length) ?? []).filter((other) => other !== item && other.contents.every((byte, i) => byte === item.contents[i]));
	}
}

const holds = (outer: Box, inner: Box, slack: number) => outer[0] <= inner[0] + slack && outer[1] <= inner[1] + slack && outer[2] >= inner[2] - slack && outer[3] >= inner[3] - slack;

function contentsOf(page: PDFPageLeaf): PDFObject[] {
	const content = page.Contents() as PDFObject | undefined;
	return (content instanceof PDFArray ? content.asArray().map((_, i) => content.lookup(i)) : [content]).filter((part) => part !== undefined);
}

export class Scissors {
	private readonly pages: ReadonlySet<PDFRef>;
	private readonly sealed: boolean;
	private readonly scans = new Map<PDFObject, Scan>();
	/** What forms still need from the resources around them. */
	private readonly needs = new Map<PDFObject, Uses>();
	/** What the pages that go draw and which parts of it they show, and also of their content. */
	private readonly drawn = new Map<PDFObject, Window[]>();
	private readonly windows = new Map<PDFObject, Window[]>();
	private readonly twins = new Twins();

	constructor(doc: PDFDocument, gone: PDFPageLeaf[]) {
		this.pages = new Set(doc.getPages().map((page) => page.ref));
		this.sealed = hasSealedObjects(doc);
		for (const page of gone) {
			let contents: PDFObject[] = [];
			try {
				contents = contentsOf(page);
				for (const part of contents) if (paints(this.text(part))) note(this.parts(this.windows, part), { box: windowOf(page) });
				for (const [item, parts] of this.shown(page)) for (const part of parts) note(this.parts(this.drawn, item), part);
			} catch {
				// All of what it could draw, then.
				for (const ref of reachable(doc.context, [...contents, page.getInheritableAttribute(n('Resources'))])) this.drawn.set(doc.context.lookup(ref)!, [{ box: [-1e9, -1e9, 1e9, 1e9] }]);
			}
		}
		for (const item of [...this.drawn.keys(), ...this.windows.keys()]) this.twins.add(item);
	}

	private parts(all: Map<PDFObject, Window[]>, item: PDFObject): Window[] {
		const parts = all.get(item) ?? [];
		all.set(item, parts);
		return parts;
	}

	// ── Content ──────────────────────────────────────────────────────────────

	private text(stream: PDFObject): string {
		const bytes = stream instanceof PDFRawStream ? decodePDFRawStream(stream).decode() : stream instanceof PDFFlateStream ? stream.getUnencodedContents() : undefined;
		if (!bytes) throw new Unclear();
		return strFromU8(bytes, true);
	}

	private scan(owner: PDFObject, streams: PDFObject[] = [owner]): Scan {
		let found = this.scans.get(owner);
		if (!found) this.scans.set(owner, (found = scan(streams.map((stream) => this.text(stream)).join('\n'))));
		return found;
	}

	/** The pictures and forms a page draws, and which parts of them it shows, as they measure it themselves. */
	private shown(page: PDFPageLeaf): Map<PDFObject, Window[]> {
		const found = new Map<PDFObject, Window[]>();
		let left = 50_000;
		const visit = (drawn: Scan['drawn'], resources: PDFDict[], matrix: Matrix, window: Window) => {
			for (const { name, matrix: own, clip } of drawn) {
				if (!left--) throw new Unclear();
				const item = resources.map((all) => all.lookup(n('XObject'))).find((all): all is PDFDict => all instanceof PDFDict && all.has(name))?.lookup(name);
				if (!(item instanceof PDFStream)) continue;
				const place = multiply(own, matrix);
				const form = draws(item);
				const inner = form ? multiply((numbers(item.dict.lookup(n('Matrix')), 6) as Matrix | undefined) ?? WHOLE, place) : place;
				const whole: Box = form ? (boxOf(item.dict.lookup(n('BBox'))) ?? [0, 0, 0, 0]) : [0, 0, 1, 1];
				const inside = cutOff(cutOff(window, clip, matrix), { box: whole }, inner);
				const back = inverse(inner);
				const part = back && inside.box[0] < inside.box[2] && inside.box[1] < inside.box[3] ? overlap(whole, transform(inside.box, back)) : undefined;
				const parts = this.parts(found, item);
				if (part) note(parts, { box: part, rough: inside.rough || !straight(inner) });
				if (!form) continue;
				const more = item.dict.lookup(n('Resources'));
				visit(this.scan(item).drawn, more instanceof PDFDict ? [more, ...resources] : resources, inner, inside);
			}
		};
		visit(this.scan(page, contentsOf(page)).drawn, [page.Resources() ?? (page.context.obj({}) as PDFDict)], WHOLE, { box: windowOf(page) });
		return found;
	}

	/**
	 * Whether a page has something that a page to go shows more of, such as one scan cut into two pages: what is taken
	 * out there would still be here, out of sight.
	 */
	private hides(page: PDFPageLeaf): boolean {
		const own = windowOf(page);
		const theirs = (all: Map<PDFObject, Window[]>, item: PDFObject) => [item, ...this.twins.of(item)].flatMap((same) => all.get(same) ?? []);
		if (contentsOf(page).some((content) => theirs(this.windows, content).some(({ box }) => !holds(own, box, 1)))) return true;
		if (!this.drawn.size) return false;
		for (const [item, parts] of this.shown(page)) {
			for (const part of theirs(this.drawn, item)) {
				const slack = 0.02 * Math.max(part.box[2] - part.box[0], part.box[3] - part.box[1]);
				// Two rough ones with the same box have the same shape.
				if (!parts.some((ours) => holds(ours.box, part.box, slack) && (!ours.rough || (part.rough && holds(part.box, ours.box, slack))))) return true;
			}
		}
		return false;
	}

	// ── Resources ────────────────────────────────────────────────────────────

	/** Resources with only what is used. What they lack goes into `missing`: viewers look for that in the resources around them. */
	private trim(resources: PDFDict, uses: Uses, missing: Uses): PDFDict {
		const { context } = resources;
		const groups = new Map<Kind, PDFDict>();
		for (const kind of KINDS) {
			const all = resources.lookup(n(kind));
			if (all instanceof PDFDict) groups.set(kind, all);
			else if (all) throw new Unclear();
		}
		const kept = new Map([...groups.keys()].map((kind) => [kind, context.obj({}) as PDFDict]));
		const found: Uses = new Map();
		const queue: [Kind, PDFName][] = [];
		const add = (more: Uses) => {
			for (const [kind, all] of more)
				for (const [name, codes] of all) {
					if (!groups.get(kind)?.has(name)) {
						use(missing, kind, name, codes);
						continue;
					}
					const before = found.get(kind)?.get(name)?.size;
					use(found, kind, name, codes);
					if (before === undefined || found.get(kind)!.get(name)!.size > before) queue.push([kind, name]);
				}
		};
		add(uses);
		for (let next = queue.pop(); next; next = queue.pop()) {
			const [kind, name] = next;
			const item = groups.get(kind)!.lookup(name);
			const more: Uses = new Map();
			if (kind === 'Font' && item instanceof PDFDict && item.has(n('CharProcs'))) kept.get(kind)!.set(name, this.letters(item, found.get(kind)!.get(name)!, more));
			else {
				kept.get(kind)!.set(name, groups.get(kind)!.get(name)!);
				this.needed(item, more);
			}
			add(more);
		}
		const all = context.obj({}) as PDFDict;
		const procedures = resources.get(n('ProcSet'));
		if (procedures) all.set(n('ProcSet'), procedures);
		for (const [kind, group] of kept) {
			if (kind === 'ColorSpace') for (const name of UNNAMED) if (groups.get(kind)!.has(name)) group.set(name, groups.get(kind)!.get(name)!);
			all.set(n(kind), group);
		}
		return all;
	}

	/** What a resource needs from the others beside it. */
	private needed(item: PDFObject | undefined, needs: Uses): void {
		if (item instanceof PDFInvalidObject) throw new Unclear();
		if (draws(item)) return merge(needs, this.tidy(item));
		const space = (value: PDFObject | undefined) => {
			if (value instanceof PDFName) use(needs, 'ColorSpace', value);
			else if (value instanceof PDFArray) for (const part of value.asArray()) if (part instanceof PDFName) use(needs, 'ColorSpace', part);
		};
		if (item instanceof PDFArray) return space(item);
		const dict = item instanceof PDFStream ? item.dict : item;
		if (!(dict instanceof PDFDict)) return;
		// Pictures and shadings can name their colours, and a transparency setting has a form as its mask.
		space(dict.lookup(n('ColorSpace')));
		const mask = dict.lookup(n('SMask'));
		if (mask instanceof PDFDict) this.needed(mask.lookup(n('G')), needs);
		const font = dict.lookup(n('Font'));
		if (font instanceof PDFArray && (font.lookup(0) as PDFDict | undefined)?.has(n('CharProcs'))) throw new Unclear();
		// A pattern that is a shading has both of these.
		if (dict.has(n('PatternType'))) for (const key of ['ExtGState', 'Shading'].map(n)) this.needed(dict.lookup(key), needs);
	}

	/** Gives a form or pattern resources of its own. Returns what it needs from those around it. */
	private tidy(form: PDFStream): Uses {
		const known = this.needs.get(form);
		if (known) return known;
		const missing: Uses = new Map();
		this.needs.set(form, missing);
		for (const key of form.dict.keys()) if (!FORM.has(key)) form.dict.delete(key);
		const { uses, borrowsFont } = this.scan(form);
		// Then its letters can't be counted.
		if (borrowsFont) throw new Unclear();
		const own = form.dict.lookup(n('Resources'));
		if (own instanceof PDFDict) form.dict.set(n('Resources'), this.trim(own, uses, missing));
		else if (own) throw new Unclear();
		else merge(missing, uses);
		return missing;
	}

	/** A font whose letters are drawings, with only the letters that are shown: another may be the very thing that has to go. */
	private letters(font: PDFDict, codes: ReadonlySet<number>, missing: Uses): PDFDict {
		const { context } = font;
		const drawings = font.lookup(n('CharProcs'), PDFDict);
		const encoding = font.lookup(n('Encoding'));
		const differences = encoding instanceof PDFDict ? encoding.lookup(n('Differences')) : undefined;
		const letter = new Map<number, PDFName>();
		let code = 0;
		for (let i = 0; differences instanceof PDFArray && i < differences.size(); i++) {
			const item = differences.lookup(i);
			if (item instanceof PDFNumber) code = item.asNumber();
			else if (item instanceof PDFName) letter.set(code++, item);
		}
		const [listed, shown] = [new Set(letter.values()), new Set([...codes].map((c) => letter.get(c)))];
		// Viewers have names of their own for a code without one.
		if (shown.has(undefined) && drawings.keys().some((name) => !listed.has(name))) throw new Unclear();
		const [copy, kept] = [font.clone(context), context.obj({}) as PDFDict];
		const uses: Uses = new Map();
		for (const name of drawings.keys()) {
			const drawing = drawings.lookup(name);
			if (!shown.has(name) || !drawing) continue;
			kept.set(name, drawings.get(name)!);
			merge(uses, this.scan(drawing).uses);
		}
		copy.set(n('CharProcs'), kept);
		const own = font.lookup(n('Resources'));
		if (own instanceof PDFDict) copy.set(n('Resources'), this.trim(own, uses, missing));
		else if (own) throw new Unclear();
		else merge(missing, uses);
		return copy;
	}

	// ── Notes ────────────────────────────────────────────────────────────────

	/** The looks of a note: a form, or one for each of its states. */
	private looks(item: PDFObject | undefined, needs: Uses): void {
		if (item instanceof PDFInvalidObject) throw new Unclear();
		if (item instanceof PDFStream) merge(needs, this.tidy(item));
		else if (item instanceof PDFDict) for (const key of item.keys()) this.looks(item.lookup(key), needs);
	}

	private notes(page: PDFPageLeaf, needs: Uses): { list: PDFArray; links: [PDFDict, PDFArray][] } {
		const { context } = page;
		const list = context.obj([]) as PDFArray;
		const links: [PDFDict, PDFArray][] = [];
		const all = page.Annots();
		const copies = new Map<PDFDict, { copy: PDFDict; ref: PDFRef }>();
		for (let i = 0; all && i < all.size(); i++) {
			const note = all.lookup(i);
			if (note instanceof PDFInvalidObject) throw new Unclear();
			if (!(note instanceof PDFDict) || copies.has(note)) continue;
			const copy = context.obj({}) as PDFDict;
			for (const [key, value] of note.entries()) if (NOTE.has(key)) copy.set(key, value);
			// A signature's value leads to all that it signs.
			for (const key of ['V', 'DV'].map(n)) if (copy.lookup(key) instanceof PDFDict) copy.delete(key);
			this.looks(copy.lookup(n('AP')), needs);
			const icons = copy.lookup(n('MK'));
			if (icons instanceof PDFDict) for (const key of ['I', 'RI', 'IX'].map(n)) this.looks(icons.lookup(key), needs);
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

	// ── Pages ────────────────────────────────────────────────────────────────

	/** A copy of the page that brings along nothing of the pages that go, or nothing if that can't be told for sure. */
	cut(page: PDFPageLeaf): PDFPageLeaf | undefined {
		try {
			if (this.sealed || this.hides(page)) return undefined;
			const { context } = page;
			const copy = page.clone();
			for (const key of ['MediaBox', 'CropBox', 'Rotate'].map(n)) {
				const value = page.getInheritableAttribute(key);
				if (value) copy.set(key, value);
			}
			for (const key of copy.keys()) if (!PAGE.has(key)) copy.delete(key);
			const uses: Uses = new Map();
			merge(uses, this.scan(page, contentsOf(page)).uses);
			const { list, links } = this.notes(page, uses);
			copy.set(n('Annots'), list);
			copy.set(n('Resources'), this.trim(page.Resources() ?? (context.obj({}) as PDFDict), uses, new Map()));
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

	/** The document's layers that these pages use, and which of them are hidden. Their names can tell what was on the others. */
	layers(all: PDFObject | undefined, pages: PDFPageLeaf[]): PDFDict | undefined {
		if (!(all instanceof PDFDict)) return undefined;
		const { context } = all;
		const used = reachable(context, pages);
		const ours = (list: PDFObject | undefined) => context.obj(list instanceof PDFArray ? list.asArray().filter((item) => item instanceof PDFRef && used.has(item)) : []) as PDFArray;
		const groups = ours(all.lookup(n('OCGs')));
		if (!groups.size()) return undefined;
		const [settings, kept] = [all.lookup(n('D')), context.obj({}) as PDFDict];
		if (settings instanceof PDFDict) {
			for (const key of ['BaseState', 'Intent'].map(n)) if (settings.has(key)) kept.set(key, settings.get(key)!);
			for (const key of ['ON', 'OFF', 'Locked'].map(n)) if (settings.has(key)) kept.set(key, ours(settings.lookup(key)));
			const events = settings.lookup(n('AS'));
			const each = events instanceof PDFArray ? events.asArray().map((_, i) => events.lookup(i)) : [];
			if (each.length) kept.set(n('AS'), context.obj(each.filter((event) => event instanceof PDFDict).map((event) => context.obj({ Event: event.get(n('Event')) ?? PDFNull, Category: event.get(n('Category')) ?? PDFNull, OCGs: ours(event.lookup(n('OCGs'))) }))));
		}
		return context.obj({ OCGs: groups, D: kept }) as unknown as PDFDict;
	}
}
