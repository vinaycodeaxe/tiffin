/** Opens Office files (DOCX, PPTX, XLSX) as what they are: ZIP archives of XML. Pure JavaScript, so it also runs in workers. */
import { phrase, ToolError } from '@tiffin/core';
import { unzipSync, zipSync, type UnzipFileInfo } from 'fflate';

// ── XML ────────────────────────────────────────────────────────────────────

export interface Xml {
	/** With the usual prefix for its namespace ("w:p"), whatever the file calls it. */
	name: string;
	attrs: Record<string, string>;
	children: (Xml | string)[];
}

const NAMESPACES: [path: string, prefix: string][] = [
	['wordprocessingml/2006/main', 'w'], ['wordprocessingml/main', 'w'],
	['presentationml/2006/main', 'p'], ['presentationml/main', 'p'],
	['spreadsheetml/2006/main', 'x'], ['spreadsheetml/main', 'x'],
	['officeDocument/2006/relationships', 'r'], ['officeDocument/relationships', 'r'],
	['drawingml/2006/main', 'a'], ['drawingml/main', 'a'],
	['drawingml/2006/wordprocessingDrawing', 'wp'], ['drawingml/wordprocessingDrawing', 'wp'],
	['drawingml/2006/spreadsheetDrawing', 'xdr'], ['drawingml/spreadsheetDrawing', 'xdr'],
	['drawingml/2006/picture', 'pic'], ['drawingml/picture', 'pic'],
	['drawingml/2006/chart', 'c'], ['drawingml/chart', 'c'],
	['drawingml/2006/diagram', 'dgm'], ['drawingml/diagram', 'dgm'],
	['officeDocument/2006/math', 'm'], ['officeDocument/math', 'm'],
	['markup-compatibility/2006', 'mc'],
	['word/2010/wordprocessingShape', 'wps'], ['word/2010/wordprocessingGroup', 'wpg'], ['word/2010/wordml', 'w14'],
	['schemas-microsoft-com:vml', 'v'], ['schemas-microsoft-com:office:office', 'o'],
	['package/2006/relationships', 'rel']
];

const prefixFor = (uri: string, own: string) => NAMESPACES.find(([path]) => uri.endsWith(path))?.[1] ?? own;

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const decodeText = (text: string) =>
	text.includes('&')
		? text.replace(/&(?:#x([0-9a-f]{1,6})|#(\d{1,7})|(\w+));/gi, (all, hex?: string, decimal?: string, name?: string) => {
				if (name) return ENTITIES[name] ?? all;
				const code = hex ? parseInt(hex, 16) : Number(decimal);
				return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
			})
		: text;

const isSpace = (c: string | undefined) => c === ' ' || c === '\n' || c === '\t' || c === '\r';

/** The attributes in a tag, one after the other. A regular expression takes far too long over a tag made to be slow. */
function* attributesIn(text: string): Generator<[key: string, value: string]> {
	for (let i = 0; i < text.length; ) {
		while (isSpace(text[i])) i++;
		const from = i;
		while (i < text.length && text[i] !== '=' && !isSpace(text[i])) i++;
		const key = text.slice(from, i);
		while (isSpace(text[i])) i++;
		if (text[i] !== '=') continue;
		i++;
		while (isSpace(text[i])) i++;
		const quote = text[i];
		if (quote !== '"' && quote !== "'") continue;
		const end = text.indexOf(quote, i + 1);
		if (end < 0) return;
		if (key) yield [key, text.slice(i + 1, end)];
		i = end + 1;
	}
}

const KEEPS_SPACES = new Set(['w:t', 'w:delText', 'w:instrText', 'w:delInstrText', 'a:t', 'm:t']);
const DEEPEST = 400;
/** Most elements only have attributes, or nothing at all. These stand in for what isn't there, which saves most of the memory. */
const NO_ATTRIBUTES: Record<string, string> = Object.freeze({});
const NO_CHILDREN: (Xml | string)[] = Object.freeze([]) as never;
/** Every element takes far more room in memory than in the file. Even very long documents have a tenth of this. */
const ELEMENTS_LIMIT = 3_000_000;
/** One that looks like another, such as the same border around every cell, takes only a place in a list. */
const REPEATED = 0.1;
const REPEATS_LIMIT = 20_000;

/** Entities a file defines for itself are ignored and nothing is ever fetched. `budget`: how many elements there can still be. */
export function parseXml(text: string, budget = { elements: ELEMENTS_LIMIT }): Xml {
	const root: Xml = { name: '', attrs: NO_ATTRIBUTES, children: [] };
	const add = (node: Xml, item: Xml | string) => {
		if (node.children === NO_CHILDREN) node.children = [item];
		else node.children.push(item);
	};
	/** Names and values repeat all the time, and each piece cut out of the text would keep all of it in memory. */
	const known = new Map<string, string>();
	const once = (text: string) => {
		const same = known.get(text);
		if (same !== undefined) return same;
		if (known.size < 20_000) known.set(text, text);
		return text;
	};
	/** What prefixes mean, and the elements without content that were seen while they meant that, by how they are written. */
	interface Scope {
		names: Map<string, string>;
		alone: Map<string, Xml>;
	}
	const stack: { node: Xml; raw: string; scope: Scope }[] = [{ node: root, raw: '', scope: { names: new Map([['xml', 'xml']]), alone: new Map() } }];
	const broken = () => new ToolError('Part of this file is damaged.', 'Open it in the app that made it and save it again.');
	let i = 0;
	while (i < text.length) {
		const top = stack[stack.length - 1]!;
		const at = text.indexOf('<', i);
		const end = at < 0 ? text.length : at;
		if (end > i && stack.length > 1) {
			const value = text.slice(i, end);
			if (KEEPS_SPACES.has(top.node.name) || value.trim()) add(top.node, decodeText(value));
		}
		if (at < 0) break;
		if (text.startsWith('<!--', at)) {
			const close = text.indexOf('-->', at + 4);
			if (close < 0) throw broken();
			i = close + 3;
		} else if (text.startsWith('<![CDATA[', at)) {
			const close = text.indexOf(']]>', at + 9);
			if (close < 0) throw broken();
			add(top.node, text.slice(at + 9, close));
			i = close + 3;
		} else if (text[at + 1] === '?') {
			const close = text.indexOf('?>', at);
			if (close < 0) throw broken();
			i = close + 2;
		} else if (text[at + 1] === '!') {
			const internal = text.indexOf('[', at);
			const close = text.indexOf('>', at);
			const last = internal > 0 && internal < close ? text.indexOf(']>', internal) + 1 : close;
			if (last <= 0) throw broken();
			i = last + 1;
		} else if (text[at + 1] === '/') {
			const close = text.indexOf('>', at);
			if (close < 0 || stack.length < 2 || text.slice(at + 2, close).trim() !== top.raw) throw broken();
			// A list that grew keeps room for more.
			if (top.node.children.length > 1) top.node.children = top.node.children.slice();
			stack.pop();
			i = close + 1;
		} else {
			let close = at + 1;
			for (let quote = ''; close < text.length; close++) {
				const c = text[close]!;
				if (quote) quote = c === quote ? '' : quote;
				else if (c === '"' || c === "'") quote = c;
				else if (c === '>') break;
			}
			if (close >= text.length) throw broken();
			const alone = text[close - 1] === '/';
			const tag = text.slice(at + 1, alone ? close - 1 : close);
			const same = alone ? top.scope.alone.get(tag) : undefined;
			budget.elements -= same ? REPEATED : 1;
			if (budget.elements < 0) throw new ToolError('This file is too large to open here.', 'Split it into smaller files first.');
			if (same) {
				add(top.node, same);
				i = close + 1;
				continue;
			}
			const space = tag.search(/\s/);
			const raw = space < 0 ? tag : tag.slice(0, space);
			if (!raw) throw broken();
			let { scope } = top;
			const pairs: [string, string][] = [];
			if (space > 0)
				for (const [key, raw] of attributesIn(tag.slice(space))) {
					const value = decodeText(raw);
					if (key === 'xmlns' || key.startsWith('xmlns:')) {
						if (scope === top.scope) scope = { names: new Map(scope.names), alone: new Map() };
						const own = key === 'xmlns' ? '' : key.slice(6);
						scope.names.set(own, prefixFor(value, own));
					} else pairs.push([key, value]);
				}
			const named = (name: string, attribute: boolean) => {
				const colon = name.indexOf(':');
				if (colon < 0) {
					const prefix = attribute ? '' : scope.names.get('');
					return prefix ? `${prefix}:${name}` : name;
				}
				const prefix = name.slice(0, colon);
				return `${scope.names.get(prefix) ?? prefix}${name.slice(colon)}`;
			};
			const node: Xml = { name: once(named(raw, false)), attrs: NO_ATTRIBUTES, children: NO_CHILDREN };
			if (pairs.length) node.attrs = Object.fromEntries(pairs.map(([key, value]) => [once(named(key, true)), once(value)]));
			add(top.node, node);
			if (alone && scope === top.scope && scope.alone.size < REPEATS_LIMIT) scope.alone.set(tag, node);
			if (!alone) {
				if (stack.length > DEEPEST) throw broken();
				stack.push({ node, raw, scope });
			}
			i = close + 1;
		}
	}
	if (stack.length > 1) throw broken();
	return root;
}

export const isElement = (item: Xml | string): item is Xml => typeof item !== 'string';
export const elements = (node: Xml | undefined): Xml[] => (node?.children.filter(isElement) ?? []);
export const child = (node: Xml | undefined, name: string): Xml | undefined => node?.children.find((item): item is Xml => typeof item !== 'string' && item.name === name);
export const childrenOf = (node: Xml | undefined, name: string): Xml[] => elements(node).filter((item) => item.name === name);
/** Follows one element after another: at(shape, 'p:spPr', 'a:xfrm'). */
export const at = (node: Xml | undefined, ...path: string[]): Xml | undefined => path.reduce<Xml | undefined>(child, node);

/** The newer features that are read here: shapes, text boxes and equations. */
const KNOWN = /^(?:wp[sgc]|wp14|[apw]14)(?:\s|$)/;

/** Newer features come with a stand-in for apps that don't know them. Take whichever can be read. */
export function alternative(node: Xml): (Xml | string)[] {
	const choices = childrenOf(node, 'mc:Choice');
	return (choices.find(({ attrs }) => KNOWN.test(attrs.Requires ?? '')) ?? child(node, 'mc:Fallback') ?? choices[0])?.children ?? [];
}

/** Every element of a name, but none from inside a `stop` element. */
export function* descendants(node: Xml | undefined, name: string, stop?: string): Generator<Xml> {
	for (const item of (node?.name === 'mc:AlternateContent' ? alternative(node).filter(isElement) : elements(node))) {
		if (item.name === name) yield item;
		if (item.name !== stop) yield* descendants(item, name, stop);
	}
}

export const textOf = (node: Xml | undefined): string => node?.children.map((item) => (typeof item === 'string' ? item : textOf(item))).join('') ?? '';

// ── The package ────────────────────────────────────────────────────────────

export interface Relation {
	/** The last word of its type: "image", "hyperlink", "slide"… */
	type: string;
	/** A part of this file, an address outside it, or # and a place in the document. */
	target: string;
	external: boolean;
}

const XML_LIMIT = 300 * 1024 * 1024;
const MEDIA_LIMIT = 300 * 1024 * 1024;
const PARTS_LIMIT = 50_000;

const keyOf = (path: string) => path.replace(/\\/g, '/').replace(/^\/+/, '').toLowerCase();

/** A relationship's target is written relative to the part it belongs to. */
function resolve(from: string, target: string): string {
	if (target.startsWith('/')) return target.slice(1);
	const parts = from.split('/').slice(0, -1);
	for (const step of target.split('/')) {
		if (step === '..') parts.pop();
		else if (step && step !== '.') parts.push(step);
	}
	return parts.join('/');
}

function decodeXml(bytes: Uint8Array): string {
	const encoding = bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf-16le' : bytes[0] === 0xfe && bytes[1] === 0xff ? 'utf-16be' : 'utf-8';
	return new TextDecoder(encoding).decode(bytes);
}

export class OfficePackage {
	/** Path of the document, presentation or workbook itself. */
	readonly main: string;
	private readonly parsed = new Map<string, Xml | undefined>();
	private readonly relations = new Map<string, Map<string, Relation>>();
	/** Pictures and other data unpacked so far. */
	private unpacked = 0;
	private readonly budget = { elements: ELEMENTS_LIMIT };

	private constructor(
		private readonly bytes: Uint8Array,
		private readonly texts: Map<string, Uint8Array>,
		private readonly media: Map<string, UnzipFileInfo>
	) {
		const start = [...this.rels('').values()].find(({ type }) => type === 'officeDocument');
		this.main = start && this.texts.has(keyOf(start.target)) ? start.target : (['word/document.xml', 'ppt/presentation.xml', 'xl/workbook.xml'].find((path) => this.texts.has(path)) ?? '');
	}

	static open(bytes: Uint8Array, name: string): OfficePackage {
		if (bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11 && bytes[3] === 0xe0) {
			if (holds(bytes, 'EncryptedPackage')) throw new ToolError(phrase('“{name}” is password-protected.', { name }), 'Open it in Office, remove the password and save a copy.');
			throw new ToolError(phrase('“{name}” is in the older Office format.', { name }), 'Save it as DOCX, PPTX or XLSX first.');
		}
		const texts = new Map<string, Uint8Array>();
		const media = new Map<string, UnzipFileInfo>();
		let total = 0;
		let entries: Record<string, Uint8Array>;
		try {
			entries = unzipSync(bytes, {
				filter: (info) => {
					if (media.size + texts.size > PARTS_LIMIT) throw new ToolError('This file has too many parts to open here.', 'Split it into smaller files first.');
					if (!/\.(?:xml|rels)$/i.test(info.name)) {
						media.set(keyOf(info.name), info);
						return false;
					}
					total += info.originalSize;
					if (total > XML_LIMIT) throw new ToolError('This file is too large to open here.', 'Split it into smaller files first.');
					return true;
				}
			});
		} catch (error) {
			if (error instanceof ToolError) throw error;
			throw new ToolError(phrase("Couldn't open “{name}”.", { name }), 'The file is damaged, or it isn’t an Office file.');
		}
		for (const [path, data] of Object.entries(entries)) texts.set(keyOf(path), data);
		return new OfficePackage(bytes, texts, media);
	}

	has(path: string): boolean {
		return this.texts.has(keyOf(path)) || this.media.has(keyOf(path));
	}

	xml(path: string): Xml | undefined {
		const key = keyOf(path);
		if (!this.parsed.has(key)) {
			const data = this.texts.get(key);
			this.parsed.set(key, data && elements(parseXml(decodeXml(data), this.budget))[0]);
			// The tree replaces the text, which is just as large.
			this.texts.set(key, new Uint8Array());
		}
		return this.parsed.get(key);
	}

	/** What a part refers to, by relationship id. */
	rels(path: string): Map<string, Relation> {
		let found = this.relations.get(path);
		if (!found) {
			found = new Map();
			const slash = path.lastIndexOf('/') + 1;
			for (const item of elements(this.xml(`${path.slice(0, slash)}_rels/${path.slice(slash)}.rels`))) {
				const { Id: id, Type: type = '', Target: target = '', TargetMode: mode } = item.attrs;
				const external = mode === 'External';
				if (id) found.set(id, { type: type.slice(type.lastIndexOf('/') + 1), target: external || target.startsWith('#') ? target : resolve(path, decodePath(target)), external });
			}
			this.relations.set(path, found);
		}
		return found;
	}

	/** The part of a kind that belongs to another one, such as a document's styles. */
	related(path: string, type: string): string | undefined {
		for (const relation of this.rels(path).values()) if (relation.type === type && !relation.external) return relation.target;
		return undefined;
	}

	/** A part's text as it is in the file. Only before it is read as XML. */
	source(path: string): string {
		return decodeXml(this.texts.get(keyOf(path)) ?? new Uint8Array());
	}

	/**
	 * The file again with only its XML, which was checked to have a reasonable size. For libraries that would unpack
	 * everything, pictures too, however large it is.
	 */
	withoutMedia(): Uint8Array {
		return zipSync(unzipSync(this.bytes, { filter: ({ name }) => this.texts.has(keyOf(name)) }), { level: 0 });
	}

	/** Pictures and other data, read only when they are needed. A document that is taken in can also be XML. */
	data(path: string): Uint8Array | undefined {
		const text = this.texts.get(keyOf(path));
		if (text) return text;
		const info = this.media.get(keyOf(path));
		if (!info) return undefined;
		this.unpacked += info.originalSize;
		if (this.unpacked > MEDIA_LIMIT) throw new ToolError('The pictures in this file are too large to open here.', 'Save a copy with smaller pictures and try that.');
		try {
			return Object.values(unzipSync(this.bytes, { filter: ({ name }) => name === info.name }))[0];
		} catch {
			return undefined;
		}
	}
}

function decodePath(target: string): string {
	try {
		return decodeURIComponent(target);
	} catch {
		return target;
	}
}

/** Whether the file has a stream of this name. Names in the older format are stored as UTF-16. */
function holds(bytes: Uint8Array, name: string): boolean {
	for (let i = bytes.indexOf(name.charCodeAt(0)); i >= 0; i = bytes.indexOf(name.charCodeAt(0), i + 1)) {
		let k = 0;
		while (k < name.length && bytes[i + k * 2] === name.charCodeAt(k) && bytes[i + k * 2 + 1] === 0) k++;
		if (k === name.length) return true;
	}
	return false;
}
