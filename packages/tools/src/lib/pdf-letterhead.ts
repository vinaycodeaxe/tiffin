/**
 * Puts pages on stationery. The page itself stays as it is, with its text, links, form fields and bookmarks;
 * the letterhead is drawn before or after its content.
 */
import { PDFArray, PDFDict, PDFName, PDFRawStream, PDFRef, PDFStream, type PDFContext, type PDFDocument, type PDFObject, type PDFPage } from '@cantoo/pdf-lib';
import { parsePageRanges, ToolError, type TFile } from '@tiffin/core';
import { zlibSync } from 'fflate';
import { dropUnused, loadUnlockedPdf } from './pdf';
import { decodeStream, isolateContent, joinBytes, joinContents, pdfNumber, readContent, type ContentOp } from './pdf-content';
import { areaOf, ENDS_PATH, FILLS, IDENTITY, matrixIn, multiply, Pen, SHOWS_TEXT, type Box, type Matrix } from './pdf-drawing';
import { visiblePage, type PageGeometry } from './pdf-edit';
import { numbersIn } from './pdf-functions';
import { checkedPdf, requireEditable, type ReviewPdf } from './pdf-review';
import { bytesOf, throwIfAborted, tick } from './util';

const n = PDFName.of;
const encode = (text: string) => new TextEncoder().encode(text);

export type StationerySource = { pdf: PDFDocument; page: number } | { png: Uint8Array } | { jpeg: Uint8Array };

/** The whole sheet, the whole sheet with nothing left bare, or a strip along one edge. Never stretched. */
export type Spot = 'page' | 'cover' | 'top' | 'bottom';

export interface Stationery {
	source: StationerySource;
	spot: Spot;
}

export interface LetterheadOptions {
	/** For the first of the chosen pages. Null leaves it bare. */
	first: Stationery | null;
	/** For the others. */
	next: Stationery | null;
	/** Page ranges, as typed. */
	pages: string;
	/** 'blend' lets both show wherever one of them is white. */
	place: 'behind' | 'front' | 'blend';
}

export interface LetterheadReport {
	stamped: number;
	/** Pages with a white background of their own that was taken out. */
	cleared: number;
}

interface Ready {
	ref: PDFRef;
	/** From its own coordinates to the sheet as it is shown, from the bottom left. */
	upright: Matrix;
	width: number;
	height: number;
	spot: Spot;
}

/** From the page as it is shown, measured from the bottom left, to the page's own coordinates. */
function ontoPage({ x, y, width, height, rotation }: PageGeometry): Matrix {
	const turn: Matrix = rotation === 90 ? [0, 1, -1, 0, width, 0] : rotation === 180 ? [-1, 0, 0, -1, width, height] : rotation === 270 ? [0, -1, 1, 0, 0, height] : IDENTITY;
	return multiply(turn, [1, 0, 0, 1, x, y]);
}

/** The other way round, for the letterhead's own page. */
function upright({ x, y, width, height, rotation }: PageGeometry): Matrix {
	const turn: Matrix = rotation === 90 ? [0, -1, 1, 0, 0, width] : rotation === 180 ? [-1, 0, 0, -1, width, height] : rotation === 270 ? [0, 1, -1, 0, height, 0] : IDENTITY;
	return multiply([1, 0, 0, 1, -x, -y], turn);
}

async function prepare(doc: PDFDocument, wanted: (Stationery | null)[]): Promise<(Ready | null)[]> {
	const ready = wanted.map((): Ready | null => null);
	const groups = new Map<PDFDocument, number[]>();
	for (const [i, item] of wanted.entries()) {
		if (!item) continue;
		const { source, spot } = item;
		if ('pdf' in source) groups.set(source.pdf, [...(groups.get(source.pdf) ?? []), i]);
		else {
			const image = 'png' in source ? await doc.embedPng(source.png) : await doc.embedJpg(source.jpeg);
			ready[i] = { ref: image.ref, upright: [image.width, 0, 0, image.height, 0, 0], width: image.width, height: image.height, spot };
		}
	}
	for (const [pdf, members] of groups) {
		if (pdf.catalog.has(n('AcroForm'))) {
			pdf.getForm().flatten();
			await pdf.flush();
		}
		// Embedding both pages together lets them share their fonts and pictures.
		const numbers = [...new Set(members.map((i) => (wanted[i]!.source as { page: number }).page))];
		const sheets = numbers.map((index) => {
			const page = pdf.getPages()[index];
			if (!page) throw new ToolError('The letterhead doesn’t have that page.');
			if (!page.node.Contents()) page.node.set(PDFName.Contents, pdf.context.obj([]));
			return { page, view: visiblePage(page, index) };
		});
		const embedded = await doc.embedPages(sheets.map(({ page }) => page), sheets.map(({ view }) => view.box), sheets.map(() => IDENTITY));
		for (const i of members) {
			const at = numbers.indexOf((wanted[i]!.source as { page: number }).page);
			const { geometry, width, height } = sheets[at]!.view;
			ready[i] = { ref: embedded[at]!.ref, upright: upright(geometry), width, height, spot: wanted[i]!.spot };
		}
	}
	return ready;
}

function placed({ width, height, spot, upright }: Ready, page: { width: number; height: number; geometry: PageGeometry }): Matrix {
	const across = page.width / width;
	const down = page.height / height;
	const scale = spot === 'cover' ? Math.max(across, down) : Math.min(across, down);
	const w = width * scale;
	const h = height * scale;
	const y = spot === 'top' ? page.height - h : spot === 'bottom' ? 0 : (page.height - h) / 2;
	return multiply(multiply(upright, [scale, 0, 0, scale, (page.width - w) / 2, y]), ontoPage(page.geometry));
}

// ── A page's own white background ──────────────────────────────────────────

const PLAIN_SPACES = new Set(['DeviceGray', 'DeviceRGB', 'DeviceCMYK', 'CalGray', 'CalRGB', 'ICCBased']);

/** Whether numbers in this colour space are amounts of light or ink. In a spot colour, 1 means full ink. */
function plainSpace(name: string, resources: PDFDict | undefined): boolean {
	if (PLAIN_SPACES.has(name)) return true;
	const spaces = resources?.lookup(n('ColorSpace'));
	const space = spaces instanceof PDFDict ? spaces.lookup(n(name)) : undefined;
	const family = space instanceof PDFArray ? space.lookup(0) : space;
	return family instanceof PDFName && PLAIN_SPACES.has(family.decodeText());
}

interface Cleared {
	bytes: Uint8Array;
	/** Forms that were changed, by the name the content uses. */
	forms: Map<string, PDFRef>;
	changed: boolean;
	/** Something is drawn, so what comes later isn't a background any more. */
	painted: boolean;
}

/** What names stand for in some resources, such as 'Font /F1' for '5 0 R'. */
type Meanings = Map<string, string>;
/** Where the names that go with an operator are looked up. */
const GROUPS: Record<string, string> = { Do: 'XObject', Tf: 'Font', cs: 'ColorSpace', CS: 'ColorSpace', scn: 'Pattern', SCN: 'Pattern', sh: 'Shading', gs: 'ExtGState', BDC: 'Properties', DP: 'Properties' };
const meaningOf = (resources: PDFDict | undefined, what: string) => {
	const [group = '', name = ''] = what.split(' /');
	const dict = resources?.lookup(n(group));
	return String(dict instanceof PDFDict ? dict.get(n(name)) : undefined);
};

/** What became of the forms so far. A design shared by many pages is only changed once. */
interface KnownForms {
	/**
	 * By reference and place. A form without resources of its own takes those of the page, so it can only be shared
	 * by pages where its names mean the same.
	 */
	forms: Map<string, { painted: boolean; ref?: PDFRef; names: Meanings }[]>;
	/** How much may still be read for this page. Forms that draw others many times over multiply quickly. */
	left: number;
}

/** Exporters often start with a white sheet the size of the page, which would hide a letterhead behind it. Adds the names that the result depends on to `names`. */
function withoutBackdrop(context: PDFContext, bytes: Uint8Array, resources: PDFDict | undefined, matrix: Matrix, page: Box, known: KnownForms, names?: Meanings, depth = 0): Cleared {
	known.left -= bytes.length + 1000;
	const parts: Uint8Array[] = [];
	const forms = new Map<string, PDFRef>();
	const pen = new Pen(matrix);
	const saved: { white: boolean; plain: boolean }[] = [];
	let colour = { white: false, plain: true };
	let painted = false;
	let last = 0;
	const others: Meanings = new Map();
	const cut = (from: number, to: number) => {
		parts.push(bytes.subarray(last, from), encode(' '));
		last = to;
	};
	const covers = (box: Box) =>
		areaOf({ left: Math.max(box.left, page.left), right: Math.min(box.right, page.right), bottom: Math.max(box.bottom, page.bottom), top: Math.min(box.top, page.top) }) > areaOf(page) * 0.9;
	const setColour = ({ name, args }: ContentOp) => {
		const values = args.filter((arg) => typeof arg === 'number');
		if (name === 'cs') colour = { white: false, plain: typeof args[0] === 'string' && plainSpace(args[0].slice(1), resources) };
		else if (name === 'g' || name === 'rg') colour = { white: values.every((v) => v > 0.995), plain: true };
		else if (name === 'k') colour = { white: values.every((v) => v < 0.005), plain: true };
		else if (name === 'sc' || name === 'scn') colour = { ...colour, white: colour.plain && values.length > 0 && (values.length === 4 ? values.every((v) => v < 0.005) : values.every((v) => v > 0.995)) };
	};
	readContent(bytes, (op) => {
		pen.apply(op);
		const { name, args } = op;
		const used = args.findLast((arg) => typeof arg === 'string');
		if (names && used && GROUPS[name]) {
			const what = `${GROUPS[name]} ${used}`;
			(!painted && (name === 'cs' || name === 'Do') ? names : others).set(what, meaningOf(resources, what));
		}
		if (painted) return;
		if (name === 'q') saved.push(colour);
		else if (name === 'Q') colour = saved.pop() ?? colour;
		else if (ENDS_PATH.has(name)) {
			const { path } = pen;
			pen.path = undefined;
			if (!path || name === 'n') return;
			if (FILLS.has(name) && !/^b/i.test(name) && colour.white && path.parts.length === 1 && !path.clips && covers(path.box)) cut(path.start, op.end);
			else painted = true;
		} else if (name === 'sh' || name === 'BI' || (SHOWS_TEXT.has(name) && !pen.hidden)) painted = true;
		else if (name === 'Do' && typeof args[0] === 'string') {
			const name = args[0].slice(1);
			const objects = resources?.lookup(n('XObject'));
			const form = objects instanceof PDFDict ? objects.lookup(n(name)) : undefined;
			const own = form instanceof PDFStream ? form.dict.lookup(PDFName.Resources) : undefined;
			const place = multiply((form instanceof PDFStream ? matrixIn(numbersIn(form.dict.lookup(n('Matrix')))) : undefined) ?? IDENTITY, pen.matrix);
			const source = objects instanceof PDFDict ? objects.get(n(name)) : undefined;
			const key = [source, ...[...place, page.left, page.bottom, page.right, page.top].map((v) => v.toFixed(2))].join(' ');
			const versions = known.forms.get(key) ?? [];
			let made = versions.find((version) => [...version.names].every(([what, meaning]) => meaningOf(resources, what) === meaning));
			if (!made) {
				const content = form instanceof PDFStream && form.dict.lookup(n('Subtype')) === n('Form') && depth < 4 && known.left > 0 ? decodeStream(form) : null;
				made = { painted: true, names: new Map() };
				if (content && form instanceof PDFStream) {
					const inner = withoutBackdrop(context, content.bytes, own instanceof PDFDict ? own : resources, place, page, known, own instanceof PDFDict ? undefined : made.names, depth + 1);
					made.painted = inner.painted;
					if (inner.changed) {
						const dict = copyOf(form.dict, context);
						dict.set(n('Filter'), n('FlateDecode'));
						dict.delete(n('DecodeParms'));
						if (inner.forms.size) dict.set(PDFName.Resources, withForms(own instanceof PDFDict ? own : resources, inner.forms, context));
						made.ref = context.register(PDFRawStream.of(dict, zlibSync(inner.bytes, { level: 6 })));
					}
				}
				if (content && source instanceof PDFRef) known.forms.set(key, [...versions, made]);
			}
			for (const [what, meaning] of made.names) names?.set(what, meaning);
			painted = made.painted;
			if (made.ref) forms.set(name, made.ref);
		} else setColour(op);
	});
	parts.push(bytes.subarray(last));
	// A copy that shows other forms gets the resources of this page, with everything it uses.
	if (forms.size) for (const [what, meaning] of others) names?.set(what, meaning);
	return { bytes: joinBytes(parts), forms, changed: parts.length > 1 || forms.size > 0, painted };
}

const copyOf = (dict: PDFObject | undefined, context: PDFContext) => PDFDict.fromMapWithContext(new Map(dict instanceof PDFDict ? dict.entries() : []), context);

function withForms(resources: PDFDict | undefined, forms: Map<string, PDFRef>, context: PDFContext): PDFDict {
	const own = copyOf(resources, context);
	const objects = copyOf(own.lookup(n('XObject')), context);
	for (const [name, ref] of forms) objects.set(n(name), ref);
	own.set(n('XObject'), objects);
	return own;
}

// ── Stamping ───────────────────────────────────────────────────────────────

/** Returns whether a white background was taken out. */
function stamp(page: PDFPage, index: number, letterhead: Ready, place: LetterheadOptions['place'], known: KnownForms): boolean {
	const { node, doc: { context } } = page;
	const view = visiblePage(page, index);
	const original = node.Contents();
	let resources = node.Resources();
	let contents: PDFObject[] = original instanceof PDFArray ? original.asArray() : original ? [node.get(PDFName.Contents)!] : [];
	const joined = joinContents(original);
	const readable = joined.whole && !joined.missing;
	let cleared = false;
	known.left = 64 * 1024 * 1024;
	const stream = (bytes: Uint8Array) => context.register(PDFRawStream.of(context.obj({ Filter: 'FlateDecode' }), zlibSync(bytes, { level: 6 })));

	if (place === 'behind' && readable) {
		const without = withoutBackdrop(context, joined.bytes, resources, IDENTITY, view.box, known);
		if (without.changed) {
			cleared = true;
			contents = [stream(without.bytes)];
			if (without.forms.size) resources = withForms(resources, without.forms, context);
		}
	}

	// Pages can share their resources, so change a copy.
	const own = copyOf(resources, context);
	const objects = copyOf(own.lookup(n('XObject')), context);
	const key = objects.uniqueKey('TiLetterhead');
	objects.set(key, letterhead.ref);
	own.set(n('XObject'), objects);
	let blend = '';
	if (place === 'blend') {
		const states = copyOf(own.lookup(n('ExtGState')), context);
		const state = states.uniqueKey('TiBlend');
		states.set(state, context.obj({ Type: 'ExtGState', BM: 'Multiply' }));
		own.set(n('ExtGState'), states);
		blend = `${state.toString()} gs `;
	}
	node.set(PDFName.Resources, own);

	// Marked as decoration, so that screen readers skip it on every page.
	const drawing = encode(`/Artifact BMC q ${blend}${placed(letterhead, view).map(pdfNumber).join(' ')} cm ${key.toString()} Do Q EMC\n`);
	const apart = place !== 'behind' && readable ? isolateContent(joined.bytes) : undefined;
	if (place === 'behind') contents = [stream(drawing), ...contents];
	else if (apart) contents = [stream(joinBytes([apart, drawing]))];
	else contents = [stream(encode('q\n')), ...contents, stream(joinBytes([encode('\nQ\n'), drawing]))];
	node.set(PDFName.Contents, context.obj(contents as never));
	return cleared;
}

export async function addLetterhead(doc: PDFDocument, { first, next, pages, place }: LetterheadOptions, signal: AbortSignal): Promise<LetterheadReport> {
	const chosen = parsePageRanges(pages, doc.getPageCount());
	if (!chosen.length) throw new ToolError('No pages match that range.', 'Try “all” or something like 1-3, 5.');
	if (!first && !next) throw new ToolError('Choose a letterhead first.');
	const [head, rest] = await prepare(doc, [first, next]);
	const report: LetterheadReport = { stamped: 0, cleared: 0 };
	const known: KnownForms = { forms: new Map(), left: 0 };
	for (const [i, index] of chosen.entries()) {
		throwIfAborted(signal);
		if (i % 10 === 0) await tick();
		const letterhead = i ? rest : head;
		if (!letterhead) continue;
		if (stamp(doc.getPage(index), index, letterhead, place, known)) report.cleared++;
		report.stamped++;
	}
	if (!report.stamped) throw new ToolError('None of these pages would get the letterhead.', 'Choose one for the first page or for the pages after it.');
	return report;
}

/** Works on a fresh copy and opens the result again to compare it. */
export async function letterheadPdf(pdf: ReviewPdf, options: LetterheadOptions, name: string, signal: AbortSignal): Promise<{ file: TFile; report: LetterheadReport }> {
	requireEditable(pdf);
	const doc = await loadUnlockedPdf(await bytesOf(pdf.file), pdf.file.name);
	throwIfAborted(signal);
	const report = await addLetterhead(doc, options, signal);
	await dropUnused(doc);
	return { file: await checkedPdf(doc, doc.getPages(), name, signal), report };
}
