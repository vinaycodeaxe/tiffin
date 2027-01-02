/**
 * What a PDF can do by itself, or when somebody clicks or types in it: run scripts, start programs, open web pages, send
 * what's filled in, and hand over files. It's only read, and nothing ever runs.
 */
import { PDFArray, PDFDict, PDFDocument, PDFHexString, PDFInvalidObject, PDFName, PDFNumber, PDFRef, PDFStream, PDFString, type PDFObject } from '@cantoo/pdf-lib';
import { phrase, uiLabel, type UiMessage } from '@tiffin/core';
import { canRun } from '../../lib/email';
import { hasSealedObjects } from '../../lib/pdf';
import { decodeStream, joinBytes } from '../../lib/pdf-content';
import { defanged } from '../addresses';
import { attributes, tagsIn, textOf } from '../macros/xml';
import { UNSEEN } from '../unseen';
import { meaning, parts, type Ability, type Meaning } from './scripts';

export type Kind =
	| 'script'
	/** Starts a program, or opens a file with one. */
	| 'program'
	| 'web'
	/** Sends what's in the form. */
	| 'send'
	/** Opens another PDF, or a file that's inside this one. */
	| 'file' | 'inside'
	/** Fills in the form from a file. */
	| 'fill'
	/** Takes part of what it shows from somewhere else. */
	| 'load';
export type When =
	/** By itself. */
	| 'open' | 'page' | 'close' | 'save' | 'print'
	/** Because of what somebody does. */
	| 'over' | 'type' | 'click' | 'mark'
	/** Nothing in the file leads there. */
	| 'loose';
export interface Place {
	/** From 1. */
	page: number | null;
	/** Of the field, the bookmark or the script. */
	name: string;
}
export interface Action {
	kind: Kind;
	when: When;
	/** The code, the address or the file. */
	text: string;
	/** Of a script. */
	script?: Meaning;
	places: Place[];
	/** There can be more places than the list has. */
	count: number;
}
export interface Spot extends Place {
	/** Where it is on the page, in the page's own units: left, bottom, right, top. */
	box: number[];
}
export interface Link {
	address: string;
	places: Spot[];
	count: number;
	/** The largest share of a page that it covers, from 0 to 1, and that page. */
	covers: number;
	on: number | null;
}
export interface Inside {
	/** Empty when it has none. */
	name: string;
	size: number | null;
	/** It can run a program when it's opened. */
	runs: boolean;
	page: number | null;
}
export interface Sign {
	id: 'program' | 'opens' | 'server' | 'hands' | 'runs' | 'behind' | 'masked' | 'cover' | 'hidden' | 'net' | 'sends' | 'other' | 'link' | 'unseen';
	/** What the link checker calls it. */
	title?: UiMessage;
	text: UiMessage;
}
export interface Report {
	actions: Action[];
	links: Link[];
	files: Inside[];
	signs: Sign[];
	/** How many parts can't be read, and whether one of them can hold others. */
	unread: number;
	sealed: boolean;
	/** There was more than this looks at. */
	cut: boolean;
}

/** More than anybody reads, and than any honest PDF has. */
const MOST = { actions: 3000, links: 5000, places: 500, files: 1000, annotations: 100_000, marks: 100_000, tags: 20_000, code: 200_000, name: 300, form: 20_000_000, library: 2_000_000, unpacked: 60_000_000 };
const DEEP = 40;

const KINDS = new Map<string, Kind>([['JavaScript', 'script'], ['Rendition', 'script'], ['Launch', 'program'], ['URI', 'web'], ['SubmitForm', 'send'], ['ImportData', 'fill'], ['GoToR', 'file'], ['GoToE', 'inside']]);
/** The letters of what an action waits for. */
const OF_FILE: Record<string, When> = { WC: 'close', WS: 'save', DS: 'save', WP: 'print', DP: 'print' };
const OF_PAGE: Record<string, When> = { O: 'page', C: 'page' };
const OF_PLACE: Record<string, When> = { K: 'type', F: 'type', V: 'type', C: 'type', PO: 'page', PV: 'page', PC: 'page', PI: 'page', E: 'over', X: 'over', D: 'click', U: 'click', Fo: 'click', Bl: 'click' };
const OF_XFA: [When, RegExp][] = [
	['open', /^(?:initialize|ready|docReady|preOpen|postOpen)$/i],
	['page', /^layoutReady$/i],
	['save', /^(?:pre|post)Save$/i],
	['print', /^(?:pre|post)Print$/i],
	['close', /^docClose$/i],
	['click', /^(?:click|mouseDown|mouseUp|(?:pre|post)(?:Submit|Execute|Sign))$/i],
	['over', /^mouse(?:Enter|Exit)$/i]
];
/** What counts in such a form. */
const OF_FORM: ReadonlySet<string> = new Set(['event', 'variables', 'calculate', 'validate', 'script', 'submit']);
/** Nobody has to do anything for these. */
export const ITSELF: ReadonlySet<When> = new Set<When>(['open', 'page', 'close', 'save', 'print']);

const n = PDFName.of;
const safely = <T>(read: () => T): T | undefined => {
	try {
		return read();
	} catch {
		return undefined;
	}
};
/** Characters that nobody sees, or that turn the text after them round: "invoice[…]fdp.exe" then looks like "invoiceexe.pdf". */
const INVISIBLE = /[\0-\x08\x0b\x0c\x0e-\x1f\x7f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g;
export const plainly = (text: string) => text.replace(INVISIBLE, '');
/** In code they stay, where they can be seen. */
const openly = (code: string) => code.replace(INVISIBLE, (letter) => `\\u${letter.charCodeAt(0).toString(16).padStart(4, '0')}`);
/** Texts have a mark in front when they aren't in Latin letters. */
function decode(bytes: Uint8Array): string {
	const [a, b] = bytes;
	const wide = a === 0xfe && b === 0xff ? 'utf-16be' : a === 0xff && b === 0xfe ? 'utf-16le' : undefined;
	if (wide) return new TextDecoder(wide).decode(bytes);
	return safely(() => new TextDecoder('utf-8', { fatal: true }).decode(bytes)) ?? new TextDecoder('windows-1252').decode(bytes);
}
const dictIn = (value: PDFObject | undefined): PDFDict | undefined => (value instanceof PDFStream ? value.dict : value instanceof PDFDict ? value : undefined);
const look = (dict: PDFDict | undefined, key: string): PDFObject | undefined => safely(() => dict?.lookup(n(key)));
function* each(list: PDFObject | undefined): Generator<PDFObject> {
	if (list instanceof PDFArray)
		for (let i = 0; i < list.size(); i++) {
			const item = safely(() => list.lookup(i));
			if (item) yield item;
		}
}
/** How a part begins that pdf-lib can't read. */
function rawStart(part: PDFInvalidObject): string {
	const bytes = new Uint8Array(part.sizeInBytes());
	part.copyBytesInto(bytes, 0);
	return new TextDecoder('latin1').decode(bytes.subarray(0, 4096));
}
/** Left, bottom, right, top. They can come the other way round. */
function boxIn(list: PDFObject | undefined): number[] {
	const side = (i: number) => {
		const own = list instanceof PDFArray && i < list.size() ? safely(() => list.lookup(i)) : undefined;
		return own instanceof PDFNumber ? own.asNumber() : 0;
	};
	const [a, b, c, d] = [side(0), side(1), side(2), side(3)];
	return [Math.min(a, c), Math.min(b, d), Math.max(a, c), Math.max(b, d)];
}

export function inspectActions(doc: PDFDocument, bytes: Uint8Array): Report {
	const { catalog, context } = doc;
	const actions = new Map<string, Action>();
	const links = new Map<string, Link>();
	const files: Inside[] = [];
	/** Each action, with what it was found to wait for. */
	const seen = new Map<PDFDict, Set<When>>();
	/** Files, and what they're made of. */
	const known = new Set<PDFObject>();
	const unpacked = new Map<PDFStream, string>();
	/** One action can be used in a hundred thousand places, and is read once. So is the name of a field. */
	const facts = new Map<PDFDict, { kind: Kind | undefined; text: string }>();
	const numbers = new Map<string, number>();
	const fieldNames = new Map<PDFDict, string>();
	let work = 0;
	let unread = 0;
	let cut = false;

	/** What a stream holds. All of them together are only unpacked up to a limit. */
	function unpack(stream: PDFStream): Uint8Array {
		const result = work < MOST.unpacked ? decodeStream(stream) : undefined;
		if (result && !result.large) work += result.bytes.length;
		if (!result || result.large || !result.whole) unread++;
		return result?.bytes ?? new Uint8Array();
	}
	function textIn(value: PDFObject | undefined, most = 5000): string {
		if (value instanceof PDFName) return value.decodeText();
		if (value instanceof PDFString || value instanceof PDFHexString) {
			const own = value.asString();
			// A letter takes up to four of these.
			const short = own.length <= most * 4 ? value : value instanceof PDFString ? PDFString.of(own.slice(0, most * 4)) : PDFHexString.of(own.slice(0, most * 4));
			return (safely(() => decode(short.asBytes())) ?? '').slice(0, most);
		}
		if (!(value instanceof PDFStream)) return '';
		let text = unpacked.get(value);
		if (text === undefined) {
			text = decode(unpack(value).subarray(0, MOST.code * 2)).slice(0, MOST.code);
			unpacked.set(value, text);
		}
		return text.slice(0, most);
	}
	/** A file's name, which each system can have in its own way. */
	function fileIn(spec: PDFObject | undefined): string {
		const dict = dictIn(spec);
		if (!dict) return spec instanceof PDFName ? '' : plainly(textIn(spec));
		for (const key of ['UF', 'F', 'Unix', 'Mac', 'DOS']) {
			const name = plainly(textIn(look(dict, key)));
			if (name) return name;
		}
		return '';
	}
	/** A field's whole name, from the group that it's in down to itself. */
	function nameOf(field: PDFDict): string {
		const found = fieldNames.get(field);
		if (found !== undefined) return found;
		const names: string[] = [];
		for (let at: PDFDict | undefined = field, depth = 0; at && depth < 20; at = dictIn(look(at, 'Parent')), depth++) {
			const own = textIn(look(at, 'T'), MOST.name);
			if (own) names.unshift(own);
		}
		const name = plainly(names.join('.')).slice(0, MOST.name);
		fieldNames.set(field, name);
		return name;
	}

	function add(kind: Kind, when: When, text: string, place: () => Place) {
		let number = numbers.get(text);
		if (number === undefined) numbers.set(text, (number = numbers.size));
		const key = `${kind} ${when} ${number}`;
		let action = actions.get(key);
		if (!action) {
			if (actions.size >= MOST.actions) return void (cut = true);
			actions.set(key, (action = { kind, when, text, ...(kind === 'script' ? { script: meaning(text) } : {}), places: [], count: 0 }));
		}
		action.count++;
		if (action.places.length >= MOST.places) return;
		const { page, name } = place();
		if (!action.places.some((own) => own.page === page && own.name === name)) action.places.push({ page, name });
	}
	const base = textIn(look(dictIn(look(catalog, 'URI')), 'Base'));
	function addLink(address: string, place: () => Place, box: number[], covers: number) {
		const whole = base && !/^[a-z][a-z\d+.-]*:/i.test(address) ? base + address : address;
		let link = links.get(whole);
		if (!link) {
			if (links.size >= MOST.links) return void (cut = true);
			links.set(whole, (link = { address: whole, places: [], count: 0, covers: 0, on: null }));
		}
		link.count++;
		if (covers > link.covers) [link.covers, link.on] = [covers, place().page];
		if (link.places.length < MOST.places) link.places.push({ ...place(), box });
	}

	function factsOf(dict: PDFDict): { kind: Kind | undefined; text: string } {
		let own = facts.get(dict);
		if (own) return own;
		const kind = KINDS.get(textIn(look(dict, 'S'), 50));
		let text = '';
		if (kind === 'web') text = plainly(textIn(look(dict, 'URI')));
		else if (kind === 'script') {
			const code = textIn(look(dict, 'JS'), MOST.code);
			if (code.length === MOST.code) cut = true;
			text = openly(code.replace(/\r\n?/g, '\n'));
		} else if (kind === 'program') {
			const windows = dictIn(look(dict, 'Win'));
			text = [fileIn(look(dict, 'F')) || fileIn(look(windows, 'F')), fileIn(look(windows, 'P'))].filter(Boolean).join(' ');
		} else if (kind === 'inside') text = fileIn(look(dictIn(look(dict, 'T')), 'N')) || fileIn(look(dict, 'F'));
		else if (kind) text = fileIn(look(dict, 'F'));
		facts.set(dict, (own = { kind, text }));
		return own;
	}

	/** One action, and those that come after it. */
	function read(dict: PDFDict | undefined, when: When, place: () => Place, box: number[] = [], covers = 0, depth = 0) {
		if (!dict || depth > DEEP) return;
		const before = seen.get(dict) ?? new Set<When>();
		const first = !before.has(when);
		seen.set(dict, before.add(when));
		const { kind, text } = factsOf(dict);
		// What opens with a click is a link, and those have a list of their own.
		if (kind === 'web' && !ITSELF.has(when) && when !== 'over') addLink(text, place, box, covers);
		else if (kind && (kind !== 'script' || text.trim())) add(kind, when, text, place);
		if (!first) return;
		const next = look(dict, 'Next');
		if (next instanceof PDFArray) for (const item of each(next)) read(dictIn(item), when, place, box, covers, depth + 1);
		else read(dictIn(next), when, place, box, covers, depth + 1);
	}
	function waiting(holder: PDFDict, map: Record<string, When>, place: () => Place) {
		const list = dictIn(look(holder, 'AA'));
		if (list) for (const [key, when] of Object.entries(map)) read(dictIn(look(list, key)), when, place);
	}
	const nodes = new Set<PDFDict>();
	function* tree(node: PDFDict | undefined, depth = 0): Generator<[string, PDFObject]> {
		if (!node || nodes.has(node) || depth > DEEP) return;
		nodes.add(node);
		let name = '';
		let odd = true;
		for (const item of each(look(node, 'Names'))) {
			if (odd) name = plainly(textIn(item, MOST.name));
			else yield [name, item];
			odd = !odd;
		}
		for (const kid of each(look(node, 'Kids'))) yield* tree(dictIn(kid), depth + 1);
	}
	/** A file can be there once for each system. */
	const dataOf = (spec: PDFDict) => {
		const own = dictIn(look(spec, 'EF'));
		return ['F', 'UF', 'Unix', 'Mac', 'DOS'].map((key) => look(own, key)).filter((item): item is PDFStream => item instanceof PDFStream);
	};
	function addFile(value: PDFObject | undefined, page: number | null, title = '') {
		const spec = dictIn(value);
		if (spec && known.has(spec)) return;
		if (!spec?.has(n('EF'))) {
			// It can also name a file that's somewhere else.
			const other = fileIn(value);
			if (!other) unread++;
			else if (page !== null) add('file', 'click', other, () => ({ page, name: '' }));
			return;
		}
		const streams = dataOf(spec);
		for (const own of [spec, ...streams]) known.add(own);
		if (files.length >= MOST.files) return void (cut = true);
		const size = look(dictIn(look(streams[0]?.dict, 'Params')), 'Size');
		const name = (fileIn(spec) || title).slice(0, MOST.name);
		files.push({ name, size: size instanceof PDFNumber ? size.asNumber() : null, runs: canRun(name.trim()), page });
	}

	// 1. The file itself. Instead of an action, it can have the place where it opens.
	read(dictIn(look(catalog, 'OpenAction')), 'open', () => ({ page: null, name: '' }));
	waiting(catalog, OF_FILE, () => ({ page: null, name: '' }));
	const names = dictIn(look(catalog, 'Names'));
	for (const [name, script] of tree(dictIn(look(names, 'JavaScript')))) read(dictIn(script), 'open', () => ({ page: null, name }));
	for (const [name, spec] of tree(dictIn(look(names, 'EmbeddedFiles')))) addFile(spec, null, name);
	for (const spec of each(look(catalog, 'AF'))) addFile(spec, null);

	// 2. Its pages, and what lies on them.
	const placed = new Set<PDFDict>();
	let annotations = 0;
	for (const [i, page] of (safely(() => doc.getPages()) ?? []).entries()) {
		const number = i + 1;
		waiting(page.node, OF_PAGE, () => ({ page: number, name: '' }));
		for (const spec of each(look(page.node, 'AF'))) addFile(spec, number);
		const sheet = safely(() => page.getCropBox());
		for (const item of each(look(page.node, 'Annots'))) {
			if (annotations++ >= MOST.annotations) {
				cut = true;
				break;
			}
			const own = dictIn(item);
			if (!own) continue;
			placed.add(own);
			const box = boxIn(look(own, 'Rect'));
			const covers = sheet ? shared(box[0]!, box[2]!, sheet.x, sheet.width) * shared(box[1]!, box[3]!, sheet.y, sheet.height) : 0;
			const place = () => ({ page: number, name: nameOf(own) });
			for (const key of ['A', 'PA']) read(dictIn(look(own, key)), 'click', place, box, covers);
			waiting(own, OF_PLACE, place);
			if (textIn(look(own, 'Subtype'), 50) === 'FileAttachment') addFile(look(own, 'FS'), number);
			for (const [name, spec] of tree(dictIn(look(dictIn(look(own, 'RichMediaContent')), 'Assets')))) addFile(spec, number, name);
		}
	}

	// 3. Its form. A field can have parts, and those on a page were read there.
	const form = dictIn(look(catalog, 'AcroForm'));
	const asked = new Set<PDFDict>();
	const fields = (list: PDFObject | undefined, depth: number) => {
		for (const item of each(list)) {
			const field = dictIn(item);
			if (!field || asked.has(field) || depth > DEEP) continue;
			asked.add(field);
			if (!placed.has(field)) {
				read(dictIn(look(field, 'A')), 'click', () => ({ page: null, name: nameOf(field) }));
				waiting(field, OF_PLACE, () => ({ page: null, name: nameOf(field) }));
			}
			fields(look(field, 'Kids'), depth + 1);
		}
	};
	fields(look(form, 'Fields'), 0);
	readXfa(look(form, 'XFA'));

	// 4. Its bookmarks.
	const marks = [dictIn(look(dictIn(look(catalog, 'Outlines')), 'First'))];
	const marked = new Set<PDFDict>();
	while (marks.length && marked.size < MOST.marks) {
		const mark = marks.pop();
		if (!mark || marked.has(mark)) continue;
		marked.add(mark);
		read(dictIn(look(mark, 'A')), 'mark', () => ({ page: null, name: plainly(textIn(look(mark, 'Title'), MOST.name)) }));
		marks.push(dictIn(look(mark, 'Next')), dictIn(look(mark, 'First')));
	}

	// 5. Everything else, so that nothing is missed because nobody thought of its place.
	const nowhere = () => ({ page: null, name: '' });
	const rest = (value: PDFObject, depth: number): void => {
		if (value instanceof PDFRef || depth > 8) return;
		if (value instanceof PDFArray) {
			for (const item of value.asArray()) rest(item, depth + 1);
			return;
		}
		const dict = dictIn(value);
		if (!dict) return;
		if (!seen.has(dict) && KINDS.has(textIn(look(dict, 'S'), 50)) && ['JS', 'F', 'URI', 'Win', 'T'].some((key) => dict.has(n(key)))) read(dict, 'loose', nowhere);
		if (dict.has(n('EF')) && dataOf(dict).length) addFile(dict, null);
		const model = look(dict, 'OnInstantiate');
		if (model) add('script', 'page', openly(textIn(model, MOST.code)), nowhere);
		for (const item of dict.values()) rest(item, depth + 1);
	};
	for (const [, object] of context.enumerateIndirectObjects()) {
		// A list of where the parts of the file are isn't one of them.
		if (object instanceof PDFInvalidObject) unread += Number(!/\/Type\s*\/XRef\b/.test(rawStart(object)));
		else rest(object, 0);
		if (!(object instanceof PDFStream)) continue;
		// Instead of having its data here, a stream can name the place where it is.
		const from = fileIn(look(object.dict, 'F'));
		if (from) add('load', 'page', from, nowhere);
		// Except for what's left of an XML form that another program took out.
		if (!known.has(object) && files.length < MOST.files && textIn(look(object.dict, 'Type'), 50) === 'EmbeddedFile' && !/^\s*<[\s\S]*(?:xfa\.org|adobe[.:]|xdp:)/.test(textIn(object, 1000))) files.push({ name: '', size: null, runs: false, page: null });
	}

	/** Adobe's other kind of form is XML, with scripts of its own. It can be in pieces, which only make sense together. */
	function readXfa(value: PDFObject | undefined) {
		const streams = (value instanceof PDFStream ? [value] : [...each(value)]).filter((item) => item instanceof PDFStream);
		const own = new Map<PDFStream, Uint8Array>();
		const pieces: Uint8Array[] = [];
		let size = 0;
		for (const stream of streams) {
			known.add(stream);
			if (size > MOST.form) continue;
			const piece = own.get(stream) ?? unpack(stream);
			own.set(stream, piece);
			pieces.push(piece);
			size += piece.length;
		}
		if (size > MOST.form) cut = true;

		const place = () => ({ page: null, name: 'XFA' });
		const script = (code: string, when: When) => {
			if (code.trim().length > MOST.library) cut = true;
			if (code.trim()) add('script', when, openly(code.trim().slice(0, MOST.library)), place);
		};
		let tags = 0;
		let when: When = 'type';
		let code: string | undefined;
		let depth = 0;
		try {
			const xml = textOf(joinBytes(pieces).subarray(0, MOST.form));
			const sheet = '<?xml-stylesheet';
			for (let at = xml.indexOf(sheet), end = 0; at >= 0 && tags < MOST.tags; at = xml.indexOf(sheet, end), tags++) {
				end = xml.indexOf('?>', at);
				if (end < 0) break;
				const { href } = attributes(`<x${xml.slice(at + sheet.length, end)}`);
				if (href) add('load', 'open', href, place);
			}
			for (const { name, isEnd, isEmpty, source, text } of tagsIn(xml, undefined, false)) {
				if (code !== undefined) {
					// Only what's directly in it is code. The settings have something of this name, too, with other parts in it.
					depth += isEnd ? -1 : isEmpty ? 0 : 1;
					if (depth > 0) continue;
					if (!depth) code += text;
					else {
						script(code, when);
						code = undefined;
					}
					continue;
				}
				if (!OF_FORM.has(name)) continue;
				if (!isEnd && tags++ >= MOST.tags) {
					cut = true;
					break;
				}
				if (name === 'script') {
					if (isEnd || isEmpty) continue;
					code = text;
					depth = 0;
				} else if (name === 'submit') {
					const { target } = attributes(source);
					if (target && !isEnd) add('send', when, target, place);
				} else if (isEnd || isEmpty) when = 'type';
				// Adobe calculates and checks as soon as the form is open, and again after each change. What's among the
				// variables are functions, which anything that runs then can use.
				else if (name !== 'event') when = 'open';
				else when = OF_XFA.find(([, activity]) => activity.test(attributes(source).activity ?? 'click'))?.[0] ?? 'type';
			}
			if (code !== undefined) script(code, when);
		} catch {
			// A list of entities, which can stand for anything, or letters that browsers don't know.
			cut = true;
		}
	}

	const found = {
		actions: [...actions.values()].sort((a, b) => ORDER.indexOf(a.when) - ORDER.indexOf(b.when)),
		links: [...links.values()].sort((a, b) => Number(b.covers > HALF) - Number(a.covers > HALF)),
		files: files.sort((a, b) => Number(b.runs) - Number(a.runs)),
		unread, sealed: hasSealedObjects(doc), cut
	};
	return { ...found, signs: signsOf(found, bytes) };
}

const ORDER: When[] = ['open', 'page', 'print', 'save', 'close', 'over', 'type', 'click', 'mark', 'loose'];
/** A link this large is hard to miss with a click. */
export const HALF = 0.5;
/** The share of a page's side that lies between two edges. */
const shared = (from: number, to: number, start: number, size: number) => (size > 0 ? Math.max(0, Math.min(to, start + size) - Math.max(from, start)) / size : 0);

const isWeb = (address: string) => /^(?:https?|ftp):/i.test(address);
/** On another computer, which can also be one in the same network: \\server\folder */
const isElsewhere = (place: string) => /^(?:\\\\|\/\/|[a-z][a-z\d+.-]+:\/\/)/i.test(place);
export const hostIn = (address: string): string => /^[^/\\]*[/\\]{2}([^/\\?#]*)/.exec(defanged(address))?.[1]?.replace(/^.*@/, '').slice(0, 100) || address.slice(0, 100);

const TELLING = parts('^(?:J~S|Java~Script|Open~Action|AA|Launch|URI|Embedded~Files?|Submit~Form|Import~Data|Rich~Media|Acro~Form|XFA|GoTo[RE])$');
/** Whether a name that scanners look for has letters written as numbers, such as /J#53 for /JS. PDF programs don't mind. */
function masks(bytes: Uint8Array): boolean {
	const named = (byte: number | undefined) => byte !== undefined && byte > 32 && byte < 127 && !'/()<>[]{}%'.includes(String.fromCharCode(byte));
	for (let at = bytes.indexOf(35); at >= 0; at = bytes.indexOf(35, at + 1)) {
		let from = at;
		while (at - from < 40 && named(bytes[from - 1])) from--;
		if (bytes[from - 1] !== 47) continue;
		let to = at;
		while (to - from < 60 && named(bytes[to])) to++;
		const name = String.fromCharCode(...bytes.subarray(from, to));
		const letters = name.replace(/#([\da-f]{2})/gi, (_, code: string) => String.fromCharCode(parseInt(code, 16)));
		if (letters !== name && TELLING.test(letters)) return true;
		at = to - 1;
	}
	return false;
}
/** What kind of file comes after the end of the PDF, where PDF programs don't look. Careless web servers add their page there. */
function behind(bytes: Uint8Array): string {
	const mark = [37, 37, 69, 79, 70];
	let end = bytes.lastIndexOf(70);
	while (end > 0 && !mark.every((byte, i) => bytes[end - 4 + i] === byte)) end = bytes.lastIndexOf(70, end - 1);
	if (end <= 0) return '';
	const start = decode(bytes.subarray(end + 1, end + 2000)).replace(/^[\s\0]+/, '');
	const [kind = ''] = Object.entries({ ZIP: /^PK\x03\x04/, RAR: /^Rar!/, '7z': /^7z\xbc\xaf/, EXE: /^MZ/, HTA: /^<(?:script|hta)\b/i, MHT: /^mime-version:/i }).find(([, begins]) => begins.test(start)) ?? [];
	return kind;
}

/** How a script in Adobe's forms opens one of Adobe's own pages. */
const UPDATES = /\b(?:get|launch)URL\s*\(\s*(?:ADBE\.(?:Reader|Viewer)_Value_New_Version_URL\b|(["'])https?:\/\/(?:[\w-]+\.)*adobe\.com(?:[/?#][^"'\\]*)?\1)/g;

/** What harmful PDFs have in common, the most telling first. Honest ones can have some of it, too. */
function signsOf({ actions, links, files, unread, sealed, cut }: Omit<Report, 'signs'>, bytes: Uint8Array): Sign[] {
	const signs: Sign[] = [];
	const sign = (when: unknown, id: Sign['id'], text: () => UiMessage) => {
		if (when) signs.push({ id, text: text() });
	};
	const itself = ({ when }: Action) => ITSELF.has(when);
	const can = (ability: Ability) => actions.filter(({ script }) => script?.can.includes(ability));
	// Adobe's own forms look for updates of its program, at an address that another of its scripts gives them. In all other
	// cases, any script can have the address. The names of XML formats only look like one.
	const online = can('net').filter(itself);
	const others = online.filter(({ text }) => meaning(text.replace(UPDATES, '')).can.includes('net'));
	const giving = others.length ? [...others, ...actions.filter(itself)] : online.length ? actions.filter((action) => itself(action) && action.text.includes('New_Version_URL')) : [];
	const strange = giving.flatMap(({ script }) => script?.addresses ?? []).filter((address) => !/^https?:\/\/(?:(?:[\w-]+\.)*adobe\.com|www\.w3\.org|www\.xfa\.org\/schema)(?:[/?#]|$)/i.test(address));
	const web = actions.find((action) => action.kind === 'web' && itself(action));
	const server = actions.find((action) => ['program', 'file', 'inside', 'fill', 'load'].includes(action.kind) && itself(action) && isElsewhere(action.text));
	const sent = actions.find((action) => action.kind === 'send' && itself(action));
	const wide = links.find(({ covers, address }) => covers > HALF && isWeb(address));
	const harmful = files.filter(({ runs }) => runs);
	const after = behind(bytes);
	const shown = (address: string) => defanged(address).slice(0, 300);
	sign(actions.some(({ kind }) => kind === 'program'), 'program', () => uiLabel('It can start a program, or open another file with one. PDFs that come by mail don’t need that.'));
	sign(server, 'server', () => phrase('It contacts another computer by itself: {address}', { address: shown(server!.text) }));
	sign(web, 'opens', () => phrase('It opens a web page by itself: {address}', { address: shown(web!.text) }));
	sign(can('file').length, 'hands', () => uiLabel('A script in it can open or save a file, for example one that’s inside it.'));
	sign(harmful.length, 'runs', () => phrase('Files inside it can run a program when somebody opens them: {names}', { names: harmful.slice(0, 3).map(({ name }) => name).join(', ') }));
	sign(masks(bytes), 'masked', () => uiLabel('Some of its commands are disguised, so that virus scanners miss them.'));
	sign(can('hidden').length, 'hidden', () => uiLabel('A script in it hides what it does: part of its code is encoded.'));
	sign(after, 'behind', () => phrase('There’s another file behind the end of the PDF, where PDF programs don’t look: {kind}', { kind: after }));
	if (strange.length) sign(true, 'net', () => phrase('A script runs by itself and can contact the internet: {address}', { address: shown(strange[0]!) }));
	else sign(others.length, 'net', () => uiLabel('A script runs by itself and can contact the internet.'));
	sign(sent, 'sends', () => phrase('Without a click, it sends what’s filled in: {address}', { address: shown(sent!.text) }));
	sign(wide, 'cover', () => phrase('One link covers most of page {page}. Wherever somebody clicks there, {host} opens.', { page: wide!.on ?? 1, host: hostIn(wide!.address) }));
	sign(unread || sealed || cut, 'unseen', () => UNSEEN);
	return signs;
}
