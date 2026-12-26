/**
 * Word documents with Hindi in Kruti Dev, and the other way round. Only the letters set in the old font change, with the
 * font, size and weight that Word looks up for them. Every other character of the file stays exactly as it was: the XML
 * is edited in place, never written again from a tree.
 */
import { ToolError, uiLabel } from '@tiffin/core';
import { strFromU8, strToU8 } from 'fflate';
import { toKrutiDev, toUnicode, type Converted } from './krutidev';
import { openOffice, packOffice, type OfficeAdvice } from './office-package';
import { at as child, childrenOf, elements, parseXml, type Xml } from './ooxml';

export type Direction = 'unicode' | 'krutidev';

export const HINDI_FONTS = ['Nirmala UI', 'Mangal', 'Noto Sans Devanagari'] as const;
export const KRUTI_DEV = 'Kruti Dev 010';
/**
 * Kruti Dev draws the same letters smaller: क is 0.516 of the size high, and 0.622 in Noto Sans Devanagari. The words are
 * narrower too, though only by 8%. Between the two, 14 points become 12, which is also how people pair the fonts.
 */
const SCALE = 0.85;

export interface WordOptions {
	direction: Direction;
	/** What Unicode Hindi is set in. */
	font: string;
	/** Change the size so that the letters look as large as before. */
	resize: boolean;
}

export interface WordReport {
	/** Words that were converted. */
	words: number;
	/** Fonts of the text that stayed as it was, with how many words each has. */
	left: [font: string, words: number][];
	/** Fonts of the same family with a layout that wasn't checked. Their text stayed as it was too. */
	unchecked: string[];
	unknown: [character: string, count: number][];
	guesses: string[];
	/** The first lines of what changed, to look at. */
	sample: string;
	/** Charts and diagrams keep their text elsewhere. */
	drawings: boolean;
}

/** What a font name means: a layout that was checked, another one of the family, or neither. */
export function fontLayout(name: string | undefined): 'kruti-dev' | 'unchecked' | undefined {
	const plain = (name ?? '').toLowerCase().replace(/[\s_-]+|(?:regular|normal|bold|italic)$/g, '').replace(/(?:regular|normal|bold|italic)+$/, '');
	const [, family, number = ''] = /^(krutidev|devlys)(\d*)/.exec(plain) ?? [];
	if (!family) return undefined;
	const rest = plain.slice(family.length + number.length);
	const known = family === 'krutidev' ? ['10', '11'] : ['10', '40'];
	return !rest && known.includes(number.replace(/^0+/, '')) ? 'kruti-dev' : 'unchecked';
}

// ── Reading the XML without changing it ────────────────────────────────────

const damaged = () => new ToolError('Part of this file is damaged.', 'Open it in the app that made it and save it again.');
const DEEPEST = 400;

interface Tag {
	/** With the prefix the file uses. */
	name: string;
	from: number;
	to: number;
	kind: 'open' | 'close' | 'alone';
}

/** Every tag, one after the other, with its place. Refuses XML that isn't well-formed, and definitions of any kind. */
function* tagsIn(xml: string, from = 0, end = xml.length): Generator<Tag> {
	const open: string[] = [];
	for (let i = from; ; ) {
		const start = xml.indexOf('<', i);
		if (start < 0 || start >= end) break;
		if (xml.startsWith('<!--', start) || xml.startsWith('<![CDATA[', start) || xml[start + 1] === '?') {
			const close = xml[start + 1] === '?' ? '?>' : xml[start + 2] === '-' ? '-->' : ']]>';
			const at = xml.indexOf(close, start + 2);
			if (at < 0) throw damaged();
			i = at + close.length;
			continue;
		}
		if (xml[start + 1] === '!') throw damaged();
		let to = start + 1;
		for (let quote = ''; to < end; to++) {
			const c = xml[to]!;
			if (quote) quote = c === quote ? '' : quote;
			else if (c === '"' || c === "'") quote = c;
			else if (c === '>') break;
		}
		if (to >= end) throw damaged();
		const closes = xml[start + 1] === '/';
		const alone = !closes && xml[to - 1] === '/';
		const inner = xml.slice(start + (closes ? 2 : 1), alone ? to - 1 : to);
		const space = inner.search(/\s/);
		const name = space < 0 ? inner : inner.slice(0, space);
		i = to + 1;
		if (closes) {
			if (open.pop() !== name) throw damaged();
		} else if (!name) throw damaged();
		else if (!alone && open.push(name) > DEEPEST) throw damaged();
		yield { name, from: start, to: i, kind: closes ? 'close' : alone ? 'alone' : 'open' };
	}
	if (open.length) throw damaged();
}

/** The elements directly inside one, each as it is in the file. */
function partsOf(xml: string): { name: string; xml: string }[] {
	const parts: { name: string; xml: string }[] = [];
	let depth = 0;
	let from = 0;
	for (const tag of tagsIn(xml)) {
		if (tag.kind !== 'close' && depth === 1) from = tag.from;
		if (tag.kind === 'open') depth++;
		else if (tag.kind === 'close') depth--;
		if (depth === 1 && tag.kind !== 'open') parts.push({ name: tag.name, xml: xml.slice(from, tag.to) });
	}
	return parts;
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const decode = (raw: string) =>
	raw
		.replace(/<!--[\s\S]*?-->/g, '')
		.split(/<!\[CDATA\[([\s\S]*?)\]\]>/)
		.map((part, i) =>
			i % 2
				? part
				: part.replace(/&(?:#x([0-9a-f]{1,6})|#(\d{1,7})|(\w+));/gi, (all, hex?: string, decimal?: string, name?: string) => {
						if (name) return ENTITIES[name] ?? all;
						const code = hex ? parseInt(hex, 16) : Number(decimal);
						return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
					})
		)
		.join('');
const encode = (text: string) => text.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

/** Changes to a text, applied at once. They never overlap. */
class Edits {
	private readonly list: { from: number; to: number; text: string }[] = [];
	add(from: number, to: number, text: string): void {
		this.list.push({ from, to, text });
	}
	get size(): number {
		return this.list.length;
	}
	/** A piece of the source with the changes inside it, which it then has already: a text box in a run that is split. */
	take(source: string, from: number, to: number): string {
		const inner = new Edits();
		for (let i = this.list.length - 1; i >= 0; i--) {
			const edit = this.list[i]!;
			if (edit.from < from || edit.to > to) continue;
			inner.add(edit.from - from, edit.to - from, edit.text);
			this.list.splice(i, 1);
		}
		return inner.apply(source.slice(from, to));
	}
	apply(source: string): string {
		const out: string[] = [];
		let at = 0;
		for (const { from, to, text } of this.list.sort((a, b) => a.from - b.from || a.to - b.to)) {
			out.push(source.slice(at, from), text);
			at = to;
		}
		out.push(source.slice(at));
		return out.join('');
	}
}

// ── What Word looks up for a piece of text ─────────────────────────────────

/** Devanagari has a font, size, bold and italic of its own in Word: the ones that end in Cs. */
interface Look {
	ascii?: string;
	hAnsi?: string;
	cs?: string;
	sz?: number;
	szCs?: number;
	b?: boolean;
	bCs?: boolean;
	i?: boolean;
	iCs?: boolean;
}
const TOGGLES = ['b', 'bCs', 'i', 'iCs'] as const;
const isOn = (value: string | undefined) => !/^(?:0|false|off)$/.test(value ?? '');

class Looks {
	private readonly fonts = new Map<string, string>();
	private readonly styles = new Map<string, Xml>();
	private readonly ready = new Map<string, Look>();
	private readonly defaults: Look;
	private readonly paragraph: string = '';

	constructor(root: Xml | undefined, theme: Xml | undefined) {
		for (const kind of ['major', 'minor']) {
			const font = child(theme, 'a:themeElements', 'a:fontScheme', `a:${kind}Font`);
			for (const [script, use] of [['latin', 'Ascii'], ['latin', 'HAnsi'], ['cs', 'Bidi']] as const) this.fonts.set(`${kind}${use}`, child(font, `a:${script}`)?.attrs.typeface ?? '');
		}
		for (const style of childrenOf(root, 'w:style')) {
			const id = style.attrs['w:styleId'];
			if (!id) continue;
			this.styles.set(id, style);
			if (style.attrs['w:type'] === 'paragraph' && isOn(style.attrs['w:default'] ?? '0')) this.paragraph = id;
		}
		this.defaults = this.read(child(root, 'w:docDefaults', 'w:rPrDefault', 'w:rPr'));
	}

	read(rPr: Xml | undefined): Look {
		const look: Look = {};
		for (const { name, attrs } of elements(rPr)) {
			const value = attrs['w:val'];
			if (name === 'w:rFonts')
				for (const [key, theme] of [['ascii', 'asciiTheme'], ['hAnsi', 'hAnsiTheme'], ['cs', 'cstheme']] as const) {
					const font = (attrs[`w:${theme}`] && this.fonts.get(attrs[`w:${theme}`]!)) || attrs[`w:${key}`];
					if (font) look[key] = font;
				}
			else if (name === 'w:sz' || name === 'w:szCs') {
				if (Number(value) > 0) look[name === 'w:sz' ? 'sz' : 'szCs'] = Number(value);
			} else {
				const toggle = TOGGLES.find((key) => name === `w:${key}`);
				if (toggle) look[toggle] = isOn(value);
			}
		}
		return look;
	}

	private style(id: string | undefined, seen: readonly string[] = []): Look {
		const style = this.styles.get(id ?? '');
		if (!style || seen.includes(id!)) return {};
		const known = this.ready.get(id!);
		if (known) return known;
		const look = { ...this.style(child(style, 'w:basedOn')?.attrs['w:val'], [...seen, id!]), ...this.read(child(style, 'w:rPr')) };
		if (!seen.length) this.ready.set(id!, look);
		return look;
	}

	/** The list a style puts its paragraphs in, as "list/level". */
	list(id: string | undefined, seen: readonly string[] = []): string | undefined {
		const style = this.styles.get(id ?? this.paragraph);
		if (!style || seen.includes(id ?? '')) return undefined;
		const numbers = child(style, 'w:pPr', 'w:numPr');
		const list = child(numbers, 'w:numId')?.attrs['w:val'];
		return list ? `${list}/${child(numbers, 'w:ilvl')?.attrs['w:val'] ?? '0'}` : this.list(child(style, 'w:basedOn')?.attrs['w:val'] ?? '', [...seen, id ?? '']);
	}

	/** Direct formatting wins. Bold in two of the styles around some text cancels out, as it does in Word. */
	of(paragraph: string | undefined, table: string | undefined, rPr: Xml | undefined): Look {
		const styles = [this.style(table), this.style(paragraph ?? this.paragraph), this.style(child(rPr, 'w:rStyle')?.attrs['w:val'])];
		const look: Look = Object.assign({}, this.defaults, ...styles);
		for (const key of TOGGLES) if (styles.some((style) => style[key] !== undefined)) look[key] = styles.filter((style) => style[key]).length % 2 === 1;
		return Object.assign(look, this.read(rPr));
	}
}

// ── Changing it ────────────────────────────────────────────────────────────

/** Word expects the properties of a text in this order. */
const ORDER = 'rStyle rFonts b bCs i iCs caps smallCaps strike dstrike outline shadow emboss imprint noProof snapToGrid vanish webHidden color spacing w kern position sz szCs highlight u effect bdr shd fitText vertAlign rtl cs em lang eastAsianLayout specVanish oMath rPrChange'.split(' ');

/** Gives a run properties of its own. An existing one is replaced where it is. */
function setProperties(rPr: string, w: string, set: Record<string, string>): string {
	const parts = rPr && /^<[^>]*\/>$/.test(rPr) ? [] : partsOf(rPr);
	const place = (name: string) => ORDER.indexOf(name.slice(w.length + 1));
	for (const [name, xml] of Object.entries(set)) {
		const full = `${w}:${name}`;
		const same = parts.findIndex((part) => part.name === full);
		if (same >= 0) parts[same] = { name: full, xml };
		else {
			// Newer properties, with a prefix of their own, come last.
			const next = parts.findIndex((part) => !part.name.startsWith(`${w}:`) || place(part.name) > ORDER.indexOf(name));
			parts.splice(next < 0 ? parts.length : next, 0, { name: full, xml });
		}
	}
	const open = /^<[^>]*?(?=\/?>)/.exec(rPr)?.[0] ?? `<${w}:rPr`;
	return `${open}>${parts.map((part) => part.xml).join('')}</${w}:rPr>`;
}

interface Item {
	/** Text, or anything else in a run, which stays as it is and ends a word. */
	kind: 'text' | 'other';
	from: number;
	to: number;
	/** The element's name without its prefix: t, delText or sym. */
	tag: string;
	text: string;
}
interface Run {
	from: number;
	to: number;
	/** Its start tag, for runs that have to be split. */
	open: string;
	rPr: string;
	rPrFrom: number;
	rPrTo: number;
	look: Look;
	items: Item[];
	removed: boolean;
}
interface Paragraph {
	style?: string;
	table?: string;
	runs: Run[];
	/** The mark at its end has a font too: an empty line is as high as that. */
	mark: { from: number; to: number; rPr: string; before: string; after: string };
	list?: string;
}

const WORD = /[^\s]+/g;
const countWords = (text: string) => text.match(WORD)?.length ?? 0;
const DEVANAGARI = /[\u0900-\u097f\ua8e0-\ua8ff\u1cd0-\u1cff]/;

class WordConverter {
	readonly report: WordReport = { words: 0, left: [], unchecked: [], unknown: [], guesses: [], sample: '', drawings: false };
	private readonly left = new Map<string, number>();
	private readonly unchecked = new Set<string>();
	private readonly unknown = new Map<string, number>();
	private readonly guesses = new Set<string>();
	private readonly sample: string[] = [];
	private readonly seen = new Map<string, Look>();
	/** List levels, and whether the text of their paragraphs was in Kruti Dev. */
	readonly lists = new Map<string, boolean>();
	private readonly forward: boolean;

	constructor(
		private readonly options: WordOptions,
		private looks: Looks
	) {
		this.forward = options.direction === 'unicode';
	}

	/** Parts of a file can have styles of their own, such as its building blocks. */
	use(looks: Looks): void {
		this.looks = looks;
		this.seen.clear();
	}

	finish(): WordReport {
		const byCount = (map: Map<string, number>) => [...map].sort((a, b) => b[1] - a[1]);
		return { ...this.report, left: byCount(this.left), unchecked: [...this.unchecked], unknown: byCount(this.unknown), guesses: [...this.guesses], sample: this.sample.join('\n') };
	}

	private note(result: Converted): string[] {
		for (const [c, n] of result.unknown) this.unknown.set(c, (this.unknown.get(c) ?? 0) + n);
		for (const guess of result.guesses) this.guesses.add(guess);
		return result.pieces.map((piece) => piece.text);
	}

	/** The fonts named in some XML, with the old one replaced by the new one. For everything that isn't text. */
	renameFonts(xml: string): string {
		if (!this.forward) return xml;
		return xml.replace(/(\s(?:\w+:)?(?:ascii|hAnsi|cs|eastAsia|typeface)\s*=\s*)("[^"]*"|'[^']*')/g, (all, name: string, value: string) => (fontLayout(decode(value.slice(1, -1)).trim()) === 'kruti-dev' ? `${name}"${this.options.font}"` : all));
	}

	/** Plain text that isn't in a paragraph: a list's number, or old WordArt. */
	plain(text: string): string {
		return this.note(toUnicode(text)).join('');
	}

	private size(from: number | undefined, factor: number): number {
		return Math.max(2, Math.round((from ?? 20) * (this.options.resize ? factor : 1)));
	}

	private toHindi(rPr: string, w: string, look: Look, only = false): string {
		const { font } = this.options;
		const size = this.size(look.sz, SCALE);
		const set: Record<string, string> = {};
		const old = partsOf(rPr || `<${w}:rPr></${w}:rPr>`);
		const fonts = old.find((part) => part.name === `${w}:rFonts`)?.xml ?? '';
		// What only counts for East Asian letters stays. A theme's font would win over the one named here.
		const kept = [...this.renameFonts(fonts).matchAll(/\s[\w:]*(?:eastAsia|hint)\w*\s*=\s*(?:"[^"]*"|'[^']*')/g)].map(([part]) => part).join('');
		// A single symbol leaves the font of the text around it alone.
		set.rFonts = only ? `<${w}:rFonts${[...fonts.matchAll(/\s[\w:]*(?:ascii|hAnsi)\w*\s*=\s*(?:"[^"]*"|'[^']*')/g)].map(([part]) => part).join('')} ${w}:cs="${font}"${kept}/>` : `<${w}:rFonts ${w}:ascii="${font}" ${w}:hAnsi="${font}" ${w}:cs="${font}"${kept}/>`;
		if (!only && size !== look.sz) set.sz = `<${w}:sz ${w}:val="${size}"/>`;
		if (size !== look.szCs) set.szCs = `<${w}:szCs ${w}:val="${size}"/>`;
		if (!!look.b !== !!look.bCs) set.bCs = look.b ? `<${w}:bCs/>` : `<${w}:bCs ${w}:val="0"/>`;
		if (!!look.i !== !!look.iCs) set.iCs = look.i ? `<${w}:iCs/>` : `<${w}:iCs ${w}:val="0"/>`;
		const lang = old.find((part) => part.name === `${w}:lang`)?.xml ?? `<${w}:lang/>`;
		set.lang = lang.replace(new RegExp(`\\s${w}:bidi\\s*=\\s*(?:"[^"]*"|'[^']*')`), '').replace(/\s*\/?>(?:[\s\S]*)$/, ` ${w}:bidi="hi-IN"/>`);
		// Rejecting a tracked change of format must not bring the old font back.
		const change = old.find((part) => part.name === `${w}:rPrChange`);
		if (change) set.rPrChange = this.renameFonts(change.xml);
		return setProperties(rPr, w, set);
	}

	private toKruti(rPr: string, w: string, look: Look): string {
		const size = this.size(look.szCs, 1 / SCALE);
		const set: Record<string, string> = { rFonts: `<${w}:rFonts ${w}:ascii="${KRUTI_DEV}" ${w}:hAnsi="${KRUTI_DEV}" ${w}:cs="${KRUTI_DEV}"/>`, noProof: `<${w}:noProof/>` };
		if (size !== look.sz) set.sz = `<${w}:sz ${w}:val="${size}"/>`;
		if (!!look.b !== !!look.bCs) set.b = look.bCs ? `<${w}:b/>` : `<${w}:b ${w}:val="0"/>`;
		if (!!look.i !== !!look.iCs) set.i = look.iCs ? `<${w}:i/>` : `<${w}:i ${w}:val="0"/>`;
		return setProperties(rPr, w, set);
	}

	private element(w: string, tag: string, text: string): string {
		const space = /^\s|\s$|\s\s/.test(text) ? ' xml:space="preserve"' : '';
		return `<${w}:${tag === 'sym' ? 't' : tag}${space}>${encode(text)}</${w}:${tag === 'sym' ? 't' : tag}>`;
	}

	/** Goes through a part with paragraphs in it: the document, a header, notes, comments. */
	document(xml: string, w: string): string {
		const edits = new Edits();
		const names = (...list: string[]) => new Set(list.map((name) => `${w}:${name}`));
		const [P, R, RPR, PPR, T, DELETED, SYMBOL, TABLE] = ['p', 'r', 'rPr', 'pPr', 't', 'delText', 'sym', 'tbl'].map((name) => `${w}:${name}`) as [string, string, string, string, string, string, string, string];
		const REMOVED = names('del', 'moveFrom');
		const paragraphs: Paragraph[] = [];
		const tables: { style?: string }[] = [];
		/** Runs can hold text boxes, with paragraphs and runs of their own. */
		const runs: { run: Run; depth: number }[] = [];
		const path: string[] = [];
		const starts: Tag[] = [];
		let removed = 0;

		const attribute = (tag: Tag, name: string) => {
			const found = new RegExp(`\\s${w}:${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`).exec(xml.slice(tag.from, tag.to));
			return found ? decode(found[1] ?? found[2] ?? '') : undefined;
		};
		const parent = (up = 1) => path[path.length - up];

		for (const tag of tagsIn(xml)) {
			const { name, kind } = tag;
			const opens = kind !== 'close';
			const closes = kind !== 'open';
			const inside = opens ? parent() : parent(2);
			const run = runs.at(-1);
			const direct = !!run && path.length - (opens ? 0 : 1) === run.depth;

			if (opens) {
				if (kind === 'open') starts.push(tag);
				if (REMOVED.has(name) && kind === 'open') removed++;
				if (name === TABLE) tables.push({});
				else if (name === `${w}:tblStyle` && tables.length) tables.at(-1)!.style ??= attribute(tag, 'val');
				if (name === P) paragraphs.push({ table: tables.at(-1)?.style, runs: [], mark: { from: tag.to, to: tag.to, rPr: '', before: `<${w}:pPr>`, after: `</${w}:pPr>` } });
				else if (name === R && kind === 'open' && paragraphs.length) {
					runs.push({ run: { from: tag.from, to: tag.to, open: xml.slice(tag.from, tag.to), rPr: '', rPrFrom: tag.to, rPrTo: tag.to, look: {}, items: [], removed: removed > 0 }, depth: path.length + 1 });
				} else if (name === `${w}:pStyle` && parent(2) === P) paragraphs.at(-1)!.style = attribute(tag, 'val');
				if (kind === 'open') path.push(name);
			}
			if (!closes) continue;

			const start = kind === 'alone' ? tag : starts.pop()!;
			if (kind === 'close') {
				path.pop();
				if (REMOVED.has(name)) removed--;
			}
			if (direct && run && name !== R) {
				const raw = () => (kind === 'alone' ? '' : xml.slice(start.to, tag.from));
				if (name === RPR) Object.assign(run.run, { rPr: xml.slice(start.from, tag.to), rPrFrom: start.from, rPrTo: tag.to });
				else {
					const text = name === T || name === DELETED ? decode(raw()) : '';
					const symbol = name === SYMBOL && fontLayout(attribute(tag, 'font')) === 'kruti-dev' ? String.fromCharCode(parseInt(attribute(tag, 'char') ?? '', 16) || 0x20) : '';
					run.run.items.push({ kind: text || symbol ? 'text' : 'other', from: start.from, to: tag.to, tag: name.slice(w.length + 1), text: text || symbol });
				}
			} else if (name === R && kind === 'close' && run && paragraphs.length) {
				runs.pop();
				run.run.to = tag.to;
				paragraphs.at(-1)!.runs.push(run.run);
			} else if (name === RPR && inside === PPR && parent(2) === P) paragraphs.at(-1)!.mark = { from: start.from, to: tag.to, rPr: xml.slice(start.from, tag.to), before: '', after: '' };
			else if (name === PPR && inside === P) {
				const paragraph = paragraphs.at(-1)!;
				const source = xml.slice(start.from, tag.to);
				const list = new RegExp(`<${w}:numId\\s[^>]*${w}:val\\s*=\\s*["'](\\d+)`).exec(source)?.[1];
				if (list) paragraph.list = `${list}/${new RegExp(`<${w}:ilvl\\s[^>]*${w}:val\\s*=\\s*["'](\\d+)`).exec(source)?.[1] ?? '0'}`;
				if (paragraph.mark.before) {
					// The mark's own look goes last, before the section and tracked changes.
					const place = source.search(new RegExp(`<${w}:(?:sectPr|pPrChange)[\\s>/]`));
					const at = kind === 'alone' ? tag.to : place < 0 ? tag.from : start.from + place;
					paragraph.mark = kind === 'alone' ? { from: start.from, to: tag.to, rPr: '', before: `<${w}:pPr>`, after: `</${w}:pPr>` } : { from: at, to: at, rPr: '', before: '', after: '' };
				}
			} else if (name === P && paragraphs.length) {
				const paragraph = paragraphs.pop()!;
				if (kind === 'alone') Object.assign(paragraph.mark, { from: tag.from, to: tag.to, before: `${xml.slice(tag.from, tag.to - 2).trimEnd()}><${w}:pPr>`, after: `</${w}:pPr></${w}:p>` });
				this.paragraph(paragraph, xml, w, edits);
			} else if (name === TABLE) tables.pop();
		}
		return edits.size ? edits.apply(xml) : xml;
	}

	private look(paragraph: Paragraph, rPr: string): Look {
		const key = `${paragraph.style ?? ''}\n${paragraph.table ?? ''}\n${rPr}`;
		let look = this.seen.get(key);
		if (!look) {
			look = this.looks.of(paragraph.style, paragraph.table, rPr ? elements(parseXml(rPr))[0] : undefined);
			if (this.seen.size < 20_000) this.seen.set(key, look);
		}
		return look;
	}

	private paragraph(paragraph: Paragraph, xml: string, w: string, edits: Edits): void {
		for (const run of paragraph.runs) run.look = this.look(paragraph, run.rPr);
		const visible = paragraph.runs.filter((run) => !run.removed);
		const removed = paragraph.runs.filter((run) => run.removed);
		const before = this.report.words;
		const text = this.forward ? this.hindi(visible, xml, w, edits) : this.kruti(visible, xml, w, edits);
		if (this.forward) this.hindi(removed, xml, w, edits);
		else this.kruti(removed, xml, w, edits);
		if (this.report.words > before && this.sample.length < 12) this.sample.push(text.trim());

		if (!this.forward) return;
		const { mark } = paragraph;
		const look = this.look(paragraph, mark.rPr);
		const old = fontLayout(look.ascii) === 'kruti-dev';
		const list = paragraph.list ?? this.looks.list(paragraph.style);
		if (list) this.lists.set(list, old && (this.lists.get(list) ?? true));
		if (old) edits.add(mark.from, mark.to, `${mark.before}${this.toHindi(mark.rPr, w, look)}${mark.after}`);
	}

	private count(run: Run): void {
		const text = run.items.map((item) => item.text).join('');
		const words = countWords(text);
		if (!words) return;
		const font = (DEVANAGARI.test(text) ? run.look.cs : run.look.ascii) ?? '';
		if (fontLayout(font) === 'unchecked') this.unchecked.add(font);
		if (font) this.left.set(font, (this.left.get(font) ?? 0) + words);
	}

	/** Kruti Dev to Unicode. Word splits its text anywhere, so words are put together before they are read. */
	private hindi(runs: Run[], xml: string, w: string, edits: Edits): string {
		let line = '';
		let streak: { run: Run; item: Item }[] = [];
		const texts = new Map<Item, string>();
		const flush = () => {
			if (!streak.length) return;
			const source = streak.map(({ item }) => item.text).join('');
			const result = toUnicode(source);
			this.note(result);
			this.report.words += countWords(source);
			let at = 0;
			let k = 0;
			for (const { item } of streak) {
				const end = at + item.text.length;
				let text = '';
				for (; k < result.pieces.length && result.pieces[k]!.from < end; k++) text += result.pieces[k]!.text;
				texts.set(item, text);
				at = end;
			}
			streak = [];
		};
		for (const run of runs) {
			const old = fontLayout(run.look.ascii) === 'kruti-dev';
			for (const item of run.items) {
				if (item.kind === 'text' && (old || item.tag === 'sym')) streak.push({ run, item });
				else flush();
			}
			if (!old && !run.items.some((item) => item.tag === 'sym' && item.kind === 'text')) this.count(run);
		}
		flush();
		for (const run of runs) {
			const changed = run.items.filter((item) => texts.has(item));
			for (const item of run.items) line += texts.get(item) ?? (item.tag === 'tab' || item.tag === 'br' ? ' ' : item.text);
			const old = fontLayout(run.look.ascii) === 'kruti-dev';
			if (changed.length || old) edits.add(run.rPrFrom, run.rPrTo, this.toHindi(run.rPr, w, run.look, !old));
			for (const item of changed) edits.add(item.from, item.to, this.element(w, item.tag, texts.get(item)!));
		}
		return line;
	}

	/** Unicode to Kruti Dev. English stays in its own font, so a run with both is split. */
	private kruti(runs: Run[], xml: string, w: string, edits: Edits): string {
		const all = runs.flatMap((run) => run.items.filter((item) => item.kind === 'text' && item.tag !== 'sym').map((item) => ({ run, item })));
		const source = all.map(({ item }) => item.text).join('');
		if (!DEVANAGARI.test(source)) {
			for (const run of runs) this.count(run);
			return source;
		}
		// Digits and punctuation go with the word they touch, or else with what is before them: 50%, (दिनांक 5).
		const hindi = new Uint8Array(source.length);
		let last: number | undefined;
		/** Where the digits and punctuation in front of this character begin, if a space or nothing is before them. */
		let loose = 0;
		for (let i = 0; i < source.length; i++) {
			const c = source[i]!;
			// Tabs keep their font: the dots that can lead up to one are drawn in it.
			const strong = DEVANAGARI.test(c) ? 1 : c !== '\t' && /[\s\d.,;:!?()'"‘’“”\-–—/=+…\u200c\u200d]/.test(c) ? undefined : 0;
			if (strong !== undefined) {
				hindi.fill(strong, last === undefined ? 0 : loose, i);
				last = strong;
			}
			hindi[i] = strong ?? last ?? 0;
			if (/\s/.test(c)) loose = i + 1;
			else if (strong !== undefined) loose = source.length;
		}
		const result: { from: number; to: number; text: string }[] = [];
		for (let i = 0; i < source.length; ) {
			let to = i;
			while (to < source.length && hindi[to] === hindi[i]) to++;
			if (hindi[i]) {
				const converted = toKrutiDev(source.slice(i, to));
				this.note(converted);
				this.report.words += countWords(source.slice(i, to));
				for (const piece of converted.pieces) result.push({ from: piece.from + i, to: piece.to + i, text: piece.text });
			} else result.push({ from: i, to, text: '' });
			i = to;
		}
		let at = 0;
		let k = 0;
		for (const run of runs) {
			const parts: { old: boolean; xml: string; from?: number; to?: number }[] = [];
			let changed = false;
			let rest = 0;
			for (const item of run.items) {
				if (item.kind !== 'text' || item.tag === 'sym') {
					parts.push({ old: false, xml: '', from: item.from, to: item.to });
					continue;
				}
				const end = at + item.text.length;
				for (let i = at; i < end; ) {
					let to = i;
					while (to < end && hindi[to] === hindi[i]) to++;
					if (hindi[i]) {
						let text = '';
						while (k < result.length && result[k]!.from < i) k++;
						for (; k < result.length && result[k]!.from < to; k++) text += result[k]!.text;
						parts.push({ old: true, xml: this.element(w, item.tag, text) });
						changed = true;
					} else {
						parts.push({ old: false, xml: this.element(w, item.tag, source.slice(i, to)) });
						rest += countWords(source.slice(i, to));
					}
					i = to;
				}
				at = end;
			}
			if (!changed) {
				this.count(run);
				continue;
			}
			if (rest && run.look.ascii) this.left.set(run.look.ascii, (this.left.get(run.look.ascii) ?? 0) + rest);
			const kruti = this.toKruti(run.rPr, w, run.look);
			let out = '';
			for (let i = 0; i < parts.length; ) {
				let to = i;
				while (to < parts.length && parts[to]!.old === parts[i]!.old) to++;
				out += `${run.open}${parts[i]!.old ? kruti : run.rPr}${parts.slice(i, to).map((part) => (part.from === undefined ? part.xml : edits.take(xml, part.from, part.to!))).join('')}</${w}:r>`;
				i = to;
			}
			edits.add(run.from, run.to, out);
		}
		return source;
	}

	/** List numbers have punctuation of their own: “%1-” draws “1.” in the old font. */
	numbering(xml: string, w: string): string {
		const root = elements(parseXml(xml))[0];
		const used = new Map<string, boolean>();
		for (const num of childrenOf(root, 'w:num')) {
			const abstract = child(num, 'w:abstractNumId')?.attrs['w:val'];
			for (let level = 0; level < 9; level++) {
				const old = this.lists.get(`${num.attrs['w:numId']}/${level}`);
				if (old !== undefined) used.set(`${abstract}/${level}`, old && (used.get(`${abstract}/${level}`) ?? true));
			}
		}
		const edits = new Edits();
		let abstract = '';
		let level: { from: number; id: string; text?: Tag; sizes: Tag[] } | undefined;
		const value = (tag: Tag, name: string) => new RegExp(`\\s${w}:${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`).exec(xml.slice(tag.from, tag.to))?.slice(1).find((v) => v !== undefined);
		for (const tag of tagsIn(xml)) {
			if (tag.name === `${w}:abstractNum` && tag.kind === 'open') abstract = value(tag, 'abstractNumId') ?? '';
			else if (tag.name === `${w}:lvl` && tag.kind === 'open') level = { from: tag.from, id: `${abstract}/${value(tag, 'ilvl')}`, sizes: [] };
			else if (tag.name === `${w}:lvlText` && level && tag.kind !== 'close') level.text = tag;
			else if ((tag.name === `${w}:sz` || tag.name === `${w}:szCs`) && level && tag.kind === 'alone') level.sizes.push(tag);
			else if (tag.name === `${w}:lvl` && tag.kind === 'close' && level) {
				const source = xml.slice(level.from, tag.to);
				const look = this.looks.read(child(elements(parseXml(source))[0], 'w:rPr'));
				const old = look.ascii ? fontLayout(look.ascii) === 'kruti-dev' : used.get(level.id);
				if (old && look.sz) for (const { name, from, to } of level.sizes) edits.add(from, to, `<${name} ${w}:val="${this.size(look.sz, SCALE)}"/>`);
				if (old && level.text) {
					const { from, to } = level.text;
					edits.add(from, to, xml.slice(from, to).replace(new RegExp(`(\\s${w}:val\\s*=\\s*)(?:"([^"]*)"|'([^']*)')`), (_, name: string, a?: string, b?: string) => `${name}"${encode(decode(a ?? b ?? '').split(/(%\d)/).map((part, i) => (i % 2 ? part : this.plain(part))).join(''))}"`));
				}
				level = undefined;
			}
		}
		return this.renameFonts(edits.apply(xml));
	}

	/** Old WordArt has its text in an attribute, next to its font. */
	wordArt(xml: string): string {
		if (!this.forward || !xml.includes(':textpath')) return xml;
		return xml.replace(/<\w+:textpath\b(?:[^>"']|"[^"]*"|'[^']*')*>/g, (tag) => {
			const font = /font-family:\s*(?:&quot;|["'])?([^;"'&]+)/i.exec(tag)?.[1]?.trim();
			if (fontLayout(font) !== 'kruti-dev') return tag;
			return tag.replace(/(\sstring\s*=\s*)(?:"([^"]*)"|'([^']*)')/, (_, name: string, a?: string, b?: string) => {
				const text = decode(a ?? b ?? '');
				this.report.words += countWords(text);
				return `${name}"${encode(this.plain(text))}"`;
			}).replace(font!, this.options.font);
		});
	}
}

const ADVICE: OfficeAdvice = {
	locked: uiLabel('Open it in Office, remove the password and save a copy.'),
	older: uiLabel('Convert it with DOC to DOCX first.'),
	signed: uiLabel('Changing it would break the signature.')
};

/** XML can be in UTF-16, though hardly any is. It's written back as UTF-8. */
function readText(data: Uint8Array): string {
	if (data[0] === 0xff && data[1] === 0xfe) return new TextDecoder('utf-16le').decode(data).replace(/(<\?xml[^>]*encoding\s*=\s*["'])[^"']*/i, '$1UTF-8');
	if (data[0] === 0xfe && data[1] === 0xff) return new TextDecoder('utf-16be').decode(data).replace(/(<\?xml[^>]*encoding\s*=\s*["'])[^"']*/i, '$1UTF-8');
	return strFromU8(data);
}

const WORDML = /xmlns:([\w-]+)\s*=\s*["'](?:http:\/\/schemas\.openxmlformats\.org\/wordprocessingml\/2006\/main|http:\/\/purl\.oclc\.org\/ooxml\/wordprocessingml\/main)["']/;
const TEXT_PARTS = /^(?:document|hdr|ftr|footnotes|endnotes|comments|glossaryDocument)$/;
/** More text than this in one part would take longer than anybody waits. */
const LARGEST = 80 * 1024 * 1024;

interface Part {
	name: string;
	xml: string;
	/** What the file calls Word's own names, usually w. */
	w: string;
	root: string;
	folder: string;
}

/** Which way a document needs to go: whichever of the two it has more of. */
export function convertWord(bytes: Uint8Array, name: string, options: Omit<WordOptions, 'direction'> & { direction?: Direction }): { data: Uint8Array; direction: Direction; report: WordReport } {
	const office = openOffice(bytes, name, ADVICE);
	const parts: Part[] = [];
	const themes = new Map<string, string>();
	let drawings = false;
	for (const [path, data] of office.parts) {
		if (!/^word\/.*\.xml$/i.test(path)) continue;
		if (data.length > LARGEST) throw new ToolError('This file is too large to open here.', 'Split it into smaller files first.');
		const folder = /^word\/glossary\//i.test(path) ? 'glossary' : '';
		if (/^word\/(?:glossary\/)?theme\//i.test(path)) {
			themes.set(folder, readText(data));
			continue;
		}
		if (/^word\/(?:charts|diagrams)\//i.test(path)) {
			if (/typeface\s*=\s*["']\s*(?:Kruti\s?Dev|DevLys)/i.test(readText(data))) drawings = true;
			continue;
		}
		const xml = readText(data);
		const w = WORDML.exec(xml.slice(0, 20_000))?.[1];
		const [, prefix, root] = /<([\w-]+):(\w+)[\s>]/.exec(xml.replace(/^(?:\s|<\?[\s\S]*?\?>|<!--[\s\S]*?-->)+/, '').slice(0, 200)) ?? [];
		if (w && prefix === w) parts.push({ name: path, xml, w, root: root!, folder });
	}
	if (!parts.some((part) => part.root === 'document')) throw new ToolError('This isn’t a Word document.', 'Choose a DOCX file.');

	const looks = new Map<string, Looks>();
	const looksFor = (folder: string) => {
		let found = looks.get(folder);
		if (!found) {
			const styles = parts.find((part) => part.root === 'styles' && part.folder === folder && !/stylesWithEffects/i.test(part.name));
			const theme = themes.get(folder);
			looks.set(folder, (found = new Looks(styles && elements(parseXml(styles.xml))[0], theme ? elements(parseXml(theme))[0] : undefined)));
		}
		return found;
	};

	const work = (direction: Direction) => {
		const converter = new WordConverter({ ...options, direction }, looksFor(''));
		const changed = new Map<string, string>();
		const texts = parts.filter((part) => TEXT_PARTS.test(part.root)).sort((a, b) => Number(b.root === 'document') - Number(a.root === 'document'));
		for (const part of texts) {
			converter.use(looksFor(part.folder));
			const xml = converter.renameFonts(converter.wordArt(converter.document(part.xml, part.w)));
			if (xml !== part.xml) changed.set(part.name, xml);
		}
		if (direction === 'unicode')
			for (const part of parts) {
				if (part.root !== 'styles' && part.root !== 'numbering') continue;
				converter.use(looksFor(part.folder));
				const xml = part.root === 'numbering' && !part.folder ? converter.numbering(part.xml, part.w) : converter.renameFonts(part.xml);
				if (xml !== part.xml) changed.set(part.name, xml);
			}
		return { changed, converter };
	};

	let direction = options.direction ?? 'unicode';
	let { changed, converter } = work(direction);
	if (!options.direction && !converter.report.words) {
		const other = work('krutidev');
		if (other.converter.report.words) {
			direction = 'krutidev';
			({ changed, converter } = other);
		}
	}
	if (direction === 'unicode')
		for (const path of office.parts.keys())
			if (/^word\/(?:glossary\/)?theme\/.*\.xml$/i.test(path)) {
				const xml = readText(office.parts.get(path)!);
				const renamed = converter.renameFonts(xml);
				if (renamed !== xml) changed.set(path, renamed);
			}
	const report = { ...converter.finish(), drawings };
	if (!report.words) return { data: bytes, direction, report };
	for (const [path, xml] of changed) office.parts.set(path, strToU8(xml));
	return { data: packOffice(office), direction, report };
}
