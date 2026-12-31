/** Reads a Word document into paragraphs and tables, with its lists numbered as Word shows them. */
import { ToolError } from '@tiffin/core';
import { formatListNumber } from './list-number';
import { drawingBlocks, drawingPictures, mathToTex, paragraph, paragraphsIn, pictureName, plain, plainText, type Block, type Cell, type Inline, type ListPlace, type Look, type Marks, type Paragraph } from './office-blocks';
import { alternative, at, child, childrenOf, descendants, elements, isElement, textOf, type OfficePackage, type Relation, type Xml } from './ooxml';

const val = (node: Xml | undefined, name?: string) => (name ? child(node, name) : node)?.attrs['w:val'];
const isOn = (value: string | undefined) => !/^(?:0|false|off)$/.test(value ?? '');

// ── Styles ─────────────────────────────────────────────────────────────────

type Props = Record<string, string>;
/** Scripts such as Arabic, Hebrew, Devanagari and Thai have a font, a size, bold and italic of their own. */
const COMPLEX = /[\u0590-\u109f\u1780-\u17ff\ufb1d-\ufdff\ufe70-\ufeff]/;
const TOGGLES: Record<string, string> = { 'w:b': 'bold', 'w:i': 'italic', 'w:bCs': 'bold-complex', 'w:iCs': 'italic-complex', 'w:strike': 'strike', 'w:dstrike': 'strike', 'w:caps': 'capitals', 'w:smallCaps': 'smallcaps', 'w:vanish': 'hidden' };
const TOGGLED = new Set(Object.values(TOGGLES));

/** Fixed-width fonts, which people use for code. */
const MONO = /^(?:consolas|courier|menlo|monaco|lucida console|andale mono|inconsolata|(?:source code|fira|cascadia|jetbrains|roboto|ibm plex|sf|dejavu sans|liberation|ubuntu|noto sans|pt|space|anonymous) ?(?:pro|code|mono)\b)/i;

interface Style {
	name: string;
	heading: number;
	role: Paragraph['role'];
	run: Props;
	para: Props;
	numId?: string;
	level: number;
	code: boolean;
	/** One of the styles for lines in a table of contents. Some people use them for other things. */
	listed: boolean;
}

/** The parts of a table that its style can format on their own, such as "firstRow". */
const partsOf = (style: Xml | undefined) => childrenOf(style, 'w:tblStylePr').map((part) => [part.attrs['w:type'] ?? '', child(part, 'w:rPr')] as const);

const PLAIN: Style = { name: '', heading: 0, role: 'body', run: {}, para: {}, level: 0, code: false, listed: false };

class Styles {
	private readonly nodes = new Map<string, Xml>();
	private readonly ready = new Map<string, Style>();
	private readonly fonts = new Map<string, string>();
	private readonly defaults: Props;
	readonly paragraph: string = '';
	readonly table: string = '';

	constructor(root: Xml | undefined, theme: Xml | undefined) {
		for (const kind of ['major', 'minor']) {
			const font = [...descendants(theme, `a:${kind}Font`)][0];
			for (const [script, use] of [['latin', 'Ascii'], ['latin', 'HAnsi'], ['ea', 'EastAsia'], ['cs', 'Bidi']] as const) this.fonts.set(`${kind}${use}`, child(font, `a:${script}`)?.attrs.typeface ?? '');
		}
		for (const node of childrenOf(root, 'w:style')) {
			const id = node.attrs['w:styleId'];
			if (!id) continue;
			this.nodes.set(id, node);
			if (!isOn(node.attrs['w:default'] ?? '0')) continue;
			if (node.attrs['w:type'] === 'paragraph') this.paragraph = id;
			else if (node.attrs['w:type'] === 'table') this.table = id;
		}
		this.defaults = this.read(at(root, 'w:docDefaults', 'w:rPrDefault', 'w:rPr'));
	}

	read(rPr: Xml | undefined): Props {
		const out: Props = {};
		for (const { name, attrs } of elements(rPr)) {
			const value = attrs['w:val'];
			if (TOGGLES[name]) out[TOGGLES[name]] = isOn(value) ? 'on' : '';
			else if (name === 'w:u') out.underline = value === 'none' ? '' : (value ?? 'single');
			else if (name === 'w:color') out.colour = value === 'auto' ? '' : (value ?? '').toUpperCase();
			else if (name === 'w:sz') out.size = String(Number(value) / 2);
			else if (name === 'w:szCs') out['size-complex'] = String(Number(value) / 2);
			else if (name === 'w:rFonts') {
				const font = attrs['w:ascii'] ?? attrs['w:hAnsi'] ?? this.fonts.get(attrs['w:asciiTheme'] ?? attrs['w:hAnsiTheme'] ?? '') ?? attrs['w:cs'];
				if (font) out.font = font;
				const complex = attrs['w:cs'] ?? this.fonts.get(attrs['w:cstheme'] ?? '');
				if (complex) out['font-complex'] = complex;
			} else if (name === 'w:highlight') out.highlight = value === 'none' ? '' : (value ?? '');
			else if (name === 'w:shd') out.shading = fillOf(attrs);
			else if (name === 'w:vertAlign') out.position = value === 'baseline' ? '' : (value ?? '');
		}
		return out;
	}

	private paragraphProps(pPr: Xml | undefined): Props {
		const out: Props = {};
		const align = val(pPr, 'w:jc');
		if (align) out.align = align === 'start' ? 'left' : align === 'end' ? 'right' : align;
		const set = (key: string, value: string | undefined) => {
			if (value !== undefined) out[key] = Number(value) ? String(Number(value)) : '';
		};
		const { attrs: indent = {} } = child(pPr, 'w:ind') ?? {};
		set('indent-left', indent['w:left'] ?? indent['w:start']);
		set('indent-right', indent['w:right'] ?? indent['w:end']);
		set('indent-first', indent['w:hanging'] ? `-${indent['w:hanging']}` : indent['w:firstLine']);
		const { attrs: spacing = {} } = child(pPr, 'w:spacing') ?? {};
		set('space-before', spacing['w:before']);
		set('space-after', spacing['w:after']);
		set('space-line', spacing['w:line']);
		const fill = child(pPr, 'w:shd');
		if (fill) out['shading-paragraph'] = fillOf(fill.attrs);
		return out;
	}

	style(id: string | undefined, seen: ReadonlySet<string> = new Set()): Style {
		const node = this.nodes.get(id ?? '');
		if (!node || seen.has(id!)) return PLAIN;
		const known = this.ready.get(id!);
		if (known) return known;
		const base = this.style(val(node, 'w:basedOn'), new Set([...seen, id!]));
		const name = val(node, 'w:name') ?? id!;
		const pPr = child(node, 'w:pPr');
		const outline = val(pPr, 'w:outlineLvl');
		const heading = /^heading ([1-9])$/i.exec(name)?.[1] ?? (/^title$/i.test(name) ? 1 : outline === undefined ? base.heading : Number(outline) < 9 ? Number(outline) + 1 : 0);
		const run = { ...base.run, ...this.read(child(node, 'w:rPr')) };
		const style: Style = {
			name,
			heading: Number(heading),
			role: /^(?:intense )?quote$|^block text$/i.test(name) ? 'quote' : base.role,
			run,
			para: { ...base.para, ...this.paragraphProps(pPr) },
			numId: val(at(pPr, 'w:numPr'), 'w:numId') ?? base.numId,
			level: Number(val(at(pPr, 'w:numPr'), 'w:ilvl') ?? base.level),
			code: base.code || /\b(?:code|preformatted|verbatim|plain text)\b/i.test(name),
			listed: /^toc \d$/i.test(name)
		};
		this.ready.set(id!, style);
		return style;
	}

	/**
	 * What a table's style does to the text of the whole table. Only what changes its meaning counts: the rest would
	 * make every word in a table with a new design look changed.
	 */
	tableText(id: string | undefined): Props {
		const props = { ...this.style(id).run };
		for (const [part, rPr] of partsOf(this.nodes.get(id ?? ''))) if (part === 'wholeTable') Object.assign(props, this.read(rPr));
		return Object.fromEntries(Object.entries(props).filter(([key, value]) => value && (key === 'strike' || key === 'hidden')));
	}

	/** Everything a table's style says about text, also for single parts of the table. */
	wholeTable(id: string | undefined): { name: string; props: Props } {
		const { name, run } = this.style(id);
		return { name, props: { ...run, ...Object.fromEntries(partsOf(this.nodes.get(id ?? '')).flatMap(([part, rPr]) => Object.entries(this.read(rPr)).map(([key, value]) => [`${key}-${part}`, value]))) } };
	}

	/**
	 * Direct formatting wins. Bold in both the paragraph's and the text's style cancels out, as it does in Word.
	 * `under`: what the style of the table around it adds.
	 */
	run(paragraphStyle: Style, rPr: Xml | undefined, under: Props = {}): { props: Props; code: 'style' | 'font' | undefined } {
		const own = this.style(val(rPr, 'w:rStyle'));
		const props: Props = { ...this.defaults, ...under };
		const add = (more: Props, over: Props) => {
			for (const [key, value] of Object.entries(more)) props[key] = TOGGLED.has(key) && value && over[key] ? '' : value;
		};
		add(paragraphStyle.run, under);
		add(own.run, props);
		Object.assign(props, this.read(rPr));
		return { props, code: own.code || paragraphStyle.code ? 'style' : MONO.test(props.font ?? '') ? 'font' : undefined };
	}

	/** Whether ordinary text is fixed-width, as in a typed screenplay. Then the font doesn't mean code. */
	get mono(): boolean {
		return MONO.test({ ...this.defaults, ...this.style(this.paragraph).run }.font ?? '');
	}

	paragraphLook(style: Style, pPr: Xml | undefined): Props {
		return { style: style.name, ...style.para, ...this.paragraphProps(pPr) };
	}

	/** Everything a paragraph gets from its style alone. */
	whole(style: Style): Props {
		return { ...this.defaults, ...style.run, ...style.para };
	}
}

/** The colour behind something, or nothing for none and for white. */
const fillOf = (attrs: Record<string, string>) => (/^(?:auto|ffffff)?$/i.test(attrs['w:fill'] ?? '') ? '' : attrs['w:fill']!.toUpperCase());

/** What a run looks like, without what only counts for scripts it isn't written in. */
const lookFor = (props: Props, text: string): Props => (COMPLEX.test(text) ? props : Object.fromEntries(Object.entries(props).filter(([key]) => !key.endsWith('-complex'))));

// ── Lists ──────────────────────────────────────────────────────────────────

interface Level {
	start: number;
	format: string;
	text: string;
	legal: boolean;
	/** The level, from 1, after which this one starts again. 0 for never. Usually any level above it. */
	restart?: number;
}

class Numbering {
	private readonly abstracts = new Map<string, Map<number, Level>>();
	private readonly lists = new Map<string, { abstract: string; levels: Map<number, Level>; starts: Map<number, number> }>();
	private readonly counts = new Map<string, (number | undefined)[]>();
	private readonly begun = new Set<string>();

	constructor(root: Xml | undefined, styles: Styles) {
		const levels = (node: Xml) => new Map(childrenOf(node, 'w:lvl').map((level) => [Number(level.attrs['w:ilvl']), {
			start: Number(val(level, 'w:start') ?? 1), format: val(level, 'w:numFmt') ?? 'decimal', text: val(level, 'w:lvlText') ?? '', legal: isOn(child(level, 'w:isLgl') ? (val(level, 'w:isLgl') ?? '1') : '0'),
			...(val(level, 'w:lvlRestart') === undefined ? {} : { restart: Number(val(level, 'w:lvlRestart')) })
		}]));
		const linked = new Map<string, string>();
		for (const node of childrenOf(root, 'w:abstractNum')) {
			const id = node.attrs['w:abstractNumId']!;
			this.abstracts.set(id, levels(node));
			const style = val(node, 'w:numStyleLink');
			if (style) linked.set(id, style);
		}
		for (const node of childrenOf(root, 'w:num')) {
			const overrides = childrenOf(node, 'w:lvlOverride');
			this.lists.set(node.attrs['w:numId']!, {
				abstract: val(node, 'w:abstractNumId') ?? '',
				levels: new Map(overrides.flatMap((item) => [...levels(item)])),
				starts: new Map(overrides.filter((item) => child(item, 'w:startOverride')).map((item) => [Number(item.attrs['w:ilvl']), Number(val(item, 'w:startOverride'))]))
			});
		}
		// A list style's levels are kept with the list that defines the style.
		for (const [id, style] of linked) {
			const target = this.lists.get(styles.style(style).numId ?? '')?.abstract;
			if (target && this.abstracts.get(target)?.size) this.abstracts.set(id, this.abstracts.get(target)!);
		}
	}

	/** Counts this item and returns its place, or undefined when it isn't in a list. */
	next(numId: string | undefined, depth: number): (ListPlace & { format: string }) | undefined {
		const list = this.lists.get(numId ?? '');
		if (!list || numId === '0') return undefined;
		const at = (level: number) => list.levels.get(level) ?? this.abstracts.get(list.abstract)?.get(level);
		const own = at(depth);
		if (!own) return { depth, label: '', format: 'bullet' };
		const counts = this.counts.get(list.abstract) ?? [];
		this.counts.set(list.abstract, counts);
		if (!this.begun.has(numId!)) {
			this.begun.add(numId!);
			for (const [level, start] of list.starts) counts[level] = start - 1;
		}
		const count = (counts[depth] ?? own.start - 1) + 1;
		counts[depth] = count;
		for (let level = depth + 1; level < counts.length; level++) if (depth < (at(level)?.restart ?? level)) counts[level] = undefined;
		if (own.format === 'bullet') return { depth, label: '', format: 'bullet' };
		const label = own.text.replace(/%(\d)/g, (_, digit: string) => {
			const level = Number(digit) - 1;
			const { format = 'decimal', start = 1 } = at(level) ?? {};
			return formatListNumber(counts[level] ?? start, own.legal ? 'decimal' : format);
		}).trim();
		if (!label) return undefined;
		const number = /^decimal/.test(own.format) && /^\(?%\d[.)]?$/.test(own.text.trim()) ? count : undefined;
		return { depth, label, ...(number === undefined ? {} : { number }), format: `${own.format} ${own.text}` };
	}
}

// ── Symbols ────────────────────────────────────────────────────────────────

const GREEK = 'αβχδεφγηιϕκλμνοπθρστυϖωξψζ';
const GREEK_CAPITALS = 'ΑΒΧΔΕΦΓΗΙϑΚΛΜΝΟΠΘΡΣΤΥςΩΞΨΖ';
/** Characters in a row, from a code on. Spaces stand for the ones that have no counterpart. */
const from = (start: number, characters: string) => [...characters].flatMap((c, i): [number, string][] => (c === ' ' ? [] : [[start + i, c]]));
const WINGDINGS = new Map([
	...from(0x22, '✂✁👓🕭🕮🕯☎✆✉🖃📪📫📬📭📁📂📄🗏🗐🗄⌛⌨🖰🖲💻🖴💾🖬✇✍🖎✌👌👍👎☜☞☝☟🖐☺😐☹💣☠🏳🏱✈☼💧❄🕆✞🕈✠✡☪☯ॐ☸♈♉♊♋♌♍♎♏♐♑♒♓'),
	...from(0x6c, '●❍■□ ❑❒⬧⧫◆❖⬥☒⮹⌘🏵🏶❝❞ ⓪①②③④⑤⑥⑦⑧⑨⑩⓿❶❷❸❹❺❻❼❽❾❿'),
	...from(0x9e, '·•  ○◎◉◎ ▪◻ ✦★✶✴✹✵'),
	...from(0xb5, '✪✰🕐🕑🕒🕓🕔🕕🕖🕗🕘🕙🕚🕛'),
	...from(0xd5, '⌫⌦ ➢'),
	...from(0xdf, '←→↑↓↖↗↙↘⬅➔⬆⬇⬉⬈⬋⬊⇦⇨⇧⇩⬄⇳'),
	...from(0xfb, '✗✓☒☑')
]);
/** Ticks, crosses and the boxes around them, which forms are full of. */
const WINGDINGS_2 = new Map([...from(0x4f, '✗✓☒☑☒☒'), ...from(0x97, '●'), ...from(0xa2, '■□')]);
const WEBDINGS = new Map([[0x61, '✔'], [0x63, '□'], [0x67, '■'], [0x6e, '●'], [0x72, '✖']]);
const SYMBOL = new Map([
	...from(0x22, '∀ ∃  ∋  ∗  −'), [0x40, '≅'] as const, [0x5c, '∴'] as const, [0x5e, '⊥'] as const, [0x7e, '∼'] as const,
	...from(0xa1, 'ϒ′≤⁄∞ƒ♣♦♥♠↔←↑→↓°±″≥×∝∂•÷≠≡≈…⏐⎯↵ℵℑℜ℘⊗⊕∅∩∪⊃⊇⊄⊂⊆∈∉∠∇®©™∏√⋅¬∧∨⇔⇐⇑⇒⇓◊〈®©™∑⎛⎜⎝⎡⎢⎣⎧⎨⎩⎪'),
	...from(0xf1, '〉∫⌠⎮⌡⎞⎟⎠⎤⎥⎦⎫⎬⎭')
]);

const SYMBOL_FONT = /^(?:symbol|wingdings(?: 2)?|webdings)$/i;

/** A character of a symbol font as one that any font has. Those without one are named, as an empty box would mean something. */
function symbol(font: string, code: number): string {
	const low = code >= 0xf000 && code <= 0xf0ff ? code - 0xf000 : code;
	const unknown = `[${font || 'symbol'} ${low.toString(16).toUpperCase().padStart(2, '0')}]`;
	const map = { wingdings: WINGDINGS, 'wingdings 2': WINGDINGS_2, webdings: WEBDINGS }[font.toLowerCase()];
	if (map) return map.get(low) ?? unknown;
	if (/^symbol$/i.test(font)) {
		if (low >= 0x61 && low <= 0x7a) return GREEK[low - 0x61]!;
		if (low >= 0x41 && low <= 0x5a) return GREEK_CAPITALS[low - 0x41]!;
		return SYMBOL.get(low) ?? (low < 0x80 ? String.fromCharCode(low) : unknown);
	}
	return code < 0xe000 || code > 0xf8ff ? String.fromCodePoint(code) : unknown;
}

// ── The document ───────────────────────────────────────────────────────────

export interface WordOptions {
	/** Tracked changes: take the text as it would be with all of them accepted, or rejected. */
	changes: 'accept' | 'reject';
	/** Also read fonts, colours and spacing. */
	looks?: boolean;
	/** Include text formatted as hidden. */
	hidden?: boolean;
}

export interface WordDocument {
	blocks: Block[];
	/** Footnotes and endnotes, by the id their mark has in the text, in the order they are first used. */
	notes: Map<string, Block[]>;
	headers: Block[];
	footers: Block[];
	comments: number;
	/** What each paragraph style in use looks like. Only read along with looks. */
	styles: Map<string, Look>;
	/** Tracked changes to the text, and to how it looks. */
	tracked: { text: number; format: number };
	/** Pieces of hidden text that were left out, and hidden pictures, text boxes and the like. */
	hidden: number;
	hiddenObjects: number;
}

interface Field {
	code: string;
	result: boolean;
	link?: string;
	/** What an old-style form field shows, which isn't in the text. */
	shown?: string;
	/** Its result has something in it. */
	filled?: boolean;
}

const TEXT_CHANGES = new Set(['w:ins', 'w:del', 'w:moveFrom', 'w:moveTo']);
const FORMAT_CHANGES = /^w:(?:rPr|pPr|tblPr|trPr|tcPr|sectPr|tblGrid|numbering)Change$/;

/** An address in a HYPERLINK field: HYPERLINK "https://…" \l "place". */
function fieldLink(code: string): string | undefined {
	const [, rest] = /^\s*HYPERLINK\b(.*)$/is.exec(code) ?? [];
	if (rest === undefined) return undefined;
	const anchor = /\\l\s+(?:"([^"]*)"|(\S+))/i.exec(rest);
	const address = /^\s*(?:"([^"]*)"|([^\s\\]\S*))/.exec(rest);
	const target = `${address?.[1] ?? address?.[2] ?? ''}${anchor ? `#${anchor[1] ?? anchor[2]}` : ''}`;
	return target || undefined;
}

/** No equation is this long. A field made to be slow can be. */
const LONGEST_EQUATION = 4000;

/** Words with circles around them, fractions and roots made with an EQ field, as close as plain text gets. */
function equationText(code: string): string {
	if (code.length > LONGEST_EQUATION) return code.trim();
	let text = code;
	for (let i = 0; i < 40; i++) {
		// From the inside out.
		const next = text.replace(/((?:\\[a-z]+\s*(?:-?\d+\s*)?)+)\(([^()]*)\)/i, (_, switches: string, inner: string) => {
			const parts = inner.split(/[,;]/).map((part) => part.trim());
			const kind = /\\([a-z])/i.exec(switches)![1]!.toLowerCase();
			if (kind === 'f') return `${parts[0]}/${parts[1] ?? ''}`;
			if (kind === 'r') return `√${parts.at(-1)}`;
			if (kind !== 'o') return parts.join(kind === 'l' ? ', ' : ' ');
			const content = parts.filter((part) => !/^[○◯〇□△]$/.test(part)).join('');
			const number = parts.length > 1 && /^\d{1,2}$/.test(content) ? Number(content) : 0;
			return number >= 1 && number <= 20 ? formatListNumber(number, 'decimalEnclosedCircle') : content;
		});
		if (next === text) break;
		text = next;
	}
	return text.replace(/\\[a-z]+/gi, '').trim();
}

/** What a field shows when all there is of it is its code. */
function codeText(code: string): string {
	const [, kind = '', rest = ''] = /^\s*(MACROBUTTON|GOTOBUTTON|EQ)\s+(.*)$/is.exec(code) ?? [];
	return /^eq$/i.test(kind) ? equationText(rest) : rest.replace(/^\S+\s*/, '').trim();
}

class WordReader {
	readonly notes = new Map<string, Block[]>();
	readonly styleLooks = new Map<string, Look>();
	hidden = 0;
	hiddenObjects = 0;
	/** What is being read is in something hidden, such as a text box or the note of a hidden mark. */
	private unseen = false;
	/** Where the shape around what is being read leads. */
	private around: string | undefined;
	/** What the style of the table being read does to its text. */
	private tableText: Props = {};
	private readonly styles: Styles;
	private readonly numbering: Numbering;
	private readonly noteNodes = new Map<string, { node: Xml; part: string }>();
	private readonly looks = new Map<string, Look>();
	private part = '';
	private rels: Map<string, Relation> = new Map();
	private fields: Field[] = [];
	private contents = 0;
	/** Text that only its font marks as code. */
	private readonly fixedWidth: Extract<Inline, { kind: 'text' }>[] = [];
	/** Whether the paragraph being read has text in a table of contents, and text that isn't. */
	private listed = { inside: false, outside: false };
	private places: string[] = [];
	private readonly keep: Set<string>;
	private readonly drop: Set<string>;

	constructor(
		private readonly pkg: OfficePackage,
		private readonly options: WordOptions
	) {
		const { main } = pkg;
		const related = (type: string) => pkg.related(main, type);
		const part = (type: string) => pkg.xml(related(type) ?? '');
		this.styles = new Styles(part('styles'), part('theme'));
		this.numbering = new Numbering(part('numbering'), this.styles);
		for (const [type, prefix] of [['footnotes', 'f'], ['endnotes', 'e']] as const)
			for (const node of elements(part(type))) if (!/separator|notice/i.test(node.attrs['w:type'] ?? '')) this.noteNodes.set(`${prefix}${node.attrs['w:id']}`, { node, part: related(type)! });
		const [ins, del] = [['w:ins', 'w:moveTo'], ['w:del', 'w:moveFrom']].map((names) => new Set(names)) as [Set<string>, Set<string>];
		[this.keep, this.drop] = options.changes === 'accept' ? [ins, del] : [del, ins];
	}

	/** Reads the paragraphs of one part of the file. */
	from(part: string, nodes: (Xml | string)[], unseen = false): Block[] {
		const before = { part: this.part, rels: this.rels };
		this.part = part;
		this.rels = this.pkg.rels(part);
		const blocks = this.apart(nodes, { unseen });
		({ part: this.part, rels: this.rels } = before);
		return blocks;
	}

	/** Reads paragraphs inside another one, such as a text box or a note, which have their own fields and places. */
	private apart(nodes: (Xml | string)[], { unseen = this.unseen, link }: { unseen?: boolean; link?: string } = {}): Block[] {
		const before = { fields: this.fields, places: this.places, unseen: this.unseen, around: this.around, tableText: this.tableText };
		Object.assign(this, { fields: [], places: [], unseen, around: link, tableText: {} });
		const blocks = this.blocks(nodes);
		Object.assign(this, before);
		return blocks;
	}

	/** The formatting that counts. With tracked changes rejected, that is what it was before them. */
	private settings(node: Xml, name: 'w:rPr' | 'w:pPr' | 'w:tcPr' | 'w:tblPr'): Xml | undefined {
		const now = child(node, name);
		const change = this.options.changes === 'reject' ? child(now, `${name}Change`) : undefined;
		return change ? child(change, name) : now;
	}

	private blocks(nodes: (Xml | string)[]): Block[] {
		const out: Block[] = [];
		let held: Inline[] = [];
		const visit = (list: (Xml | string)[]) => {
			for (const node of list) {
				if (!isElement(node)) continue;
				const { name } = node;
				if (name === 'w:p') {
					const { block, after, joins } = this.paragraph(node);
					block.inlines = [...held, ...block.inlines];
					// With its end removed, a paragraph runs into the one that follows.
					held = joins ? block.inlines : [];
					if (!joins) out.push(block);
					out.push(...after);
				} else if (name === 'w:tbl') {
					// It can't run into a table, so it stays a paragraph.
					if (held.length) out.push({ kind: 'paragraph', inlines: held, heading: 0, role: 'body' });
					held = [];
					out.push(this.table(node));
				} else if (name === 'w:sdt') {
					const made = /table of contents/i.test(val(at(node, 'w:sdtPr', 'w:docPartObj'), 'w:docPartGallery') ?? '');
					if (made) this.contents++;
					visit(child(node, 'w:sdtContent')?.children ?? []);
					if (made) this.contents--;
				} else if (name === 'mc:AlternateContent') visit(alternative(node));
				else if (name === 'w:bookmarkStart') this.places.push(node.attrs['w:name'] ?? '');
				else if (name === 'w:altChunk') {
					const part = this.object(node.attrs['r:id']);
					if (part) out.push({ kind: 'paragraph', inlines: [part], heading: 0, role: 'body' });
				} else if (name === 'w:customXml' || this.keep.has(name)) visit(node.children);
			}
		};
		visit(nodes);
		if (held.length) out.push({ kind: 'paragraph', inlines: held, heading: 0, role: 'body' });
		return out;
	}

	private paragraph(node: Xml): { block: Paragraph; after: Block[]; joins: boolean } {
		const pPr = this.settings(node, 'w:pPr');
		const style = this.styles.style(val(pPr, 'w:pStyle') ?? this.styles.paragraph);
		const outline = val(pPr, 'w:outlineLvl');
		const numPr = child(pPr, 'w:numPr');
		const joins = elements(at(node, 'w:pPr', 'w:rPr')).some(({ name }) => this.drop.has(name));
		const place = joins ? undefined : this.numbering.next(val(numPr, 'w:numId') ?? style.numId, Number(val(numPr, 'w:ilvl') ?? style.level));
		const after: Block[] = [];
		const inlines: Inline[] = [];
		const outer = this.listed;
		this.listed = { inside: false, outside: false };
		this.inline(node.children, inlines, after, style, this.around);
		// A list of contents that was turned into plain text still has its page numbers.
		const contents = this.contents > 0 || (this.listed.inside && !this.listed.outside) || (style.listed && /\t[^\S\t]*(?:\d+|[ivxlc]+)\s*$/i.test(plainText(inlines)));
		this.listed = outer;
		const places = this.places.splice(0);
		const list = place && { depth: place.depth, label: place.label, ...(place.number === undefined ? {} : { number: place.number }) };
		if (this.options.looks && !this.styleLooks.has(style.name)) this.styleLooks.set(style.name, this.look(this.styles.whole(style)));
		const block: Paragraph = {
			kind: 'paragraph',
			inlines,
			heading: outline === undefined ? style.heading : Number(outline) < 9 ? Number(outline) + 1 : 0,
			role: contents ? 'contents' : style.role,
			...(list ? { list } : {}),
			...(places.length ? { places } : {}),
			...(this.options.looks ? { look: this.look({ ...this.styles.paragraphLook(style, pPr), list: place ? `${place.depth} ${place.format}` : '' }) } : {})
		};
		return { block, after, joins };
	}

	private inContents = () => this.fields.some(({ code }) => /^\s*TOC\b/i.test(code));

	private look(props: Props): Look {
		const key = Object.entries(props).filter(([, value]) => value).sort().map(([name, value]) => `${name}=${value}`).join(';');
		let look = this.looks.get(key);
		if (!look) this.looks.set(key, (look = Object.freeze(Object.fromEntries(Object.entries(props).filter(([, value]) => value)))));
		return look;
	}

	private inline(nodes: (Xml | string)[], out: Inline[], after: Block[], style: Style, link?: string): void {
		for (const node of nodes) {
			if (!isElement(node)) continue;
			const { name, attrs } = node;
			if (name === 'w:r') this.run(node, out, after, style, link);
			else if (name === 'w:hyperlink') {
				const target = this.rels.get(attrs['r:id'] ?? '')?.target ?? '';
				const anchor = attrs['w:anchor'];
				this.inline(node.children, out, after, style, `${target}${anchor && !target.includes('#') ? `#${anchor}` : ''}` || link);
			} else if (this.keep.has(name) || name === 'w:smartTag' || name === 'w:customXml' || name === 'w:dir' || name === 'w:bdo') this.inline(node.children, out, after, style, link);
			else if (name === 'w:sdt') this.inline(child(node, 'w:sdtContent')?.children ?? [], out, after, style, link);
			else if (name === 'w:fldSimple') {
				const { length } = out;
				this.inline(node.children, out, after, style, fieldLink(attrs['w:instr'] ?? '') ?? link);
				const code = out.length > length ? '' : codeText(attrs['w:instr'] ?? '');
				if (code) out.push(plain(code));
			}
			else if (name === 'm:oMathPara' || name === 'm:oMath')
				for (const math of name === 'm:oMath' ? [node] : childrenOf(node, 'm:oMath')) {
					const tex = mathToTex(math, this.drop).trim();
					if (tex) out.push({ kind: 'math', tex, block: name === 'm:oMathPara' });
				}
			else if (name === 'mc:AlternateContent') this.inline(alternative(node), out, after, style, link);
			else if (name === 'w:bookmarkStart') this.places.push(attrs['w:name'] ?? '');
		}
	}

	private run(node: Xml, out: Inline[], after: Block[], style: Style, link?: string): void {
		const { props, code } = this.styles.run(style, this.settings(node, 'w:rPr'), this.tableText);
		if (this.unseen) props.hidden = 'on';
		const unseen = props.hidden === 'on';
		const hidden = unseen && !this.options.hidden;
		const marks: Marks = {};
		if (props.bold) marks.bold = true;
		if (props.italic) marks.italic = true;
		if (props.strike) marks.strike = true;
		if (props.position === 'superscript') marks.raised = true;
		if (props.position === 'subscript') marks.lowered = true;
		if (code) marks.code = true;
		let shown = false;
		const leads = () => link ?? this.fields.findLast((field) => field.result && field.link)?.link;
		const text = (value: string, plainFont = true) => {
			if (!value) return;
			shown = true;
			for (const field of this.fields) if (field.result) field.filled = true;
			if (hidden) return;
			this.listed[this.inContents() ? 'inside' : 'outside'] = true;
			if (plainFont && SYMBOL_FONT.test(props.font ?? '')) value = [...value].map((c) => (c.trim() ? symbol(props.font!, c.charCodeAt(0)) : c)).join('');
			const to = leads();
			const own: Marks = { ...marks, ...(to ? { link: to } : {}) };
			if (COMPLEX.test(value)) for (const mark of ['bold', 'italic'] as const) {
				if (props[`${mark}-complex`]) own[mark] = true;
				else delete own[mark];
			}
			// Names of places in the document change by themselves, so only addresses outside it count.
			const look = this.options.looks ? { look: this.look({ ...lookFor(props, value), ...(to && !to.startsWith('#') ? { link: to } : {}) }) } : {};
			const item: Inline & { kind: 'text' } = { kind: 'text', text: value, marks: own, ...look };
			if (code === 'font') this.fixedWidth.push(item);
			out.push(item);
		};
		const visit = (nodes: (Xml | string)[]) => {
			for (const item of nodes) {
				if (!isElement(item)) continue;
				const { name, attrs } = item;
				if (name === 'w:fldChar') {
					const kind = attrs['w:fldCharType'];
					const top = this.fields.at(-1);
					if (kind === 'begin') this.fields.push({ code: '', result: false, shown: fieldText(item) });
					else if (kind === 'separate' && top) {
						top.result = true;
						top.link = fieldLink(top.code);
					} else if (kind === 'end') {
						const field = this.fields.pop();
						if (field && this.fields.every(({ result }) => result)) text(field.shown ?? (field.filled ? '' : codeText(field.code)));
					}
					continue;
				}
				const inCode = this.fields.findLast(({ result }) => !result);
				if (inCode) {
					if (name === 'w:instrText' || name === 'w:delInstrText') inCode.code += textOf(item);
					continue;
				}
				// Word shows a line break in the file itself as a space.
				if (name === 'w:t' || (name === 'w:delText' && this.options.changes === 'reject')) text((attrs['xml:space'] === 'preserve' ? textOf(item) : textOf(item).trim()).replace(/[\r\n]+/g, ' '));
				else if (name === 'w:tab' || name === 'w:ptab') text('\t');
				else if (name === 'w:noBreakHyphen') text('-');
				else if (name === 'w:sym') text(symbol(attrs['w:font'] ?? '', parseInt(attrs['w:char'] ?? '', 16) || 0x25a1), false);
				else if (name === 'w:drawing' || name === 'w:pict' || name === 'w:object') this.drawing(item, out, after, unseen, leads());
				else if (name === 'w:footnoteReference' || name === 'w:endnoteReference') {
					if (hidden) shown = true;
					else this.note(`${name === 'w:footnoteReference' ? 'f' : 'e'}${attrs['w:id']}`, out, unseen);
				} else if (hidden) continue;
				else if (name === 'w:cr' || name === 'w:br') out.push({ kind: 'break' });
				else if (name === 'w:ruby') {
					this.inline(child(item, 'w:rubyBase')?.children ?? [], out, after, style, link);
					const reading = [...descendants(child(item, 'w:rt'), 'w:t')].map(textOf).join('');
					if (reading) text(`(${reading})`);
				} else if (name === 'mc:AlternateContent') visit(alternative(item));
			}
		};
		visit(node.children);
		if (hidden && shown) this.hidden++;
	}

	/** The notes the document refers to. */
	get usedNotes(): Xml[] {
		return [...this.notes.keys()].flatMap((id) => this.noteNodes.get(id)?.node ?? []);
	}

	private note(id: string, out: Inline[], unseen: boolean) {
		const found = this.noteNodes.get(id);
		if (!found) return;
		out.push({ kind: 'note', id, ...this.thing(unseen) });
		if (this.notes.has(id)) return;
		this.notes.set(id, []);
		this.notes.set(id, this.from(found.part, found.node.children, unseen));
	}

	/** Whether something that isn't text is hidden, and where it leads. */
	private thing(unseen: boolean, link?: string): { look?: Look } {
		if (!this.options.looks) return {};
		const look = this.look({ hidden: unseen ? 'on' : '', link: link && !link.startsWith('#') ? link : '' });
		return Object.keys(look).length ? { look } : {};
	}

	/** A file or a part in another format, by its relationship. */
	private object(id: string | undefined): Inline | undefined {
		const relation = this.rels.get(id ?? '');
		return relation && { kind: 'object', ...(relation.external ? { url: relation.target } : { path: relation.target }) };
	}

	private drawing(node: Xml, out: Inline[], after: Block[], unseen: boolean, link?: string) {
		const [about] = [...descendants(node, 'wp:docPr')];
		// Hidden in the list of a page's pictures and shapes. Older ones say so in their style.
		const away = unseen || isOn(about?.attrs.hidden ?? '0') || elements(node).some(({ attrs }) => /visibility:\s*hidden/i.test(attrs.style ?? ''));
		if (away && !this.options.hidden) {
			this.hiddenObjects++;
			return;
		}
		const [click] = [...descendants(node, 'a:hlinkClick', 'w:txbxContent')];
		const to = this.rels.get(click?.attrs['r:id'] ?? '')?.target ?? elements(node).find(({ attrs }) => attrs.href)?.attrs.href ?? link;
		const own = this.thing(away, to);
		for (const field of this.fields) if (field.result) field.filled = true;
		const alt = pictureName(about);
		const inlines: Inline[] = drawingPictures(node, this.pkg, this.part, alt);
		for (const old of descendants(node, 'v:imagedata', 'w:txbxContent')) {
			const relation = this.rels.get(old.attrs['r:id'] ?? '');
			if (relation) inlines.push({ kind: 'picture', ...(relation.external ? { url: relation.target } : { path: relation.target }), alt: alt || pictureName({ ...old, attrs: { title: old.attrs['o:title'] ?? '' } }) });
		}
		for (const embedded of descendants(node, 'o:OLEObject', 'w:txbxContent')) {
			const file = this.object(embedded.attrs['r:id']);
			if (file) inlines.push(file);
		}
		out.push(...inlines.map((item) => ({ ...item, ...own })));
		const apart: Block[] = [];
		// Watermarks, and decorated words from older versions.
		for (const { attrs } of descendants(node, 'v:textpath', 'w:txbxContent')) if (attrs.string?.trim()) apart.push(paragraph([plain(attrs.string)]));
		apart.push(...drawingBlocks(node, this.pkg, this.part));
		if (own.look) for (const { inlines: made } of paragraphsIn(apart)) for (const [i, item] of made.entries()) if (item.kind === 'text') made[i] = { ...item, ...own };
		after.push(...apart);
		for (const shape of elements(node)) if (shape.attrs['o:hr'] === 't') after.push({ kind: 'rule' });
		for (const box of descendants(node, 'w:txbxContent', 'w:txbxContent')) after.push(...this.apart(box.children, { unseen: away, ...(this.options.looks ? { link: to } : {}) }));
	}

	private table(node: Xml): Block {
		const rows: Cell[][] = [];
		const outer = this.tableText;
		const style = val(this.settings(node, 'w:tblPr'), 'w:tblStyle') ?? this.styles.table;
		this.tableText = this.styles.tableText(style);
		if (this.options.looks && style) {
			const { name, props } = this.styles.wholeTable(style);
			if (!this.styleLooks.has(name)) this.styleLooks.set(name, this.look(props));
		}
		const visit = (list: (Xml | string)[]) => {
			for (const row of list) {
				if (!isElement(row)) continue;
				if (row.name === 'w:sdt') visit(child(row, 'w:sdtContent')?.children ?? []);
				else if (row.name === 'w:customXml' || this.keep.has(row.name)) visit(row.children);
				if (row.name !== 'w:tr' || elements(child(row, 'w:trPr')).some(({ name }) => this.drop.has(name))) continue;
				const cells: Cell[] = [];
				const skip = (name: string) => {
					for (let i = spanOf(val(child(row, 'w:trPr'), name)); i > 0; i--) cells.push({ blocks: [], covered: true });
				};
				skip('w:gridBefore');
				const visitCells = (items: (Xml | string)[]) => {
					for (const cell of items) {
						if (!isElement(cell)) continue;
						if (cell.name === 'w:sdt') visitCells(child(cell, 'w:sdtContent')?.children ?? []);
						if (cell.name !== 'w:tc') continue;
						if (child(child(cell, 'w:tcPr'), this.options.changes === 'accept' ? 'w:cellDel' : 'w:cellIns')) continue;
						const tcPr = this.settings(cell, 'w:tcPr');
						const merge = child(tcPr, 'w:vMerge');
						const covered = !!merge && val(merge) !== 'restart';
						const blocks = this.blocks(cell.children);
						const fill = this.options.looks ? fillOf(child(tcPr, 'w:shd')?.attrs ?? {}) : '';
						cells.push(covered ? { blocks: [], covered } : { blocks, ...(fill ? { look: this.look({ 'shading-cell': fill }) } : {}) });
						for (let i = spanOf(val(tcPr, 'w:gridSpan')); i > 1; i--) cells.push({ blocks: [], covered: true });
					}
				};
				visitCells(row.children);
				skip('w:gridAfter');
				if (cells.length) rows.push(cells);
			}
		};
		visit(node.children);
		this.tableText = outer;
		return { kind: 'table', rows };
	}

	/** A fixed-width font only means code where most of the text has another one. */
	settleCode(blocks: Block[]) {
		let all = 0;
		const visit = (list: Block[], see: (block: Paragraph) => void) => {
			for (const block of list) {
				if (block.kind === 'table') for (const row of block.rows) for (const cell of row) visit(cell.blocks, see);
				else if (block.kind === 'paragraph') see(block);
			}
		};
		visit(blocks, ({ inlines }) => {
			for (const item of inlines) if (item.kind === 'text') all += item.text.length;
		});
		if (this.styles.mono || this.fixedWidth.reduce((sum, { text }) => sum + text.length, 0) > all * 0.5) for (const { marks } of this.fixedWidth) delete marks.code;
		visit(blocks, (block) => {
			if (block.role !== 'body' || block.heading || block.list) return;
			const words = block.inlines.filter((item) => item.kind !== 'break' && !(item.kind === 'text' && !item.text.trim()));
			if (words.length && words.every((item) => item.kind === 'text' && item.marks.code)) block.role = 'code';
		});
	}
}

/** Word's tables have up to 63 columns. A damaged file can claim billions. */
const spanOf = (value: string | undefined) => Math.min(63, Math.max(0, Math.floor(Number(value ?? 0)) || 0));

/** The tick or the chosen answer of an old-style form field, neither of which is in the text. */
function fieldText(node: Xml): string | undefined {
	const box = at(node, 'w:ffData', 'w:checkBox');
	if (box) {
		const state = child(box, 'w:checked') ?? child(box, 'w:default');
		return state && isOn(val(state)) ? '☒' : '☐';
	}
	const list = at(node, 'w:ffData', 'w:ddList');
	return list && val(childrenOf(list, 'w:listEntry')[Number(val(list, 'w:result') ?? val(list, 'w:default') ?? 0)]);
}

export function readWord(pkg: OfficePackage, options: WordOptions): WordDocument {
	const root = pkg.xml(pkg.main);
	const body = child(root, 'w:body');
	if (root?.name !== 'w:document' || !body) throw new ToolError('This isn’t a Word document.', 'Choose a DOCX file.');
	const reader = new WordReader(pkg, options);
	const blocks = reader.from(pkg.main, body.children);
	const rels = pkg.rels(pkg.main);
	const read: (Xml | undefined)[] = [body];
	const around = (name: string) => {
		const parts = new Set([...descendants(body, name)].map((node) => rels.get(node.attrs['r:id'] ?? '')?.target).filter((path) => path !== undefined));
		return [...parts].flatMap((path) => {
			read.push(pkg.xml(path));
			return reader.from(path, pkg.xml(path)?.children ?? []);
		});
	};
	const headers = around('w:headerReference');
	const footers = around('w:footerReference');
	reader.settleCode(blocks);
	const tracked = { text: 0, format: 0 };
	const count = (node: Xml | undefined) => {
		for (const item of node?.name === 'mc:AlternateContent' ? alternative(node).filter(isElement) : elements(node)) {
			if (TEXT_CHANGES.has(item.name)) tracked.text++;
			else if (FORMAT_CHANGES.test(item.name)) tracked.format++;
			count(item);
		}
	};
	for (const node of [...read, ...reader.usedNotes]) count(node);
	return { blocks, notes: reader.notes, headers, footers, styles: reader.styleLooks, comments: childrenOf(pkg.xml(pkg.related(pkg.main, 'comments') ?? ''), 'w:comment').length, tracked, hidden: reader.hidden, hiddenObjects: reader.hiddenObjects };
}
