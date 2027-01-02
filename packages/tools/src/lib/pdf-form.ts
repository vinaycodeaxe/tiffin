/**
 * Adds fillable fields to a PDF. Fields are written the way Acrobat writes them, with their own appearance and
 * the standard fonts readers expect, so that they work without anything being regenerated.
 */
import { PDFArray, PDFDict, PDFHexString, PDFName, PDFNumber, PDFStream, PDFString, type PDFDocument, type PDFObject, type PDFPage, type PDFRef } from '@cantoo/pdf-lib';
import { phrase, ToolError, uiLabel, type TFile, type UiMessage } from '@tiffin/core';
import { loadUnlockedPdf } from './pdf';
import { decodeStream, joinContents, pdfNumber, readContent } from './pdf-content';
import { ENDS_PATH, heightOf, IDENTITY, matrixIn, multiply, Pen, widthOf, type Box, type Matrix, type Part } from './pdf-drawing';
import { displayToPdf, pdfToDisplay, visiblePage, type PageGeometry } from './pdf-edit';
import { numbersIn } from './pdf-functions';
import { checkedPdf, type ReviewPdf } from './pdf-review';
import { flattenSignatures } from './pdf-signatures';
import { bytesOf, throwIfAborted } from './util';

const n = PDFName.of;

export type FieldKind = 'text' | 'multiline' | 'check' | 'choice' | 'select';

/** Points from the top left of the page as it is shown. */
export interface Area {
	x: number;
	y: number;
	w: number;
	h: number;
}

export interface NewField extends Area {
	id: string;
	kind: FieldKind;
	/** From 0. */
	page: number;
	/** Unique, except that the buttons of one question share its name. */
	name: string;
	/** Single choice: which question the button answers. Without it, buttons with the same name belong together. */
	group?: string;
	/** What screen readers say and pointers show. */
	label: string;
	required: boolean;
	/** What a drop-down offers. */
	options: string[];
	/** What a single-choice button stands for. */
	option: string;
	/** Text size in points. 0 lets the reader fit it. */
	size: number;
}

/** What tells the question of a single-choice button from the others, whatever its name is while someone types it. */
export const questionOf = ({ group, name }: NewField) => group ?? `“${name.trim()}”`;

export const FIELD_LIMIT = 400;
export const SMALLEST_FIELD = 8;

export const FIELD_SIZES: Record<FieldKind, { w: number; h: number }> = {
	text: { w: 200, h: 22 },
	multiline: { w: 300, h: 72 },
	check: { w: 14, h: 14 },
	choice: { w: 14, h: 14 },
	select: { w: 160, h: 22 }
};

// ── What is there already ──────────────────────────────────────────────────

const asText = (item: PDFObject | undefined) => (item instanceof PDFString || item instanceof PDFHexString ? item.decodeText() : '');

export interface ExistingForm {
	/** Full names, including those of groups. */
	names: Set<string>;
	count: number;
	/** An XFA form is a program of its own that new fields can't join. */
	xfa: boolean;
}

export function existingForm(doc: PDFDocument): ExistingForm {
	const form = doc.catalog.lookup(n('AcroForm'));
	const names = new Set<string>();
	let count = 0;
	if (!(form instanceof PDFDict)) return { names, count, xfa: false };
	const seen = new Set<PDFDict>();
	/** Returns how many of these are fields rather than places where their parent is shown. */
	const visit = (list: PDFObject | undefined, prefix: string, depth: number): number => {
		let fields = 0;
		if (!(list instanceof PDFArray) || depth > 32) return 0;
		for (let i = 0; i < list.size(); i++) {
			const field = list.lookup(i);
			if (!(field instanceof PDFDict) || seen.has(field)) continue;
			seen.add(field);
			const own = asText(field.lookup(n('T')));
			if (own) fields++;
			const name = [prefix, own].filter(Boolean).join('.');
			if (own) names.add(name);
			if (!visit(field.lookup(n('Kids')), name, depth + 1) && own) count++;
		}
		return fields;
	};
	visit(form.lookup(n('Fields')), '', 0);
	return { names, count, xfa: form.has(n('XFA')) };
}

// ── Checking what is about to be added ─────────────────────────────────────

/** What is wrong with each field, by its id. Nothing is written until this is empty. */
export function fieldProblems(fields: NewField[], taken: ReadonlySet<string> = new Set()): Map<string, UiMessage> {
	const problems = new Map<string, UiMessage>();
	const kinds = new Map<string, NewField>();
	const choices = new Set<string>();
	for (const field of fields) {
		const { id, kind } = field;
		const name = field.name.trim();
		const same = kinds.get(name);
		if (!name) problems.set(id, uiLabel('Give this field a name.'));
		else if (name.includes('.')) problems.set(id, uiLabel('Leave full stops out of the name. PDF readers use them to split names.'));
		else if (taken.has(name)) problems.set(id, phrase('The PDF already has a field called “{name}”.', { name }));
		else if (same && (kind !== 'choice' || same.kind !== 'choice' || questionOf(same) !== questionOf(field))) problems.set(id, phrase('Another field is called “{name}”. Each needs its own name.', { name }));
		else if (kind === 'choice') {
			const choice = `${name}\n${field.option.trim()}`;
			if (!field.option.trim()) problems.set(id, uiLabel('Say what this button stands for.'));
			else if (choices.has(choice)) problems.set(id, phrase('Two buttons in “{name}” stand for the same answer.', { name }));
			choices.add(choice);
		} else if (kind === 'select') {
			const options = field.options.map((option) => option.trim()).filter(Boolean);
			if (options.length < 2) problems.set(id, uiLabel('Give this drop-down at least two answers.'));
			else if (new Set(options).size < options.length) problems.set(id, uiLabel('This drop-down has the same answer twice.'));
		}
		if (!same) kinds.set(name, field);
	}
	return problems;
}

// ── Writing ────────────────────────────────────────────────────────────────

const REQUIRED = 1 << 1;
const MULTILINE = 1 << 12;
const NO_TOGGLE_TO_OFF = 1 << 14;
const RADIO = 1 << 15;
const COMBO = 1 << 17;
const PRINT = 4;

/** A circle as four curves. */
function circle(x: number, y: number, r: number): string {
	const k = r * 0.5523;
	const at = (...values: number[]) => values.map(pdfNumber).join(' ');
	return `${at(x + r, y)} m ${at(x + r, y + k, x + k, y + r, x, y + r)} c ${at(x - k, y + r, x - r, y + k, x - r, y)} c ${at(x - r, y - k, x - k, y - r, x, y - r)} c ${at(x + k, y - r, x + r, y - k, x + r, y)} c h`;
}

function drawing(kind: FieldKind, w: number, h: number, outline: boolean, on: boolean): string {
	const at = (...values: number[]) => values.map(pdfNumber).join(' ');
	const size = Math.min(w, h);
	let out = '';
	if (outline) out += `q 0.4 G 0.75 w ${kind === 'choice' ? circle(w / 2, h / 2, size / 2 - 0.5) : `${at(0.5, 0.5, w - 1, h - 1)} re`} S Q `;
	if (kind === 'text' || kind === 'multiline' || kind === 'select') return `${out}/Tx BMC EMC`;
	if (!on) return out;
	if (kind === 'choice') return `${out}q 0 g ${circle(w / 2, h / 2, size * 0.24)} f Q`;
	const px = (v: number) => (w - size) / 2 + v * size;
	const py = (v: number) => (h - size) / 2 + v * size;
	return `${out}q 0 G ${pdfNumber(Math.max(1, size * 0.12))} w 1 J 1 j ${at(px(0.24), py(0.5))} m ${at(px(0.43), py(0.28))} l ${at(px(0.78), py(0.73))} l S Q`;
}

/** Readers turn the page, so a field on a turned page has to be turned back. */
function turned(rotation: PageGeometry['rotation'], w: number, h: number): Matrix {
	return rotation === 90 ? [0, 1, -1, 0, h, 0] : rotation === 180 ? [-1, 0, 0, -1, w, h] : rotation === 270 ? [0, -1, 1, 0, 0, w] : IDENTITY;
}

/** Names that need no escaping and mean the same to every reader. */
const PLAIN = /^[\w -]{1,60}$/;

/** Puts the fields on the document in the order given, which is also the order the Tab key follows. */
export function addFields(doc: PDFDocument, fields: NewField[], outline: boolean): void {
	const { context } = doc;
	const shared = doc.catalog.lookup(n('AcroForm'));
	let form: PDFDict;
	if (shared instanceof PDFDict) form = shared;
	else {
		form = context.obj({ Fields: [] });
		doc.catalog.set(n('AcroForm'), context.register(form));
	}
	const { names, xfa } = existingForm(doc);
	if (xfa) throw new ToolError('This PDF holds an XFA form, which new fields can’t join.', 'Print it to a new PDF first, then add fields to that copy.');
	const [problem] = fieldProblems(fields, names).values();
	if (problem) throw new ToolError(problem);

	const own = (parent: PDFDict, key: string) => {
		const dict = parent.lookup(n(key));
		const copy = PDFDict.fromMapWithContext(new Map(dict instanceof PDFDict ? dict.entries() : []), context);
		parent.set(n(key), copy);
		return copy;
	};
	const fonts = own(own(form, 'DR'), 'Font');
	if (!fonts.has(n('Helv'))) fonts.set(n('Helv'), context.register(context.obj({ Type: 'Font', Subtype: 'Type1', BaseFont: 'Helvetica', Encoding: 'WinAnsiEncoding' })));
	if (!fonts.has(n('ZaDb'))) fonts.set(n('ZaDb'), context.register(context.obj({ Type: 'Font', Subtype: 'Type1', BaseFont: 'ZapfDingbats' })));
	if (!form.has(n('DA'))) form.set(n('DA'), PDFString.of('/Helv 0 Tf 0 g'));
	const list = context.obj([]);
	const known = form.lookup(n('Fields'));
	if (known instanceof PDFArray) for (const field of known.asArray()) list.push(field);
	form.set(n('Fields'), list);

	const pages = doc.getPages();
	const views = new Map<number, ReturnType<typeof visiblePage>>();
	const added = new Map<number, PDFRef[]>();
	const groups = new Map<string, { ref: PDFRef; dict: PDFDict; kids: PDFArray; plain: boolean }>();
	const text = (value: string) => PDFHexString.fromText(value);

	for (const field of fields) {
		const page = pages[field.page];
		if (!page) throw new ToolError('A field is on a page this PDF doesn’t have.');
		const view = views.get(field.page) ?? visiblePage(page, field.page);
		views.set(field.page, view);
		const { kind } = field;
		const { rotation } = view;
		const area = fitArea(field, view);
		const a = displayToPdf(view.geometry, area.x, area.y);
		const b = displayToPdf(view.geometry, area.x + area.w, area.y + area.h);
		const name = field.name.trim();
		const label = field.label.trim() || name;
		const look = (on: boolean) =>
			context.register(
				context.flateStream(drawing(kind, area.w, area.h, outline, on), {
					Type: 'XObject', Subtype: 'Form', BBox: [0, 0, area.w, area.h], Matrix: turned(rotation, area.w, area.h), Resources: { Font: { Helv: fonts.get(n('Helv'))! } }
				})
			);
		const settings: Record<string, unknown> = {};
		if (rotation) settings.R = rotation;
		if (outline) settings.BC = [0.4];
		const widget = context.obj({
			Type: 'Annot', Subtype: 'Widget', F: PRINT, P: page.ref,
			Rect: [Math.min(a.x, b.x), Math.min(a.y, b.y), Math.max(a.x, b.x), Math.max(a.y, b.y)],
			BS: { W: outline ? 0.75 : 0, S: 'S' }
		});
		const ref = context.nextRef();
		const setText = (dict: PDFDict, key: string, value: string) => dict.set(n(key), PDFString.of(value));
		if (kind === 'check' || kind === 'choice') {
			setText(widget, 'DA', '/ZaDb 0 Tf 0 g');
			widget.set(n('AS'), n('Off'));
			widget.set(n('MK'), context.obj({ ...settings, CA: PDFString.of(kind === 'check' ? '4' : 'l') } as never));
		} else {
			setText(widget, 'DA', `/Helv ${pdfNumber(Math.max(0, field.size))} Tf 0 g`);
			widget.set(n('MK'), context.obj(settings as never));
			widget.set(n('AP'), context.obj({ N: look(false) }));
		}
		const flags = field.required ? REQUIRED : 0;
		if (kind === 'choice') {
			let group = groups.get(name);
			if (!group) {
				const members = fields.filter((other) => other.kind === 'choice' && other.name.trim() === name);
				const kids = context.obj([]);
				const dict = context.obj({ FT: 'Btn', T: text(name), TU: text(label), Ff: RADIO | NO_TOGGLE_TO_OFF | (members.some((other) => other.required) ? REQUIRED : 0), V: 'Off', Kids: kids });
				group = { ref: context.register(dict), dict, kids, plain: members.every((other) => PLAIN.test(other.option.trim()) && other.option.trim() !== 'Off') };
				// Names inside a PDF are plain letters. Anything else is listed separately, and buttons go by number.
				if (!group.plain) dict.set(n('Opt'), context.obj(members.map((other) => text(other.option.trim()))));
				groups.set(name, group);
				list.push(group.ref);
			}
			const state = n(group.plain ? field.option.trim() : String(group.kids.size()));
			const states = context.obj({ Off: look(false) });
			states.set(state, look(true));
			widget.set(n('AP'), context.obj({ N: states }));
			widget.set(n('Parent'), group.ref);
			widget.set(n('TU'), text(`${label}: ${field.option.trim()}`));
			group.kids.push(ref);
		} else {
			widget.set(n('T'), text(name));
			widget.set(n('TU'), text(label));
			if (kind === 'check') {
				widget.set(n('FT'), n('Btn'));
				widget.set(n('V'), n('Off'));
				widget.set(n('AP'), context.obj({ N: { Yes: look(true), Off: look(false) } }));
			} else widget.set(n('FT'), n(kind === 'select' ? 'Ch' : 'Tx'));
			if (kind === 'select') widget.set(n('Opt'), context.obj(field.options.map((option) => option.trim()).filter(Boolean).map(text)));
			const all = flags | (kind === 'multiline' ? MULTILINE : kind === 'select' ? COMBO : 0);
			if (all) widget.set(n('Ff'), PDFNumber.of(all));
			list.push(ref);
		}
		context.assign(ref, widget);
		added.set(field.page, [...(added.get(field.page) ?? []), ref]);
	}

	for (const [index, refs] of added) {
		const { node } = pages[index]!;
		const annots = context.obj([]);
		for (const item of node.Annots()?.asArray() ?? []) annots.push(item);
		for (const ref of refs) annots.push(ref);
		node.set(PDFName.Annots, annots);
		// Without a rule of its own, a page's fields are visited in this order.
		node.delete(n('Tabs'));
	}
}

/** Inside the page and big enough to use. */
export function fitArea({ x, y, w, h }: Area, page: { width: number; height: number }): Area {
	const width = Math.min(page.width, Math.max(SMALLEST_FIELD, w));
	const height = Math.min(page.height, Math.max(SMALLEST_FIELD, h));
	return { x: Math.min(page.width - width, Math.max(0, x)), y: Math.min(page.height - height, Math.max(0, y)), w: width, h: height };
}

/** Adds the fields to a fresh copy and opens the result again to make sure they are all there, in order. */
export async function makeForm(pdf: ReviewPdf, fields: NewField[], outline: boolean, name: string, signal: AbortSignal): Promise<TFile> {
	if (!fields.length) throw new ToolError('Add at least one field first.');
	if (fields.length > FIELD_LIMIT) throw new ToolError(phrase('A form can have up to {count} fields here.', { count: FIELD_LIMIT }), 'Remove some, or make two forms.');
	const doc = await loadUnlockedPdf(await bytesOf(pdf.file), pdf.file.name);
	throwIfAborted(signal);
	await flattenSignatures(doc);
	const before = existingForm(doc);
	addFields(doc, fields, outline);
	const file = await checkedPdf(doc, doc.getPages(), name, signal);
	const after = existingForm(await loadUnlockedPdf(await bytesOf(file), name));
	const names = new Set(fields.map((field) => field.name.trim()));
	if (after.count !== before.count + names.size || [...names].some((field) => !after.names.has(field))) throw new ToolError('The saved form didn’t hold every field, so it wasn’t kept.', 'Save it again in the app that made it, then try that copy.');
	return file;
}

// ── Finding places to fill in ──────────────────────────────────────────────

export interface PageText extends Area {
	text: string;
}

/** Joins the pieces a PDF splits its text into. Wide gaps, as between columns, stay gaps. */
export function textRuns(pieces: PageText[]): PageText[] {
	const runs: PageText[] = [];
	for (const piece of [...pieces].filter(({ text }) => text.trim()).sort((a, b) => a.y - b.y || a.x - b.x)) {
		const run = runs.findLast((r) => Math.abs(r.y + r.h - piece.y - piece.h) < Math.max(r.h, piece.h) * 0.35 && piece.x >= r.x - 1 && piece.x - r.x - r.w < Math.max(r.h, piece.h) * 0.9);
		if (!run) {
			runs.push({ ...piece });
			continue;
		}
		const gap = piece.x - run.x - run.w;
		run.text += `${gap > run.h * 0.12 && !/\s$/.test(run.text) ? ' ' : ''}${piece.text}`;
		run.w = Math.max(run.w, piece.x + piece.w - run.x);
	}
	return runs;
}

const tidy = (text: string) =>
	text
		.replace(/[_.…]{3,}/g, ' ')
		.replace(/\s+/g, ' ')
		.replace(/(^|[^\s:*])[\s:*]+$/, '$1')
		.trim();

const overlap = (a0: number, a1: number, b0: number, b1: number) => Math.min(a1, b1) - Math.max(a0, b0);

/** The printed text that says what a field is for: beside a tick box, above or in front of anything else. */
export function labelFor(runs: PageText[], area: Area, kind: FieldKind): string {
	const { x, y, w, h } = area;
	const right = x + w;
	const bottom = y + h;
	const line = runs.filter((run) => overlap(y, bottom, run.y, run.y + run.h) > Math.min(h, run.h) * 0.5);
	const nearest = (list: PageText[], distance: (run: PageText) => number, limit: number) => {
		// A number in front of a question is as far away as the question.
		const [best] = list.map((run) => ({ run, d: distance(run) })).filter(({ d }) => d >= -2 && d <= limit).sort((a, b) => Math.round(a.d) - Math.round(b.d) || Math.abs(a.run.x - x) - Math.abs(b.run.x - x));
		return best && tidy(best.run.text);
	};
	if (kind === 'check' || kind === 'choice') return nearest(line, (run) => run.x - right, 40) || nearest(line, (run) => x - run.x - run.w, 40) || '';
	const above = runs.filter((run) => overlap(x - 24, right, run.x, run.x + run.w) > 0 && run.x < x + w / 2);
	return nearest(line, (run) => x - run.x - run.w, 12) || nearest(above, (run) => y - run.y - run.h, 26) || nearest(line, (run) => x - run.x - run.w, 180) || '';
}

export interface Blank extends Area {
	kind: FieldKind;
	label: string;
	/** Buttons that belong together, with the question they answer. */
	group?: number;
	question?: string;
}

/** Every shape on the page that is drawn rather than used to hide something, in displayed points. */
function shapesOn(page: PDFPage, view: ReturnType<typeof visiblePage>): (Area & Pick<Part, 'lines' | 'curves'>)[] {
	const shapes: (Area & Pick<Part, 'lines' | 'curves'>)[] = [];
	let work = 0;
	const visit = (bytes: Uint8Array, resources: PDFDict | undefined, matrix: Matrix, depth: number) => {
		// Forms that draw others many times over multiply quickly.
		if ((work += bytes.length + 10_000) > 40_000_000) return;
		const pen = new Pen(matrix);
		readContent(bytes, (op) => {
			pen.apply(op);
			if (op.name === 'Do' && typeof op.args[0] === 'string' && depth < 6) {
				const objects = resources?.lookup(n('XObject'));
				const form = objects instanceof PDFDict ? objects.lookup(n(op.args[0].slice(1))) : undefined;
				if (!(form instanceof PDFStream) || form.dict.lookup(n('Subtype')) !== n('Form')) return;
				const inner = decodeStream(form);
				const own = form.dict.lookup(PDFName.Resources);
				if (inner) visit(inner.bytes, own instanceof PDFDict ? own : resources, multiply(matrixIn(numbersIn(form.dict.lookup(n('Matrix')))) ?? IDENTITY, pen.matrix), depth + 1);
			}
			if (!ENDS_PATH.has(op.name)) return;
			if (pen.path && !pen.path.clips && op.name !== 'n') for (const { box, lines, curves } of pen.path.parts) if (shapes.length < 20_000) shapes.push({ ...shown(box, view.geometry), lines, curves });
			pen.path = undefined;
		});
	};
	visit(joinContents(page.node.Contents()).bytes, page.node.Resources(), IDENTITY, 0);
	return shapes;
}

function shown(box: Box, geometry: PageGeometry): Area {
	const a = pdfToDisplay(geometry, box.left, box.top);
	const b = pdfToDisplay(geometry, box.right, box.bottom);
	const x = Math.min(a.x, b.x);
	const y = Math.min(a.y, b.y);
	const turned = geometry.rotation % 180 !== 0;
	return { x, y, w: turned ? heightOf(box) : widthOf(box), h: turned ? widthOf(box) : heightOf(box) };
}

const inside = (inner: Area, outer: Area, slack = 1) =>
	inner.x >= outer.x - slack && inner.y >= outer.y - slack && inner.x + inner.w <= outer.x + outer.w + slack && inner.y + inner.h <= outer.y + outer.h + slack;

/** Empty boxes, circles and writing lines on a page, each with the text printed next to it. */
export function findBlanks(page: PDFPage, index: number, pieces: PageText[]): Blank[] {
	const view = visiblePage(page, index);
	const runs = textRuns(pieces);
	const whole = view.width * view.height;
	const shapes = shapesOn(page, view);
	const written = (area: Area) => runs.some((run) => overlap(area.x + 1, area.x + area.w - 1, run.x, run.x + run.w) > 0 && overlap(area.y + 1, area.y + area.h - 1, run.y + run.h * 0.2, run.y + run.h * 0.9) > 0);
	const found: Blank[] = [];
	const add = (blank: Blank) => {
		// Boxes are often drawn twice, once for the fill and once for the outline.
		if (!found.some((other) => inside(blank, other, 2) || inside(other, blank, 2))) found.push(blank);
	};
	const boxes = shapes.filter((s) => s.lines >= 3 && !s.curves && s.w >= SMALLEST_FIELD && s.h >= SMALLEST_FIELD && s.w * s.h < whole * 0.5);
	const circles = shapes.filter((s) => s.curves >= 4 && !s.lines && s.w >= SMALLEST_FIELD && s.w <= 24 && Math.abs(s.w - s.h) < 1.5);
	const rules = shapes.filter((s) => s.h <= 1.5 && s.w >= 60 && s.w < view.width * 0.95);
	for (const { x, y, w, h } of circles) if (!written({ x, y, w, h })) add({ x, y, w, h, kind: 'choice', label: '' });
	for (const { x, y, w, h } of boxes.sort((a, b) => a.w * a.h - b.w * b.h)) {
		const area = { x, y, w, h };
		if (written(area)) continue;
		if (w <= 24 && h <= 24 && Math.abs(w - h) < 4) add({ ...area, kind: 'check', label: '' });
		else if (w >= 30 && h >= 12 && h < view.height * 0.4) add({ ...area, kind: h > 44 ? 'multiline' : 'text', label: '' });
	}
	for (const rule of rules) {
		const area = { x: rule.x, y: rule.y - 18, w: rule.w, h: 17 };
		// A line under a heading or a table row has text on it already.
		if (area.y > 0 && !written(area) && !found.some((other) => overlap(other.x, other.x + other.w, area.x, area.x + area.w) > 4 && overlap(other.y - 2, other.y + other.h + 2, area.y, area.y + area.h) > 0)) add({ ...area, kind: 'text', label: '' });
	}
	for (const blank of found) blank.label = labelFor(runs, blank, blank.kind);
	groupChoices(found, runs);
	return found.sort((a, b) => (Math.abs(a.y + a.h / 2 - b.y - b.h / 2) < 8 ? a.x - b.x : a.y - b.y));
}

/** Circles on one line that answer the same question. */
interface Row {
	circles: Blank[];
	/** What is printed in front of them, other than answers. */
	front: PageText[];
	/** Without answers printed beside them, every row is a question. Headings above say what the circles stand for. */
	table: boolean;
	/** What follows the last circle of a table. */
	after?: PageText;
}

const endOf = (area: Area) => area.x + area.w;
const middleOf = (area: Area) => area.y + area.h / 2;

/** Splits a line of circles by the text before, between and after them. `pitch`: how far the next line is. Their answers become labels and go into `answers`. */
function rowsOn(line: Blank[], runs: PageText[], pitch: number, answers: Set<PageText>): Row[] {
	const first = line[0]!;
	const beside = runs.filter((run) => overlap(first.y, first.y + first.h, run.y, run.y + run.h) > Math.min(first.h, run.h) * 0.5).sort((a, b) => a.x - b.x);
	/** What is printed in front of a circle and behind the one before it. */
	const gapAt = (texts: PageText[], i: number) => texts.filter((run) => (!i || run.x > line[i - 1]!.x) && (i === line.length || run.x < line[i]!.x));
	const gaps = Array.from({ length: line.length + 1 }, (_, i) => gapAt(beside, i));
	const table = gaps.slice(1, -1).some((gap) => !gap.length);
	const spaceBefore = (i: number) => (gaps[i]!.length ? line[i]!.x - endOf(gaps[i]!.at(-1)!) : Infinity);
	const spaceAfter = (i: number) => (gaps[i + 1]!.length ? gaps[i + 1]![0]!.x - endOf(line[i]!) : Infinity);
	// Answers are printed behind their circles, unless they are closer to the next one.
	const behind = line.length > 1 ? line.slice(1).reduce((sum, _, i) => sum + spaceBefore(i + 1) - spaceAfter(i), 0) >= 0 : spaceAfter(0) <= 40 || spaceBefore(0) > 40;
	for (const [i, circle] of line.entries()) {
		const answer = table || (behind ? spaceAfter(i) : spaceBefore(i)) > 40 ? undefined : behind ? gaps[i + 1]![0] : gaps[i]!.at(-1);
		circle.label = answer ? tidy(answer.text) : '';
		if (answer) answers.add(answer);
	}
	const rows: Row[] = [];
	let from = 0;
	for (let i = 1; i <= line.length; i++) {
		const next = line[i];
		const gap = gaps[i]!;
		if (next && next.x - line[i - 1]!.x <= 260) {
			const text = (behind ? gap.at(-1) : gap[0])?.text ?? '';
			// More than the answer: another question, but not a note such as “(go to 5)”.
			const asks = table ? gap.length > 0 : gap.length > 1 && !text.startsWith('(') && (/[:?]\s*$/.test(text) || (i - from > 1 && line.length - i > 1));
			const again = !!next.label && line.slice(from, i).some(({ label }) => label === next.label);
			const headed = !table && !gaps[0]!.length && runs.some((run) => Math.abs(run.x - next.x) < 8 && next.y - run.y - run.h > -2 && next.y - run.y - run.h < 26);
			if (!asks && !again && !headed) continue;
		}
		// What a table asks can take several lines.
		const front = table ? gapAt(runs.filter((run) => beside.includes(run) || Math.abs(middleOf(run) - middleOf(first)) < pitch / 2), from) : gaps[from]!;
		rows.push({ circles: line.slice(from, i), front: front.filter((run) => !answers.has(run)), table, after: next ? undefined : gap[0] });
		from = i;
	}
	return rows;
}

/** Circles in a row answer the same question, and so do those below them, until another question is printed. */
function groupChoices(found: Blank[], runs: PageText[]) {
	const lines: Blank[][] = [];
	// Far more than a form can have here. Each is compared with those above it.
	for (const circle of found.filter((blank) => blank.kind === 'choice').sort((a, b) => a.y - b.y || a.x - b.x).slice(0, FIELD_LIMIT * 4)) {
		const line = lines.find(([other]) => Math.abs(other!.y - circle.y) < 4 && Math.abs(other!.w - circle.w) < 2);
		if (line) line.push(circle);
		else lines.push([circle]);
	}
	const answers = new Set<PageText>();
	const rows = lines.flatMap((line, i) => {
		const pitch = Math.min(...[lines[i - 1], lines[i + 1]].flatMap((other) => (other ? [Math.abs(other[0]!.y - line[0]!.y)] : [])), 40);
		return rowsOn(line.sort((a, b) => a.x - b.x), runs, pitch, answers);
	});
	const others = runs.filter((run) => !answers.has(run));
	/** The next circle above in the same column. */
	const overOf = (circle: Blank, before: Blank[], most: number) => before.findLast((other) => Math.abs(other.x - circle.x) < 4 && Math.abs(other.w - circle.w) < 2 && circle.y - other.y > 4 && circle.y - other.y < most);
	// Text in front of one circle after the other is a column of its own.
	const singles = new Map(rows.filter(({ circles }) => circles.length === 1).map((row) => [row.circles[0]!, row]));
	const column = [...singles.keys()];
	const apart = [...singles].flatMap(([circle, row]) => {
		const other = singles.get(overOf(circle, column, 44)!);
		return row.front.length && other?.front.length ? [row, other] : [];
	});
	for (const row of apart) row.front = [];

	let count = 0;
	const headings = new Map<Blank, { text: string; y: number }>();
	for (const [i, { circles, front, after, table }] of rows.entries()) {
		const first = circles[0]!;
		const before = rows.slice(0, i).flatMap((row) => row.circles);
		const over = circles.map((circle) => overOf(circle, before, table ? 80 : 44));
		const from = Math.max(...over.map((other) => (other ? other.y + other.h : -Infinity)));
		const near = [...front].sort((a, b) => endOf(a) - endOf(b)).at(-1);
		// In front of the row, or above it. An answer that goes on in a second line starts further right than its circle.
		const asked =
			table ||
			(near && (circles.length > 1 || first.x - endOf(near) < 180)) ||
			others.some((run) => middleOf(run) > from && middleOf(run) < first.y && run.x < first.x + first.w / 2 && endOf(run) > first.x - 180);
		if (!asked && over.every((other) => other !== undefined)) {
			for (const [k, circle] of circles.entries()) Object.assign(circle, { group: over[k]!.group, question: over[k]!.question });
			continue;
		}
		if (table) {
			const columns = circles.map((circle, k) => {
				const known = over[k] && headings.get(over[k]!);
				if (known) return known;
				const texts = others.filter((run) => first.y - run.y - run.h > -2 && first.y - run.y < 50 && circles.every((other) => overlap(run.x, endOf(run), other.x - 8, endOf(other) + 8) > 0 === (other === circle)));
				return { text: tidy(texts.sort((a, b) => a.y - b.y).map((run) => run.text).join(' ')), y: Math.min(first.y, ...texts.map((run) => run.y)) };
			});
			if (new Set(columns.map(({ text }) => text).filter(Boolean)).size === circles.length)
				for (const [k, circle] of circles.entries()) {
					headings.set(circle, columns[k]!);
					circle.label = columns[k]!.text;
				}
		}
		const lead = near ? front.filter((run) => Math.abs(run.x - near.x) < 3).sort((a, b) => a.y - b.y) : table && after ? [after] : [];
		const question = tidy(lead.map((run) => run.text).join(' ')) || labelFor(others, { ...first, y: headings.get(first)?.y ?? first.y }, 'text');
		for (const circle of circles) Object.assign(circle, { group: count, question });
		count++;
	}
}

/** Automatic text fills the height of a field, which looks huge in most of them. */
export const textSize = (height: number) => (height < 17 ? 0 : 12);

/** A name nobody uses yet, close to the wanted one. Names can't hold full stops. */
export function freeName(wanted: string, used: ReadonlySet<string>, fallback: string): string {
	const base = wanted.replace(/\./g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60).trim() || fallback;
	let name = base;
	for (let i = 2; used.has(name); i++) name = `${base} ${i}`;
	return name;
}

/** Fields for the blanks on a page, named after the text next to them. */
export function fieldsFrom(blanks: Blank[], page: number, used: ReadonlySet<string>, fallbacks: Record<FieldKind, string>, newId: () => string): NewField[] {
	const names = new Set(used);
	const groups = new Map<number, { id: string; name: string; label: string; options: Set<string> }>();
	return blanks.map(({ kind, label, group, question, x, y, w, h }) => {
		const field: NewField = { id: newId(), kind, page, x, y, w, h, name: '', label, required: false, options: [], option: '', size: textSize(h) };
		if (kind === 'choice') {
			let own = groups.get(group!);
			if (!own) {
				own = { id: newId(), name: freeName(question ?? '', names, fallbacks.choice), label: question ?? '', options: new Set() };
				groups.set(group!, own);
				names.add(own.name);
			}
			field.option = freeName(label, own.options, String(own.options.size + 1));
			own.options.add(field.option);
			field.group = own.id;
			field.name = own.name;
			field.label = own.label;
		} else {
			field.name = freeName(label, names, fallbacks[kind]);
			names.add(field.name);
		}
		return field;
	});
}
