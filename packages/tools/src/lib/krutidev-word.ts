/**
 * Word documents with Hindi in Kruti Dev, and the other way round. Only the letters set in the old font change, with the
 * font, size and weight that Word looks up for them. Every other character of the file stays exactly as it was: the XML
 * is edited in place, never written again from a tree.
 */
import { ToolError, uiLabel } from '@tiffin/core';
import { strFromU8, strToU8 } from 'fflate';
import { areEnglish, findEnglish, HINDI, KRUTI_DEV, markHindi, toKrutiDev, toUnicode, type Converted, type Direction } from './krutidev';
import { openOffice, packOffice, type OfficeAdvice } from './office-package';
import { at as child, childrenOf, elements, parseXml, type Xml } from './ooxml';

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
			if (c === '<') throw damaged();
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

/** Changes to a text, applied at once. They never overlap. Kept by where they are, to find those in a piece of it. */
class Edits {
	private readonly blocks = new Map<number, { from: number; to: number; text: string }[]>();
	add(from: number, to: number, text: string): void {
		const block = this.blocks.get(from >> 12);
		if (block) block.push({ from, to, text });
		else this.blocks.set(from >> 12, [{ from, to, text }]);
	}
	/** A piece of the source with the changes inside it, which it then has already: a text box in a run that is split. */
	take(source: string, from: number, to: number): string {
		const inner = new Edits();
		for (let i = from >> 12; i <= to >> 12; i++) {
			const block = this.blocks.get(i);
			if (!block) continue;
			const rest = block.filter((edit) => {
				if (edit.from < from || edit.to > to) return true;
				inner.add(edit.from - from, edit.to - from, edit.text);
				return false;
			});
			if (rest.length < block.length) this.blocks.set(i, rest);
		}
		return inner.apply(source.slice(from, to));
	}
	apply(source: string): string {
		const all = [...this.blocks.values()].flat().sort((a, b) => a.from - b.from || a.to - b.to);
		if (!all.length) return source;
		const out: string[] = [];
		let at = 0;
		for (const { from, to, text } of all) {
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
	/** With either of these (w:cs and w:rtl), Latin letters and digits have that look too. */
	complex?: boolean;
	rtl?: boolean;
}
const TOGGLES = ['b', 'bCs', 'i', 'iCs'] as const;
const isOn = (value: string | undefined) => !/^(?:0|false|off)$/.test(value ?? '');

/** The look of everything in a run but Devanagari, which is also what Kruti Dev is typed in. */
const latin = (look: Look) => (look.complex || look.rtl ? { font: look.cs, sz: look.szCs, b: look.bCs, i: look.iCs } : { font: look.ascii, sz: look.sz, b: look.b, i: look.i });
const isOld = (look: Look) => fontLayout(latin(look).font) === 'kruti-dev';

const NAMESPACE = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
/** An element cut out of a file, whatever that file calls Word's names. */
const fragment = (xml: string, w: string) => elements(elements(parseXml(`<${w}:x xmlns:${w}="${NAMESPACE}">${xml}</${w}:x>`))[0])[0];

/** Parts of a table that its style can give another look, in the order they apply, and where w:cnfStyle has them. */
const REGIONS: [name: string, digit: number, attribute: string][] = [
	['band1Vert', 4, 'oddVBand'], ['band2Vert', 5, 'evenVBand'], ['band1Horz', 6, 'oddHBand'], ['band2Horz', 7, 'evenHBand'], ['firstRow', 0, 'firstRow'], ['lastRow', 1, 'lastRow'],
	['firstCol', 2, 'firstColumn'], ['lastCol', 3, 'lastColumn'], ['nwCell', 9, 'firstRowFirstColumn'], ['neCell', 8, 'firstRowLastColumn'], ['swCell', 11, 'lastRowFirstColumn'], ['seCell', 10, 'lastRowLastColumn']
];

/** What a style comes down to, with everything it's based on. */
interface Resolved {
	look: Look;
	/** The list it puts its paragraphs in. */
	list?: { id: string; level: string };
	regions: Map<string, Look>;
}

class Looks {
	private readonly fonts = new Map<string, string>();
	private readonly styles = new Map<string, Xml>();
	private readonly ready = new Map<string, Resolved>();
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
			} else if (name === 'w:cs') look.complex = isOn(value);
			else if (name === 'w:rtl') look.rtl = isOn(value);
			else {
				const toggle = TOGGLES.find((key) => name === `w:${key}`);
				if (toggle) look[toggle] = isOn(value);
			}
		}
		return look;
	}

	/** Each style is looked up once, however many others it's based on. */
	private style(id: string | undefined): Resolved {
		const chain: string[] = [];
		const seen = new Set<string>();
		let next = id ?? '';
		while (this.styles.has(next) && !this.ready.has(next) && !seen.has(next)) {
			chain.push(next);
			seen.add(next);
			next = child(this.styles.get(next), 'w:basedOn')?.attrs['w:val'] ?? '';
		}
		let known = this.ready.get(next) ?? { look: {}, regions: new Map<string, Look>() };
		for (const name of chain.reverse()) {
			const style = this.styles.get(name);
			const numbers = child(style, 'w:pPr', 'w:numPr');
			const list = child(numbers, 'w:numId')?.attrs['w:val'];
			const own = childrenOf(style, 'w:tblStylePr');
			let { regions } = known;
			if (own.length) {
				regions = new Map(regions);
				for (const part of own) regions.set(part.attrs['w:type'] ?? '', { ...regions.get(part.attrs['w:type'] ?? ''), ...this.read(child(part, 'w:rPr')) });
			}
			known = { look: { ...known.look, ...this.read(child(style, 'w:rPr')) }, list: list ? { id: list, level: child(numbers, 'w:ilvl')?.attrs['w:val'] ?? '0' } : known.list, regions };
			this.ready.set(name, known);
		}
		return known;
	}

	list(id: string | undefined): Resolved['list'] {
		return this.style(id ?? this.paragraph).list;
	}

	/** Direct formatting wins. Bold in two of the styles around some text cancels out, as it does in Word. */
	of(paragraph: string | undefined, table: Table | undefined, rPr: Xml | undefined): Look {
		const { look: whole, regions } = this.style(table?.style);
		const cells: Look = Object.assign({}, whole, ...REGIONS.flatMap(([name]) => (table?.regions.has(name) && regions.get(name)) || []));
		const styles = [cells, this.style(paragraph ?? this.paragraph).look, this.style(child(rPr, 'w:rStyle')?.attrs['w:val']).look];
		const look: Look = Object.assign({}, this.defaults, ...styles);
		for (const key of TOGGLES) if (styles.some((style) => style[key] !== undefined)) look[key] = styles.filter((style) => style[key]).length % 2 === 1;
		return Object.assign(look, this.read(rPr));
	}
}

/** The table around some text: its style, and which parts of it the text is in. */
interface Table {
	style?: string;
	regions: ReadonlySet<string>;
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
	/** The element's name as the file has it, such as w:t, w:delText or m:t. */
	tag: string;
	text: string;
}
/** A form field or content control, and what else in it has to change with its text. */
interface Control {
	/** The choices of a list. One that is chosen gets the font of the text it replaces. */
	choices: Tag[];
	fonts: Tag[];
	/** Where the text comes from. Word would put the old one back from there. */
	binding?: Tag;
	outer?: Control;
	done?: boolean;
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
	control?: Control;
	/** Text in an equation, set in a font of its own. Everything else there is in Word's font for equations. */
	math?: boolean;
}
interface Paragraph {
	style?: string;
	table?: Table;
	runs: Run[];
	/** The mark at its end has a font too: an empty line is as high as that. */
	mark: { from: number; to: number; rPr: string; before: string; after: string };
	list?: string;
	level?: string;
}

/** Where a page ended the last time, or a word can be divided. Neither ends it. */
const INVISIBLE = /:(?:lastRenderedPageBreak|softHyphen)$/;
const WORD = /[^\s]+/g;
const countWords = (text: string) => text.match(WORD)?.length ?? 0;
/** Fields that draw text from their own code, such as fractions made with EQ. */
const DRAWS_ITSELF = /^\s*(?:EQ|QUOTE|MACROBUTTON|GOTOBUTTON|FILLIN|ASK|IF|SET)\s/i;

class WordConverter {
	readonly report: WordReport = { words: 0, left: [], unchecked: [], unknown: [], guesses: [], sample: '', drawings: false };
	private readonly left = new Map<string, number>();
	private readonly unchecked = new Set<string>();
	private readonly unknown = new Map<string, number>();
	private readonly guesses = new Set<string>();
	private readonly sample: string[] = [];
	private readonly seen = new Map<string, Look>();
	/** List levels, and whether the text of their paragraphs was in Kruti Dev. */
	private lists = new Map<string, boolean>();
	private readonly forward: boolean;
	private looks!: Looks;

	constructor(private readonly options: WordOptions) {
		this.forward = options.direction === 'unicode';
	}

	/** Parts of a file can have styles and lists of their own, such as its building blocks. */
	use(looks: Looks, lists: Map<string, boolean>): this {
		this.looks = looks;
		this.lists = lists;
		this.seen.clear();
		return this;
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

	/** The fonts named in some XML, with the old one replaced by the new one. Only for what has no text of its own. */
	renameFonts(xml: string): string {
		return xml.replace(/(\s(?:[\w-]+:)?(?:ascii|hAnsi|cs|eastAsia|typeface)\s*=\s*)("[^"]*"|'[^']*')/g, (all, name: string, value: string) => (fontLayout(decode(value.slice(1, -1)).trim()) === 'kruti-dev' ? `${name}"${this.options.font}"` : all));
	}

	/**
	 * What people type next in a style isn't in the old font any more. The looks a table style has for some of its rows
	 * keep it: a file can fail to say which text they are for, and that stays readable then.
	 */
	styles(xml: string, w: string): string {
		return xml
			.split(new RegExp(`(<${w}:tblStylePr[\\s>][\\s\\S]*?</${w}:tblStylePr\\s*>)`))
			.map((part, i) => (i % 2 ? part : this.renameFonts(part)))
			.join('');
	}

	/** Plain text that isn't in a paragraph: a list's number, a choice in a form, or old WordArt. */
	private plain(text: string, keep?: string[]): string {
		return this.note(toUnicode(text, keep)).join('');
	}
	private attribute(tag: string, name: string, change = (text: string) => this.plain(text)): string {
		return tag.replace(new RegExp(`(\\s${name}\\s*=\\s*)(?:"([^"]*)"|'([^']*)')`), (_, start: string, a?: string, b?: string) => `${start}"${encode(change(decode(a ?? b ?? '')))}"`);
	}

	private size(from: number | undefined, factor: number): number {
		return Math.max(2, Math.round((from ?? 20) * (this.options.resize ? factor : 1)));
	}

	private toHindi(rPr: string, w: string, look: Look, only = false): string {
		const { font } = this.options;
		const from = latin(look);
		const size = this.size(from.sz, SCALE);
		const set: Record<string, string> = {};
		const old = partsOf(rPr || `<${w}:rPr></${w}:rPr>`);
		const fonts = old.find((part) => part.name === `${w}:rFonts`)?.xml ?? '';
		// What only counts for East Asian letters stays. A theme's font would win over the one named here.
		const kept = [...this.renameFonts(fonts).matchAll(/\s[\w:-]*(?:eastAsia|hint)\w*\s*=\s*(?:"[^"]*"|'[^']*')/g)].map(([part]) => part).join('');
		// A single symbol leaves the font of the text around it alone.
		set.rFonts = only ? `<${w}:rFonts${[...fonts.matchAll(/\s[\w:-]*(?:ascii|hAnsi)\w*\s*=\s*(?:"[^"]*"|'[^']*')/g)].map(([part]) => part).join('')} ${w}:cs="${font}"${kept}/>` : `<${w}:rFonts ${w}:ascii="${font}" ${w}:hAnsi="${font}" ${w}:cs="${font}"${kept}/>`;
		if (!only && size !== look.sz) set.sz = `<${w}:sz ${w}:val="${size}"/>`;
		if (size !== look.szCs) set.szCs = `<${w}:szCs ${w}:val="${size}"/>`;
		const toggle = (name: string, now: boolean | undefined, wanted: boolean | undefined) => {
			if (!!now !== !!wanted) set[name] = wanted ? `<${w}:${name}/>` : `<${w}:${name} ${w}:val="0"/>`;
		};
		if (!only) toggle('b', look.b, from.b);
		toggle('bCs', look.bCs, from.b);
		if (!only) toggle('i', look.i, from.i);
		toggle('iCs', look.iCs, from.i);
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
		// These would give the letters it's typed in the size and weight for Devanagari.
		if (look.complex) set.cs = `<${w}:cs ${w}:val="0"/>`;
		if (look.rtl) set.rtl = `<${w}:rtl ${w}:val="0"/>`;
		return setProperties(rPr, w, set);
	}

	private element(tag: string, text: string): string {
		const name = tag.replace(/:sym$/, ':t');
		return `<${name}${/^\s|\s$|\s\s/.test(text) ? ' xml:space="preserve"' : ''}>${encode(text)}</${name}>`;
	}

	/** Goes through a part with paragraphs in it: the document, a header, notes, comments. */
	document(xml: string, w: string): string {
		const edits = new Edits();
		const named = (name: string) => `${w}:${name}`;
		const [P, R, RPR, PPR, T, DELETED, SYMBOL, TABLE, CODE, SDT, SDTPR, NUMPR] = ['p', 'r', 'rPr', 'pPr', 't', 'delText', 'sym', 'tbl', 'instrText', 'sdt', 'sdtPr', 'numPr'].map(named) as [string, string, string, string, string, string, string, string, string, string, string, string];
		const REMOVED = new Set(['del', 'moveFrom'].map(named));
		const math = /xmlns:([\w-]+)\s*=\s*["'](?:http:\/\/schemas\.openxmlformats\.org\/officeDocument\/2006\/math|http:\/\/purl\.oclc\.org\/ooxml\/officeDocument\/math)["']/.exec(xml.slice(0, 20_000))?.[1] ?? 'm';
		const [MR, MRPR, NORMAL, MT] = ['r', 'rPr', 'nor', 't'].map((name) => `${math}:${name}`) as [string, string, string, string];
		const paragraphs: Paragraph[] = [];
		const tables: { style?: string; row: string[]; cell: string[] }[] = [];
		/** Runs can hold text boxes, with paragraphs and runs of their own. */
		const runs: { run: Run; depth: number }[] = [];
		let control: Control | undefined;
		const path: string[] = [];
		const starts: Tag[] = [];
		let removed = 0;
		/** The parts of the table that the current paragraph says it's in. */
		let regions: string[] = [];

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
				if (kind === 'open' && REMOVED.has(name)) removed++;
				if (name === TABLE) tables.push({ row: [], cell: [] });
				else if (name === P) {
					const table = tables.at(-1);
					regions = [];
					paragraphs.push({ table: table && { style: table.style, regions: new Set([...table.row, ...table.cell]) }, runs: [], mark: { from: tag.to, to: tag.to, rPr: '', before: `<${w}:pPr>`, after: `</${w}:pPr>` } });
				} else if ((name === R || name === MR) && kind === 'open' && paragraphs.length) {
					runs.push({ run: { from: tag.from, to: tag.to, open: xml.slice(tag.from, tag.to), rPr: '', rPrFrom: tag.to, rPrTo: tag.to, look: {}, items: [], removed: removed > 0, control }, depth: path.length + 1 });
				} else if (name === SDT && kind === 'open') control = { choices: [], fonts: [], outer: control };
				else if (inside === SDTPR || parent(2) === SDTPR) {
					if (name === named('listItem')) control?.choices.push(tag);
					else if (name === named('rFonts')) control?.fonts.push(tag);
					else if (/:dataBinding$/.test(name) && kind === 'alone' && control) control.binding = tag;
				} else if (run && (name === named('listEntry') || (name === named('default') && inside === named('textInput')))) (run.run.control ??= { choices: [], fonts: [] }).choices.push(tag);
				else if (name === named('tblStyle') && tables.length) tables.at(-1)!.style ??= attribute(tag, 'val');
				else if (name === named('tr') && tables.length) Object.assign(tables.at(-1)!, { row: [], cell: [] });
				else if (name === named('tc') && tables.length) tables.at(-1)!.cell = [];
				else if (name === named('cnfStyle') && tables.length) {
					const digits = attribute(tag, 'val') ?? '';
					const found = REGIONS.filter(([, digit, attr]) => digits[digit] === '1' || /^(?:1|true|on)$/.test(attribute(tag, attr) ?? '')).map(([region]) => region);
					if (inside === named('trPr')) tables.at(-1)!.row = found;
					else if (inside === named('tcPr')) tables.at(-1)!.cell = found;
					else if (inside === PPR) regions = found;
				} else if (inside === PPR && parent(2) === P) {
					if (name === named('pStyle')) paragraphs.at(-1)!.style = attribute(tag, 'val');
				} else if (inside === NUMPR && parent(2) === PPR && parent(3) === P) {
					if (name === named('numId')) paragraphs.at(-1)!.list = attribute(tag, 'val');
					else if (name === named('ilvl')) paragraphs.at(-1)!.level = attribute(tag, 'val');
				} else if (name === NORMAL && inside === MRPR && run) run.run.math = !/["'](?:0|false|off)["']/.test(xml.slice(tag.from, tag.to));
				if (kind === 'open') path.push(name);
			}
			if (!closes) continue;

			const start = kind === 'alone' ? tag : starts.pop()!;
			if (kind === 'close') {
				path.pop();
				if (REMOVED.has(name)) removed--;
				if (name === SDT) control = control?.outer;
			}
			if (direct && run && name !== R && name !== MR) {
				const raw = () => (kind === 'alone' ? '' : xml.slice(start.to, tag.from));
				if (name === RPR) Object.assign(run.run, { rPr: xml.slice(start.from, tag.to), rPrFrom: start.from, rPrTo: tag.to });
				// In an equation, its own properties come first.
				else if (name === MRPR) Object.assign(run.run, { rPrFrom: tag.to, rPrTo: tag.to });
				else {
					const symbol = name === SYMBOL && fontLayout(attribute(tag, 'font')) === 'kruti-dev' ? String.fromCharCode(parseInt(attribute(tag, 'char') ?? '', 16) || 0x20) : '';
					// Also when it's empty: that doesn't end a word.
					const isText = name === T || name === DELETED || name === MT || symbol !== '';
					run.run.items.push({ kind: isText ? 'text' : 'other', from: start.from, to: tag.to, tag: name, text: symbol || (isText || name === CODE ? decode(raw()) : '') });
				}
			} else if ((name === R || name === MR) && kind === 'close' && run && paragraphs.length) {
				runs.pop();
				run.run.to = tag.to;
				if (name === R) run.run.math = undefined;
				if (name === R || run.run.math) paragraphs.at(-1)!.runs.push(run.run);
			} else if (name === RPR && inside === PPR && parent(2) === P) paragraphs.at(-1)!.mark = { from: start.from, to: tag.to, rPr: xml.slice(start.from, tag.to), before: '', after: '' };
			else if (name === PPR && inside === P) {
				const paragraph = paragraphs.at(-1)!;
				if (regions.length && paragraph.table) paragraph.table = { ...paragraph.table, regions: new Set([...paragraph.table.regions, ...regions]) };
				if (paragraph.mark.before) {
					// The mark's own look goes last, before the section and tracked changes.
					const place = xml.slice(start.from, tag.to).search(new RegExp(`<${w}:(?:sectPr|pPrChange)[\\s>/]`));
					const at = kind === 'alone' ? tag.to : place < 0 ? tag.from : start.from + place;
					paragraph.mark = kind === 'alone' ? { from: start.from, to: tag.to, rPr: '', before: `<${w}:pPr>`, after: `</${w}:pPr>` } : { from: at, to: at, rPr: '', before: '', after: '' };
				}
			} else if (name === P && paragraphs.length) {
				const paragraph = paragraphs.pop()!;
				if (kind === 'alone') Object.assign(paragraph.mark, { from: tag.from, to: tag.to, before: `${xml.slice(tag.from, tag.to - 2).trimEnd()}><${w}:pPr>`, after: `</${w}:pPr></${w}:p>` });
				this.paragraph(paragraph, xml, w, edits);
			} else if (name === TABLE) tables.pop();
		}
		return edits.apply(xml);
	}

	private look(paragraph: Paragraph, rPr: string, w: string): Look {
		const { style = '', table } = paragraph;
		const key = `${style}\n${table?.style ?? ''}\n${[...(table?.regions ?? [])].join()}\n${rPr}`;
		let look = this.seen.get(key);
		if (!look) {
			look = this.looks.of(paragraph.style, table, rPr ? fragment(rPr, w) : undefined);
			if (this.seen.size < 20_000) this.seen.set(key, look);
		}
		return look;
	}

	private paragraph(paragraph: Paragraph, xml: string, w: string, edits: Edits): void {
		const equations = paragraph.runs.filter((run) => run.math);
		const runs = paragraph.runs.filter((run) => !run.math);
		for (const run of runs) run.look = this.look(paragraph, run.rPr, w);
		// The words of an equation are only in a font that is named right there. Their size can come from the paragraph.
		for (const run of equations) {
			const { ascii, hAnsi, cs } = run.rPr ? this.looks.read(fragment(run.rPr, w)) : ({} as Look);
			run.look = { ...this.look(paragraph, run.rPr, w), ascii, hAnsi, cs };
		}
		const before = this.report.words;
		const convert = (some: Run[]) => (this.forward ? this.hindi(some, xml, w, edits) : this.kruti(some, xml, w, edits));
		const text = convert(runs.filter((run) => !run.removed));
		if (this.report.words > before && this.sample.length < 12) this.sample.push(text.trim());
		convert(runs.filter((run) => run.removed));
		for (const run of equations) this.equation(run, xml, w, edits);

		if (!this.forward) return;
		const { mark } = paragraph;
		const look = this.look(paragraph, mark.rPr, w);
		const old = isOld(look);
		const inherited = this.looks.list(paragraph.style);
		const id = paragraph.list ?? inherited?.id;
		if (id) {
			const list = `${id}/${paragraph.level ?? (paragraph.list ? '0' : inherited?.level)}`;
			this.lists.set(list, old && (this.lists.get(list) ?? true));
		}
		if (old) edits.add(mark.from, mark.to, `${mark.before}${this.toHindi(mark.rPr, w, look)}${mark.after}`);
	}

	private leave(font: string | undefined, words: number): void {
		if (!font || !words) return;
		if (fontLayout(font) === 'unchecked') this.unchecked.add(font);
		this.left.set(font, (this.left.get(font) ?? 0) + words);
	}
	private count(run: Run): void {
		const text = run.items.map((item) => (item.kind === 'text' ? item.text : '')).join('');
		this.leave(HINDI.test(text) ? run.look.cs : latin(run.look).font, countWords(text));
	}

	/** What belongs to a form field or a content control changes with its text. */
	private controls(run: Run, runs: Run[], xml: string, w: string, edits: Edits): void {
		for (let control = run.control; control && !control.done; control = control.outer) {
			control.done = true;
			if (control.binding) edits.add(control.binding.from, control.binding.to, '');
			if (!this.forward) continue;
			for (const { from, to } of control.fonts) edits.add(from, to, this.renameFonts(xml.slice(from, to)));
			const choices = control.choices.map(({ name, from, to }) => {
				const tag = xml.slice(from, to);
				const shown = `${w}:${name.endsWith(':listItem') ? (tag.includes(':displayText') ? 'displayText' : 'value') : 'val'}`;
				let text = '';
				this.attribute(tag, shown, (value) => (text = value));
				return { from, to, tag, shown, text };
			});
			// Word lists them in a font of its own, so English ones are typed as English: “Choose an item.”
			const shown = runs.filter((other) => other.control === control).flatMap(({ items }) => items.map(({ kind, text }) => (kind === 'text' ? text : ''))).join('');
			const english = areEnglish(choices.map(({ text }) => text), shown);
			for (const [i, { from, to, tag, shown }] of choices.entries()) if (!english[i]) edits.add(from, to, this.attribute(tag, shown, (text) => this.plain(text, findEnglish(text))));
		}
	}

	/** Runs with the code of a field that draws its own text. They keep their font, or it would be unreadable. */
	private drawn(runs: Run[], xml: string): Set<Run> {
		const drawn = new Set<Run>();
		const fields: { code: string; runs: Set<Run> }[] = [];
		for (const run of runs)
			for (const { tag, text, from, to } of run.items) {
				if (tag.endsWith(':instrText')) {
					const field = fields.at(-1);
					if (field) field.code += text;
					field?.runs.add(run);
				} else if (tag.endsWith(':fldChar')) {
					const type = /fldCharType\s*=\s*["'](\w+)/.exec(xml.slice(from, Math.min(to, from + 300)))?.[1];
					if (type === 'begin') fields.push({ code: '', runs: new Set() });
					else {
						const field = type === 'end' ? fields.pop() : fields.at(-1);
						if (!field || !DRAWS_ITSELF.test(field.code)) continue;
						if (isOld([...field.runs][0]?.look ?? {})) this.leave(latin([...field.runs][0]!.look).font, countWords(field.code) - 1);
						for (const other of field.runs) drawn.add(other);
						field.code = '';
					}
				}
			}
		return drawn;
	}

	/** Kruti Dev to Unicode. Word splits its text anywhere, so words are put together before they are read. */
	private hindi(runs: Run[], xml: string, w: string, edits: Edits): string {
		let line = '';
		let streak: Item[] = [];
		const texts = new Map<Item, string>();
		const flush = () => {
			if (!streak.length) return;
			const source = streak.map((item) => item.text).join('');
			const result = toUnicode(source);
			this.note(result);
			this.report.words += countWords(source);
			let at = 0;
			let k = 0;
			for (const item of streak) {
				const end = at + item.text.length;
				let text = '';
				for (; k < result.pieces.length && result.pieces[k]!.from < end; k++) text += result.pieces[k]!.text;
				texts.set(item, text);
				at = end;
			}
			streak = [];
		};
		for (const run of runs) {
			const old = isOld(run.look);
			for (const item of run.items) {
				if (item.kind === 'text' && (old || item.tag.endsWith(':sym'))) streak.push(item);
				else if (!INVISIBLE.test(item.tag)) flush();
			}
			if (!old && !run.items.some((item) => item.tag.endsWith(':sym') && item.kind === 'text')) this.count(run);
		}
		flush();
		const drawn = this.drawn(runs, xml);
		for (const run of runs) {
			const changed = run.items.filter((item) => texts.has(item));
			for (const item of run.items) line += texts.get(item) ?? (/:(?:tab|br)$/.test(item.tag) ? ' ' : item.kind === 'text' ? item.text : '');
			const old = isOld(run.look);
			// The font can come from a style, where it's gone afterwards.
			if (old && !changed.length && drawn.has(run)) {
				const { font } = latin(run.look);
				edits.add(run.rPrFrom, run.rPrTo, setProperties(run.rPr, w, { rFonts: `<${w}:rFonts ${w}:ascii="${font}" ${w}:hAnsi="${font}" ${w}:cs="${font}"/>` }));
				continue;
			}
			if (changed.length || old) edits.add(run.rPrFrom, run.rPrTo, this.toHindi(run.rPr, w, run.look, !old));
			if (changed.length || (old && run.control)) this.controls(run, runs, xml, w, edits);
			for (const item of changed) edits.add(item.from, item.to, this.element(item.tag, texts.get(item)!));
		}
		return line;
	}

	/** Words in an equation, which stay in one run. */
	private equation(run: Run, xml: string, w: string, edits: Edits): void {
		const texts = run.items.filter((item) => item.kind === 'text');
		const source = texts.map((item) => item.text).join('');
		if (this.forward ? !isOld(run.look) : !HINDI.test(source) || !markHindi(source).every((mark) => mark)) {
			this.count(run);
			return;
		}
		edits.add(run.rPrFrom, run.rPrTo, this.forward ? this.toHindi(run.rPr, w, run.look) : this.toKruti(run.rPr, w, run.look));
		for (const { tag, text, from, to } of texts) {
			this.report.words += countWords(text);
			edits.add(from, to, this.element(tag, this.note(this.forward ? toUnicode(text) : toKrutiDev(text)).join('')));
		}
	}

	/** Unicode to Kruti Dev. English stays in its own font, so a run with both is split. */
	private kruti(runs: Run[], xml: string, w: string, edits: Edits): string {
		const isText = (item: Item) => item.kind === 'text' && !item.tag.endsWith(':sym');
		let source = '';
		/** Where a tab, a line break or a picture ends a word. */
		const ends = new Set<number>();
		for (const run of runs)
			for (const item of run.items) {
				if (isText(item)) source += item.text;
				else if (!INVISIBLE.test(item.tag)) ends.add(source.length);
			}
		if (!HINDI.test(source)) {
			for (const run of runs) this.count(run);
			return source;
		}
		const hindi = markHindi(source);
		const result: { from: number; to: number; text: string }[] = [];
		for (let i = 0; i < source.length; ) {
			let to = i + 1;
			while (to < source.length && hindi[to] === hindi[i] && !ends.has(to)) to++;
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
				if (!isText(item)) {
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
						parts.push({ old: true, xml: this.element(item.tag, text) });
						changed = true;
					} else {
						parts.push({ old: false, xml: this.element(item.tag, source.slice(i, to)) });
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
			this.leave(latin(run.look).font, rest);
			this.controls(run, runs, xml, w, edits);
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
		// A list can take its levels from another one, through a style.
		const styled = new Map(childrenOf(root, 'w:abstractNum').map((list) => [child(list, 'w:styleLink')?.attrs['w:val'], list.attrs['w:abstractNumId']]));
		const levels = new Map(childrenOf(root, 'w:abstractNum').map((list) => [list.attrs['w:abstractNumId'], styled.get(child(list, 'w:numStyleLink')?.attrs['w:val'] ?? '-') ?? list.attrs['w:abstractNumId']]));
		const used = new Map<string, boolean>();
		for (const num of childrenOf(root, 'w:num')) {
			const abstract = levels.get(child(num, 'w:abstractNumId')?.attrs['w:val']);
			for (let level = 0; level < 9; level++) {
				const old = this.lists.get(`${num.attrs['w:numId']}/${level}`);
				if (old !== undefined) used.set(`${abstract}/${level}`, old && (used.get(`${abstract}/${level}`) ?? true));
			}
		}
		const edits = new Edits();
		/** Whether text at a level of the list at hand is in the old font. */
		let isUsed: (level: string) => boolean | undefined = () => undefined;
		let level: { from: number; id: string; text?: Tag; fonts: Tag[]; sizes: Tag[] } | undefined;
		const value = (tag: Tag, name: string) => new RegExp(`\\s${w}:${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`).exec(xml.slice(tag.from, tag.to))?.slice(1).find((v) => v !== undefined);
		for (const tag of tagsIn(xml)) {
			if (tag.kind === 'open' && tag.name === `${w}:abstractNum`) {
				const id = value(tag, 'abstractNumId');
				isUsed = (at) => used.get(`${id}/${at}`);
			} else if (tag.kind === 'open' && tag.name === `${w}:num`) {
				const id = value(tag, 'numId');
				isUsed = (at) => this.lists.get(`${id}/${at}`);
			} else if (tag.kind === 'open' && tag.name === `${w}:lvl`) level = { from: tag.from, id: value(tag, 'ilvl') ?? '0', fonts: [], sizes: [] };
			else if (!level) continue;
			else if (tag.name === `${w}:lvlText` && tag.kind !== 'close') level.text = tag;
			else if (tag.name === `${w}:rFonts` && tag.kind !== 'close') level.fonts.push(tag);
			else if ((tag.name === `${w}:sz` || tag.name === `${w}:szCs`) && tag.kind === 'alone') level.sizes.push(tag);
			else if (tag.name === `${w}:lvl` && tag.kind === 'close') {
				const look = this.looks.read(child(fragment(xml.slice(level.from, tag.to), w), 'w:rPr'));
				const { font, sz } = latin(look);
				if (font ? isOld(look) : isUsed(level.id)) {
					for (const { from, to } of level.fonts) edits.add(from, to, this.renameFonts(xml.slice(from, to)));
					if (sz) for (const { name, from, to } of level.sizes) edits.add(from, to, `<${name} ${w}:val="${this.size(sz, SCALE)}"/>`);
					if (level.text) {
						const { from, to } = level.text;
						edits.add(from, to, xml.slice(from, to).replace(new RegExp(`(\\s${w}:val\\s*=\\s*)(?:"([^"]*)"|'([^']*)')`), (_, name: string, a?: string, b?: string) => `${name}"${encode(decode(a ?? b ?? '').split(/(%\d)/).map((part, i) => (i % 2 ? part : this.plain(part))).join(''))}"`));
					}
				}
				level = undefined;
			}
		}
		return edits.apply(xml);
	}

	/** Old WordArt has its text in an attribute, next to its font. */
	wordArt(xml: string): string {
		if (!this.forward || !xml.includes(':textpath')) return xml;
		return xml.replace(/<[\w-]+:textpath\b(?:[^>"']|"[^"]*"|'[^']*')*>/g, (tag) => {
			const font = /font-family:\s*(?:&quot;|["'])?([^;"'&]+)/i.exec(tag)?.[1]?.trim();
			if (fontLayout(font) !== 'kruti-dev') return tag;
			this.report.words += countWords(decode(/\sstring\s*=\s*["']([^"']*)/.exec(tag)?.[1] ?? ''));
			return this.attribute(tag, 'string').replace(font!, this.options.font);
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
	const themes = new Map<string, { name: string; xml: string }>();
	/** Charts and diagrams, and whether they have text in the old font. */
	let figures = false;
	let drawings = false;
	for (const [path, data] of office.parts) {
		if (!/^word\/.*\.xml$/i.test(path)) continue;
		if (data.length > LARGEST) throw new ToolError('This file is too large to open here.', 'Split it into smaller files first.');
		const folder = /^word\/glossary\//i.test(path) ? 'glossary' : '';
		if (/^word\/(?:glossary\/)?theme\//i.test(path)) {
			themes.set(folder, { name: path, xml: readText(data) });
			continue;
		}
		if (/^word\/(?:charts|diagrams)\//i.test(path)) {
			figures = true;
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
			looks.set(folder, (found = new Looks(styles && elements(parseXml(styles.xml))[0], theme && elements(parseXml(theme.xml))[0])));
		}
		return found;
	};

	const work = (direction: Direction) => {
		const converter = new WordConverter({ ...options, direction });
		const changed = new Map<string, string>();
		const lists = new Map([...new Set(parts.map((part) => part.folder))].map((folder) => [folder, new Map<string, boolean>()]));
		const change = ({ name, xml }: Part, now: string) => {
			if (now !== xml) changed.set(name, now);
		};
		for (const part of parts.filter(({ root }) => TEXT_PARTS.test(root)).sort((a, b) => Number(b.root === 'document') - Number(a.root === 'document'))) {
			converter.use(looksFor(part.folder), lists.get(part.folder)!);
			change(part, converter.wordArt(converter.document(part.xml, part.w)));
		}
		if (direction === 'unicode')
			for (const part of parts) {
				converter.use(looksFor(part.folder), lists.get(part.folder)!);
				if (part.root === 'styles') change(part, converter.styles(part.xml, part.w));
				else if (part.root === 'numbering') change(part, converter.numbering(part.xml, part.w));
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
		for (const [folder, { name, xml }] of themes) {
			const renamed = converter.renameFonts(xml);
			// Charts and diagrams can take their font from here.
			if (renamed !== xml && figures && !folder) drawings = true;
			else if (renamed !== xml) changed.set(name, renamed);
		}
	const report = { ...converter.finish(), drawings };
	if (!report.words) return { data: bytes, direction, report };
	for (const [path, xml] of changed) office.parts.set(path, strToU8(xml));
	return { data: packOffice(office), direction, report };
}
