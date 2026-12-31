/** Turns Word, PowerPoint and Excel files into GitHub-flavoured Markdown, without an Office engine. */
import { phrase, ToolError, uiLabel, type UiMessage } from '@tiffin/core';
import { drawingBlocks, drawingPictures, paragraph, pictureName, plain, plainText, type Block, type Inline, type Marks, type TableBlock } from './office-blocks';
import { at, child, childrenOf, descendants, elements, OfficePackage, type Xml } from './ooxml';
import { isHidden, readSlides, shapeText } from './slides-read';
import { readWord } from './word-read';

// ── Text ───────────────────────────────────────────────────────────────────

/**
 * What Markdown makes of the document's own [ ] < & and ! depends on what follows them, which can have other formatting.
 * They are written as characters no text has, and decided on once the whole line is there.
 */
const HELD: Record<string, string> = { '[': '\uFDD0', ']': '\uFDD1', '<': '\uFDD2', '&': '\uFDD3', '!': '\uFDD4' };
const NOT_TEXT = /[^\P{Cc}\t\r\n]|[\uFDD0-\uFDD4]/gu;
const WORD = /[\p{L}\p{N}]/u;
/** Readers disagree about signs such as emoji. These may count as punctuation, and those below always do. */
const PUNCTUATION = /[\p{P}\p{S}\uFDD0-\uFDD4]/u;
const EDGE = /[\s\p{P}$+<=>^`|~\uFDD0-\uFDD4]/u;
const first = (text: string) => text.match(/^./su)?.[0] ?? '';
const last = (text: string) => text.slice(-2).match(/.$/su)?.[0] ?? '';
/** The spaces before a text, the text, and the spaces after it. */
function unspaced(text: string): [lead: string, core: string, tail: string] {
	const core = text.trim();
	const from = text.length - text.trimStart().length;
	return core ? [text.slice(0, from), core, text.slice(from + core.length)] : [text, '', ''];
}

/** Addresses typed as plain text, which most readers turn into links by themselves. */
const TYPED = /(?:https?:\/\/[\p{L}\p{N}[]|www\.[\p{L}\p{N}-]+\.[\p{L}\p{N}])[^\s<>"“”|]*/giu;

/** Without the punctuation that follows it, and a closing bracket that was opened before it. */
function trimAddress(url: string): string {
	let open = url.split('(').length - url.split(')').length;
	for (let end = url.length; ; end--) {
		while (end && /[?!.,:;*_~'"’»]/.test(url[end - 1]!)) end--;
		if (url[end - 1] !== ')' || open >= 0) return url.slice(0, end);
		open++;
	}
}

interface Escaping {
	dollars?: boolean;
	tildes?: boolean;
	/** The text of a link can't hold another one. */
	linked?: boolean;
}

/** Escapes what Markdown would read as formatting, and leaves everything else readable. */
function escapeText(text: string, how: Escaping = {}): string {
	if (how.linked) return escapePlain(text, how);
	let out = '';
	let last = 0;
	for (const { 0: found, index } of text.matchAll(TYPED)) {
		const url = trimAddress(found);
		// Escapes would become part of the address.
		const own = /^www\./i.test(url) ? (/[*_`[\]\\]/.test(url) ? `[${inside(escapePlain(url, how))}](${address(`https://${url}`)})` : url) : `<${url.replace(/&(?=#\d+;|#x[\da-f]+;|\w+;)/gi, '&amp;')}>`;
		out += escapePlain(text.slice(last, index), how) + own;
		last = index + url.length;
	}
	return out + escapePlain(text.slice(last), how);
}

function escapePlain(text: string, { dollars = false, tildes = false }: Escaping): string {
	const around = (all: string, at: number, length: number) => [all[at - 1] ?? '', all[at + length] ?? ''] as const;
	const loose = (before: string, after: string) => /^\s$/.test(before) && /^\s$/.test(after);
	let out = text
		.replace(/\\(?=[!-/:-@[-`{-~]|$)/g, '\\\\')
		.replace(/`/g, '\\`')
		.replace(/\*+/g, (run, at: number, all: string) => (loose(...around(all, at, run.length)) ? run : run.replace(/\*/g, '\\*')))
		.replace(/_+/g, (run, at: number, all: string) => {
			const [before, after] = around(all, at, run.length);
			return loose(before, after) || (WORD.test(before) && WORD.test(after)) ? run : run.replace(/_/g, '\\_');
		})
		.replace(/[[\]<&!]/g, (c) => HELD[c]!);
	if (tildes) out = out.replace(/~/g, '\\~');
	return dollars ? out.replace(/\$/g, '\\$') : out;
}

/** Decides about the characters above: [text](address), [text][name], [name]: address, [^note], <tag>, &name; and ![picture]. */
function settle(line: string): string {
	const linked = /\uFDD1[([:\uFDD0]|\uFDD0\^/.test(line);
	return line
		.replace(/\uFDD4(?=\[)/g, '\\!')
		.replace(/\uFDD4/g, '!')
		.replace(/\uFDD0/g, linked ? '\\[' : '[')
		.replace(/\uFDD1/g, linked ? '\\]' : ']')
		.replace(/\uFDD2(?=[a-z/!?])/gi, '\\<')
		.replace(/\uFDD2/g, '<')
		.replace(/\uFDD3(?=#\d+;|#x[\da-f]+;|\w+;)/gi, '\\&')
		.replace(/\uFDD3/g, '&');
}
/** Within a link or a description, brackets always count. */
const inside = (text: string) => text.replace(/\uFDD0/g, '\\[').replace(/\uFDD1/g, '\\]');

/** A line can't start with something that begins a heading, list, quote or rule, or look like the line under a table's headings. */
function escapeLine(line: string): string {
	if (/^(?:(?=[|:\s]*-)[-|:\s]+|\*(?:\s.*)?|(?:\*\s*){3,}|(?:_\s*){3,})$/s.test(line)) return `\\${line}`;
	return line.replace(/^(\s*)(?:([#>+-]|=+(?=\s*$))|(\d{1,9})([.)])(?=\s|$))/, (all, space: string, mark?: string, digits?: string, dot?: string) => {
		if (digits) return `${space}${digits}\\${dot}`;
		const rest = line.slice(all.length);
		const matters = mark === '>' || (mark === '#' ? /^#{0,5}(?:\s|$)/.test(rest) : /^\s|^$/.test(rest) || /^[-\s]*$/.test(rest));
		return matters ? `${space}\\${mark}` : all;
	});
}

function codeSpan(text: string): string {
	const longest = Math.max(0, ...[...text.matchAll(/`+/g)].map(([run]) => run.length));
	const fence = '`'.repeat(longest + 1);
	const pad = /^`|`$/.test(text) || (/^ .* $/.test(text) && text.trim()) ? ' ' : '';
	return `${fence}${pad}${text}${pad}${fence}`;
}

const SCHEMES = new Set(['http', 'https', 'mailto', 'tel', 'sms', 'ftp']);

/** A link as Markdown writes it. Links that would run something, or that only work on the author's computer, are left out. */
function address(link: string): string | undefined {
	const url = link.replace(NOT_TEXT, '').trim();
	const scheme = /^([^/?#\\]*?):/.exec(url)?.[1];
	if (!url || /^[\\/]{2}/.test(url) || (scheme !== undefined && !SCHEMES.has(scheme.toLowerCase()))) return undefined;
	return (scheme === undefined ? url.replace(/\\/g, '/') : url)
		.replace(/[\s<>"`\\]/g, (c) => encodeURIComponent(c))
		.replace(/\(/g, '%28')
		.replace(/\)/g, '%29')
		.replace(/&(?=#\d+;|#x[\da-f]+;|\w+;)/gi, '&amp;');
}

const TAGS = { bold: ['**', 'strong'], italic: ['*', 'em'], strike: ['~~', 'del'] } as const;
type Spans = 'link' | keyof typeof TAGS;

interface Piece {
	marks: Marks;
	/** Finished Markdown, or text that still has to be escaped. */
	raw?: string;
	text: string;
}

export interface MarkdownOptions {
	/** Where pictures will be, relative to the Markdown file. Without it they are left out. */
	folder?: string;
	notes?: ReadonlyMap<string, Block[]>;
	has?: (path: string) => boolean;
}

export class MarkdownWriter {
	/** The pictures used so far: where each is in the file, and its name in the folder. */
	readonly pictures = new Map<string, string>();
	/** Files inside the file, which Markdown has no place for. */
	objects = 0;
	private readonly names = new Set<string>();
	private readonly noteOrder: string[] = [];
	private readonly targets = new Map<string, string>();
	/** The document has equations, so its dollar signs could be taken for one. */
	private dollars = false;
	/** The paragraph has more than one ~, which could strike out what is between them, or one beside other marks. */
	private tildes = false;

	constructor(private readonly options: MarkdownOptions = {}) {}

	document(blocks: readonly Block[]): string {
		this.survey(blocks);
		const parts = [this.blocks(blocks)];
		// Notes can hold notes, so the list can grow while it is written.
		for (let i = 0; i < this.noteOrder.length; i++) {
			const text = this.blocks(this.options.notes?.get(this.noteOrder[i]!) ?? []);
			parts.push(`[^${i + 1}]: ${text.replace(/\n(?!\n)/g, '\n    ').trim() || '-'}`);
		}
		return `${parts.filter(Boolean).join('\n\n').split('\n').map(settle).join('\n')}\n`;
	}

	/** Links within the document can only lead to headings, whose addresses GitHub makes from their text. */
	private survey(blocks: readonly Block[]) {
		const used = new Map<string, number>();
		const hasMath = (list: readonly Block[]): boolean => list.some((block) => (block.kind === 'table' ? block.rows.some((row) => row.some((cell) => hasMath(cell.blocks))) : block.kind === 'paragraph' && block.inlines.some(({ kind }) => kind === 'math')));
		this.dollars = [blocks, ...(this.options.notes?.values() ?? [])].some(hasMath);
		for (const block of blocks) {
			if (block.kind !== 'paragraph' || !block.heading) continue;
			const slug = `${block.list?.label ? `${block.list.label} ` : ''}${plainText(block.inlines)}`.trim().toLowerCase().replace(/[^\p{L}\p{M}\p{N}\p{Pc}\s-]/gu, '').replace(/\s/g, '-');
			const seen = used.get(slug) ?? 0;
			used.set(slug, seen + 1);
			for (const place of block.places ?? []) this.targets.set(place, seen ? `${slug}-${seen}` : slug);
		}
	}

	private picture(item: Extract<Inline, { kind: 'picture' }>): string {
		if (this.options.folder === undefined) return '';
		const alt = inside(this.escape(item.alt.replace(/\s+/g, ' '), true));
		if (item.url) {
			const url = address(item.url);
			return url && /^https?:/i.test(url) ? `![${alt}](${url})` : '';
		}
		const { path } = item;
		if (!path || this.options.has?.(path) === false) return '';
		let name = this.pictures.get(path);
		if (!name) {
			const base = path.slice(path.lastIndexOf('/') + 1).replace(/[^\w.-]+/g, '-');
			name = base;
			for (let i = 2; this.names.has(name.toLowerCase()); i++) name = base.replace(/(\.\w+)?$/, `-${i}$1`);
			this.names.add(name.toLowerCase());
			this.pictures.set(path, name);
		}
		return `![${alt}](${this.options.folder}/${name})`;
	}

	private escape(text: string, linked = false): string {
		return escapeText(text.replace(NOT_TEXT, ''), { dollars: this.dollars, tildes: this.tildes, linked });
	}

	/** One line for each line of the paragraph. */
	private inline(items: readonly Inline[], heading = false): string[] {
		this.tildes = items.reduce((sum, item) => sum + (item.kind === 'text' ? item.text.split('~').length - 1 + Number(!!(item.marks.bold || item.marks.italic || item.marks.strike)) : 0), 0) > 1;
		const lines: Piece[][] = [[]];
		for (const item of items) {
			const line = lines.at(-1)!;
			if (item.kind === 'break') {
				if (heading) line.push({ marks: {}, text: ' ' });
				else lines.push([]);
			} else if (item.kind === 'text') {
				const { link: to, ...rest } = item.marks;
				const anchor = to?.startsWith('#') ? this.targets.get(to.slice(1)) : undefined;
				const link = to?.startsWith('#') ? anchor && `#${anchor}` : to && address(to);
				line.push({ marks: { ...rest, ...(heading ? { bold: undefined } : {}), ...(link ? { link } : {}) }, text: item.text.replace(item.marks.code ? /[\r\n\u2028\u2029]+/g : /[ \t\r\n\f\v\u2028\u2029]+/g, ' ') });
			} else if (item.kind === 'note') {
				if (!this.options.notes?.has(item.id)) continue;
				if (!this.noteOrder.includes(item.id)) this.noteOrder.push(item.id);
				line.push({ marks: {}, text: '', raw: `[^${this.noteOrder.indexOf(item.id) + 1}]` });
			} else if (item.kind === 'math') {
				if (item.tex) line.push({ marks: {}, text: '', raw: `$${item.tex}$` });
			} else if (item.kind === 'object') this.objects++;
			else {
				const raw = this.picture(item);
				if (raw) line.push({ marks: {}, text: '', raw });
			}
		}
		return lines.map((pieces) => this.spans(tidy(pieces), '', '', ['link']).trim());
	}

	/** `before` and `after` are the characters on both sides, which decide whether a mark counts as one. */
	private spans(pieces: Piece[], before: string, after: string, kinds: readonly Spans[]): string {
		if (!kinds.length) return pieces.map((piece) => this.leaf(piece)).join('');
		const out: string[] = [];
		/** The last characters so far. Looking them up in the text would take longer the longer it gets. */
		let end = '';
		const write = (text: string) => {
			if (text) out.push(text);
			end = `${text.length > 1 ? '' : end}${text}`.slice(-2);
		};
		// Several marks inside another one can end it where they shouldn't.
		const crowded = kinds.length < 3 && pieces.filter((piece, i) => kinds.some((kind) => piece.marks[kind] && piece.marks[kind] !== pieces[i - 1]?.marks[kind])).length > 1;
		for (let i = 0; i < pieces.length; ) {
			// The mark that goes on for longest is outside the others: ***a** b*, not ***a*** *b*.
			let kind = kinds[0]!;
			let stop = i;
			for (const other of kinds) {
				const value = pieces[i]!.marks[other];
				if (!value) continue;
				let to = i + 1;
				while (to < pieces.length && pieces[to]!.marks[other] === value) to++;
				if (to > stop) [kind, stop] = [other, to];
			}
			const value = stop > i ? pieces[i]!.marks[kind] : undefined;
			if (!value) {
				const isPlain = (piece: Piece) => !kinds.some((other) => piece.marks[other]);
				stop = i + 1;
				while (stop < pieces.length && isPlain(pieces[stop]!)) stop++;
			}
			const group = pieces.slice(i, stop);
			const previous = last(end) || before;
			const next = stop < pieces.length ? first(pieces[stop]!.raw ?? pieces[stop]!.text) : after;
			// Links are the outermost, as they can't be in two parts.
			const rest = kinds[0] === 'link' ? (Object.keys(TAGS) as Spans[]) : kinds.filter((other) => other !== kind);
			const all = this.spans(group, value ? '' : previous, value ? '' : next, value || kinds[0] === 'link' ? rest : []);
			const touches = stop < pieces.length && !/\s/.test(next) && kinds.some((other) => other !== 'link' && pieces[stop]!.marks[other]);
			i = stop;
			if (!value || !all.trim()) {
				write(all);
				continue;
			}
			const [lead, inner, tail] = unspaced(all);
			write(lead);
			if (kind === 'link') {
				const text = group.map((piece) => piece.text).join('');
				write(text === value && /^https?:/.test(text) ? `<${text}>` : `[${inside(inner)}](${value})`);
			} else {
				const [mark, tag] = TAGS[kind];
				// Next to punctuation on one side and a letter on the other, these marks would be read as text.
				const opens = lead || !PUNCTUATION.test(first(inner)) || !previous || EDGE.test(previous);
				const closes = tail || !PUNCTUATION.test(last(inner)) || !next || EDGE.test(next);
				// Right beside other marks, nobody could tell where one ends and the other begins.
				const apart = !crowded && (lead || !/[*~]/.test(end.slice(-1))) && (tail || !touches);
				write(opens && closes && apart ? `${mark}${inner}${mark}` : `<${tag}>${inner}</${tag}>`);
			}
			write(tail);
		}
		return out.join('');
	}

	private leaf({ text, raw, marks }: Piece): string {
		if (raw !== undefined) return raw;
		const inner = marks.code && text.trim() ? codeSpan(text.replace(NOT_TEXT, '')) : this.escape(text, !!marks.link);
		return !text.trim() ? inner : marks.raised ? `<sup>${inner}</sup>` : marks.lowered ? `<sub>${inner}</sub>` : inner;
	}

	private blocks(list: readonly Block[]): string {
		const out: string[] = [];
		/** The lists the last item was in, each with how far its text is indented and the number it reached. */
		let nest: { depth: number; text: number; number?: number }[] = [];
		let open: 'list' | 'quote' | 'code' | '' = '';
		const add = (text: string, kind: typeof open = '') => {
			if (!text) return;
			if (kind !== 'list') nest = [];
			const joined = kind && kind === open;
			if (out.length) out.push(joined && kind === 'list' ? '\n' : joined && kind === 'quote' ? '\n>\n' : '\n\n');
			out.push(text);
			open = kind;
		};
		for (let i = 0; i < list.length; i++) {
			const block = list[i]!;
			// At the very top, three dashes would begin a block of settings.
			if (block.kind === 'rule') add(out.length ? '---' : '***');
			else if (block.kind === 'table') add(this.table(block));
			else if (block.role === 'contents') continue;
			else if (block.heading) {
				const [text = ''] = this.inline(block.inlines, true);
				const label = block.list?.label ? `${this.escape(block.list.label)} ` : '';
				if (text) add(`${'#'.repeat(Math.min(6, block.heading))} ${label}${text.replace(/(^|\s)(#+)$/, '$1\\$2')}`);
			} else if (block.role === 'code') {
				const lines: string[] = [];
				for (let next = list[i]; next?.kind === 'paragraph' && next.role === 'code'; next = list[++i]) lines.push(plainText(next.inlines));
				i--;
				const body = lines.join('\n').replace(/\r\n?|[\u2028\u2029]/g, '\n').replace(/[^\P{Cc}\n\t]|[\uFDD0-\uFDD4]/gu, '').replace(/^\n+/, '').trimEnd();
				if (!body) continue;
				const fence = '`'.repeat([...body.matchAll(/`{3,}/g)].reduce((most, [run]) => Math.max(most, run.length + 1), 3));
				add(`${fence}\n${body}\n${fence}`);
			} else {
				const lines = this.inline(block.inlines);
				while (lines.length && !lines.at(-1)) lines.pop();
				while (lines.length && !lines[0]) lines.shift();
				if (!lines.length) continue;
				if (block.list) {
					const { depth, label, number } = block.list;
					/** What this item is written right below. A deeper one too, when the list began on that level. */
					let above: (typeof nest)[number] | undefined;
					while (nest.length && nest.at(-1)!.depth >= depth) above = nest.pop();
					const indent = nest.at(-1)?.text ?? 0;
					const counted = number !== undefined && number >= 0 && number < 1e9;
					const marker = counted ? `${number}. ` : '- ';
					// Markdown numbers a list from its first item, so a list that starts again has to be kept apart.
					const again = above && open === 'list' && counted && (above.number === undefined || number !== above.number + 1);
					const text = `${!counted && label ? `${this.escape(label)} ` : ''}${lines.map((line, at) => (at || counted || !label ? escapeLine(line) : line)).join(`\\\n${' '.repeat(indent + marker.length)}`)}`;
					if (again) {
						out.push(`\n\n${' '.repeat(indent)}<!-- -->\n`);
						open = 'list';
						// Right under the text of another item, only a list that starts at 1 is one.
					} else if (!above && nest.length && counted && number !== 1) out.push('\n');
					nest.push({ depth, text: indent + marker.length, ...(counted ? { number } : {}) });
					const kept = nest;
					add(`${' '.repeat(indent)}${marker}${text}`, 'list');
					nest = kept;
				} else if (block.inlines.every((item) => item.kind === 'math' && item.block)) add(`$$\n${plainText(block.inlines)}\n$$`);
				else if (block.role === 'quote') add(lines.map((line) => `> ${escapeLine(line)}`).join('\\\n'), 'quote');
				else add(lines.map(escapeLine).join('\\\n'));
			}
		}
		return out.join('');
	}

	/** Several paragraphs in one line. */
	private cell(blocks: readonly Block[], heading = false): string {
		return blocks
			.flatMap((block) => {
				if (block.kind === 'rule') return [];
				if (block.kind === 'table') return block.rows.map((row) => row.map((cell) => this.cell(cell.blocks)).filter(Boolean).join(' · '));
				const bold = heading && block.inlines.every((item) => item.kind !== 'text' || item.marks.bold || !item.text.trim());
				const inlines = bold ? block.inlines.map((item) => (item.kind === 'text' ? { ...item, marks: { ...item.marks, bold: undefined } } : item)) : block.inlines;
				const text = this.inline(inlines).filter(Boolean).join('<br>');
				return text && block.list ? `${this.escape(block.list.label || '•')} ${text}` : text;
			})
			.filter(Boolean)
			.join('<br>');
	}

	private table({ rows }: TableBlock): string {
		const filled = rows.filter((row) => row.some(({ blocks }) => blocks.length));
		// Tables are also used for boxes and side-by-side layouts. Those read better as ordinary text.
		if (filled.length === 1 && (filled[0]!.filter(({ covered }) => !covered).length === 1 || filled[0]!.some(({ blocks }) => blocks.length > 2))) return this.blocks(filled[0]!.flatMap(({ blocks }) => blocks));
		const width = rows.reduce((most, row) => Math.max(most, row.length), 0);
		if (!filled.length || !width) return '';
		const line = (cells: string[]) => `| ${Array.from({ length: width }, (_, i) => (cells[i] ?? '').replace(/\|/g, '\\|')).join(' | ')} |`;
		// The first row is shown as headings, which are bold already.
		const [head, ...body] = rows.map((row, i) => line(row.map((cell) => this.cell(cell.blocks, !i))));
		return [head, `|${' --- |'.repeat(width)}`, ...body].join('\n');
	}
}

/** Moves spaces out of formatted text, where Markdown doesn't allow them, and joins what looks the same. */
function tidy(pieces: Piece[]): Piece[] {
	const split = pieces.flatMap((piece): Piece[] => {
		if (piece.raw !== undefined) return [piece];
		return unspaced(piece.text).filter(Boolean).map((text) => ({ marks: piece.marks, text }));
	});
	/** The marks of the next piece that isn't only space, for each place. */
	const following: Marks[] = [];
	for (let i = split.length - 1, marks: Marks = {}; i >= 0; i--) {
		following[i] = marks;
		if (split[i]!.raw !== undefined || split[i]!.text.trim()) ({ marks } = split[i]!);
	}
	const out: Piece[] = [];
	for (const [i, piece] of split.entries()) {
		let { marks } = piece;
		if (piece.raw === undefined && !piece.text.trim()) {
			// A space belongs to whatever the words on both sides share.
			const [before, after] = [out.at(-1)?.marks ?? {}, following[i]!];
			marks = Object.fromEntries(Object.entries(before).filter(([key, value]) => value && after[key as keyof Marks] === value));
			delete marks.code;
			delete marks.raised;
			delete marks.lowered;
		}
		const top = out.at(-1);
		if (top && top.raw === undefined && piece.raw === undefined && sameMarks(top.marks, marks)) top.text += piece.text;
		else out.push({ ...piece, marks });
	}
	return out;
}

const KEYS = ['bold', 'italic', 'strike', 'code', 'raised', 'lowered', 'link'] as const;
const sameMarks = (a: Marks, b: Marks) => KEYS.every((key) => (a[key] || undefined) === (b[key] || undefined));

// ── Whole files ────────────────────────────────────────────────────────────

export interface OfficeMarkdown {
	markdown: string;
	/** Named as in the Markdown, inside the pictures' folder. */
	pictures: { name: string; data: Uint8Array }[];
	/** What was left out or decided. */
	notes: UiMessage[];
}

export interface OfficeMarkdownOptions {
	pictures: boolean;
	/** Speaker notes. */
	notes: boolean;
	/** Hidden slides, sheets, rows, columns and text. */
	hidden: boolean;
}

const CELL_LIMIT = 1_000_000;

export async function officeToMarkdown(bytes: Uint8Array, name: string, options: OfficeMarkdownOptions): Promise<OfficeMarkdown> {
	const pkg = OfficePackage.open(bytes, name);
	const folder = options.pictures ? 'images' : undefined;
	const has = (path: string) => pkg.has(path);
	const notes: UiMessage[] = [];
	const root = pkg.main ? pkg.xml(pkg.main)?.name : undefined;
	let writer: MarkdownWriter;
	let markdown: string;
	if (root === 'w:document') {
		const word = readWord(pkg, { changes: 'accept', hidden: options.hidden });
		writer = new MarkdownWriter({ folder, has, notes: word.notes });
		markdown = writer.document(word.blocks);
		if (word.tracked.text) notes.push(uiLabel('Tracked changes are included as if they were accepted.'));
		if (word.comments) notes.push(phrase('{count} comment(s) were left out.', { count: word.comments }));
		if (word.hidden) notes.push(phrase('{count} piece(s) of hidden text were left out.', { count: word.hidden }));
		if (word.hiddenObjects) notes.push(phrase('{count} hidden object(s) were left out.', { count: word.hiddenObjects }));
	} else if (root === 'p:presentation') {
		const slides = readSlides(pkg, { hidden: options.hidden });
		const shown = slides.filter((slide) => options.hidden || !slide.hidden);
		writer = new MarkdownWriter({ folder, has });
		const blocks = shown.flatMap((slide, i): Block[] => [
			paragraph([plain(slide.title || `Slide ${slide.number}`)], { heading: i === 0 && slide.cover ? 1 : 2 }),
			...slide.blocks,
			...(options.notes && slide.notes.length ? [paragraph([plain('Notes:', { bold: true })], { role: 'quote' }), ...slide.notes.map((note): Block => (note.kind === 'paragraph' ? { ...note, list: undefined, role: 'quote', inlines: note.list ? [plain(`${note.list.label || '•'} `), ...note.inlines] : note.inlines } : note))] : [])
		]);
		markdown = writer.document(blocks);
		if (shown.length < slides.length) notes.push(phrase('{count} hidden slide(s) were left out.', { count: slides.length - shown.length }));
		const left = shown.reduce((sum, slide) => sum + slide.left, 0);
		if (left) notes.push(phrase('{count} hidden object(s) were left out.', { count: left }));
	} else if (root === 'x:workbook') {
		writer = new MarkdownWriter({ folder, has });
		const { blocks, hidden, lines, unknown, plainly, left } = await readSheets(pkg, options.hidden);
		markdown = writer.document(blocks);
		if (hidden) notes.push(phrase('{count} hidden sheet(s) were left out.', { count: hidden }));
		if (lines) notes.push(phrase('{count} hidden row(s) and column(s) were left out.', { count: lines }));
		if (left) notes.push(phrase('{count} hidden object(s) were left out.', { count: left }));
		if (unknown) notes.push(phrase('{count} formula(s) have no saved result, so their cells are empty. Save the file in Excel to include them.', { count: unknown }));
		if (plainly) notes.push(phrase('{count} cell(s) have a number format that can’t be read here, so they show a plain number, even for dates. Check them in Excel.', { count: plainly }));
	} else throw new ToolError(phrase('“{name}” isn’t a Word, PowerPoint or Excel file.', { name }), 'Choose a DOCX, PPTX or XLSX file.');
	const { objects } = writer;
	if (!markdown.trim())
		throw objects
			? new ToolError(phrase('“{name}” only holds other files, which can’t be read here.', { name }), 'Open it in Word, save it as a new DOCX file and try that one.')
			: new ToolError(phrase('There is nothing to convert in “{name}”.', { name }), 'It has no text, tables or pictures.');
	if (objects) notes.push(phrase('{count} embedded file(s) or imported part(s) were left out.', { count: objects }));
	const pictures: OfficeMarkdown['pictures'] = [];
	for (const [path, picture] of writer.pictures) pictures.push({ name: picture, data: pkg.data(path) ?? new Uint8Array() });
	return { markdown, pictures, notes };
}

const tooLarge = () => new ToolError(phrase('This workbook’s tables have more than {count} cells, which is too many for Markdown.', { count: CELL_LIMIT }), 'Convert it to CSV instead, or split it first.');

/** Cells whose formula has no saved result, as programs other than Excel write them. They are read as 0, which would be made up. */
function unanswered(xml: string): Set<string> {
	const out = new Set<string>();
	for (const [, attrs, content] of xml.matchAll(/<(?:\w+:)?c\s([^<>]*[^<>/])>((?:(?!<(?:\w+:)?c\s).)*?)<\/(?:\w+:)?c>/gs)) if (/<(?:\w+:)?f[\s/>]/.test(content!) && !/<(?:\w+:)?v>[^<]/.test(content!)) out.add(/(?:^|\s)r="([^"]+)"/.exec(attrs!)?.[1] ?? '');
	return out;
}

interface Sheets {
	blocks: Block[];
	/** Hidden sheets, and hidden rows and columns with something in them. */
	hidden: number;
	lines: number;
	/** Formulas without a saved result. */
	unknown: number;
	/** Cells whose number format couldn't be read, so that they show a plain number. */
	plainly: number;
	/** Hidden shapes, pictures and charts. */
	left: number;
}

/** Where the objects on a sheet say whether they're hidden. */
const OBJECTS: Record<string, string> = { 'xdr:sp': 'xdr:nvSpPr', 'xdr:pic': 'xdr:nvPicPr', 'xdr:grpSp': 'xdr:nvGrpSpPr', 'xdr:graphicFrame': 'xdr:nvGraphicFramePr', 'xdr:cxnSp': 'xdr:nvCxnSpPr' };

async function readSheets(pkg: OfficePackage, all: boolean): Promise<Sheets> {
	const XLSX = await import('xlsx');
	// Excel shows this date format the way each computer is set up, so write it the way everyone can read.
	const book = XLSX.read(pkg.withoutMedia(), { type: 'array', dense: true, cellNF: true, cellStyles: true, dateNF: 'yyyy-mm-dd' });
	const rels = pkg.rels(pkg.main);
	const parts = new Map(childrenOf(child(pkg.xml(pkg.main), 'x:sheets'), 'x:sheet').map(({ attrs }) => [attrs.name, { part: rels.get(attrs['r:id'] ?? '')?.target, hidden: /^(?:very)?hidden$/i.test(attrs.state ?? '') }]));
	const date1904 = !!book.Workbook?.WBProps?.date1904;
	const blocks: Block[] = [];
	let hidden = 0;
	let lines = 0;
	let unknown = 0;
	let plainly = 0;
	let left = 0;
	let cells = 0;
	/** A drawing without what's hidden in it, alone or with its group. */
	const visible = (node: Xml): Xml => ({
		...node,
		children: node.children.flatMap((item): (Xml | string)[] => {
			if (typeof item === 'string') return [item];
			if (!isHidden(at(item, OBJECTS[item.name] ?? '', 'xdr:cNvPr'))) return [/^(?:xdr:grpSp|mc:\w+)$/.test(item.name) ? visible(item) : item];
			left++;
			return [];
		})
	});
	for (const name of book.SheetNames) {
		const { part, hidden: away } = parts.get(name) ?? {};
		if (away && !all) {
			hidden++;
			continue;
		}
		const sheet = book.Sheets[name]!;
		blocks.push(paragraph([plain(name)], { heading: 2 }));
		const out = (list: ({ hidden?: boolean } | undefined)[] | undefined, i: number) => !all && !!list?.[i]?.hidden;
		const rows: Inline[][][] = [];
		const columns = new Set<number>();
		let empty: Set<string> | undefined;
		if (sheet['!type'] !== ('chart' as never))
			for (const [r, row] of ((sheet['!data'] as (import('xlsx').CellObject | undefined)[][] | undefined) ?? []).entries()) {
				if (out(sheet['!rows'], r)) {
					if (row?.some((cell) => cell && cellText(cell, XLSX, date1904))) lines++;
					continue;
				}
				const line: Inline[][] = [];
				for (const [c, cell] of (row ?? []).entries()) {
					if (out(sheet['!cols'], c)) {
						if (cell && !columns.has(c) && cellText(cell, XLSX, date1904)) columns.add(c);
						continue;
					}
					let text = cell ? cellText(cell, XLSX, date1904, () => plainly++) : '';
					if (cell?.f !== undefined && cell.v === 0 && part && (empty ??= unanswered(pkg.source(part))).has(XLSX.utils.encode_cell({ r, c }))) {
						unknown++;
						text = '';
					}
					if (text) cells++;
					const link = cell?.l?.Target;
					line.push(text ? text.split(/\r?\n/).flatMap((part, i): Inline[] => [...(i ? [{ kind: 'break' } as const] : []), plain(part, link && !link.startsWith('#') ? { link } : {})]) : []);
				}
				if (cells > CELL_LIMIT) throw tooLarge();
				rows.push(line);
			}
		lines += columns.size;
		const tables = areas(rows);
		// A few cells far apart can span more than all the filled ones together.
		if (tables.reduce((sum, table) => sum + (table.kind === 'table' ? table.rows.length * table.rows[0]!.length : 0), 0) > CELL_LIMIT) throw tooLarge();
		blocks.push(...tables);
		const drawing = part && pkg.related(part, 'drawing');
		for (const whole of drawing ? elements(pkg.xml(drawing)) : []) {
			const anchor = all ? whole : visible(whole);
			for (const picture of descendants(anchor, 'xdr:pic')) blocks.push(paragraph(drawingPictures(picture, pkg, drawing!, pictureName(at(picture, 'xdr:nvPicPr', 'xdr:cNvPr')))));
			for (const shape of descendants(anchor, 'xdr:sp')) blocks.push(...shapeText(pkg, drawing!, child(shape, 'xdr:txBody')));
			blocks.push(...drawingBlocks(anchor, pkg, drawing!));
		}
	}
	return { blocks, hidden, lines, unknown, plainly, left };
}

/** Lakhs and crores: 12,34,567. */
const INDIAN = /#{1,2}(?:,##)+,#(?:#0|##|00)/;
/** The parts of a number format: text in quotes, signs with a mark in front of them, brackets, and everything else. */
const FORMAT = /"[^"]*"|[\\_*].|\[[^\]]*\]|./gsu;
/** Whatever stands between a number and its per cent sign. */
const GAP = /([0#?])((?:"[^"]*"|[\\_].|\s)+)%/su;

/** The part of the library that writes numbers, which its types leave open. */
interface NumberFormats {
	format(format: string, value: number, options?: { date1904: boolean }): string;
	is_date(format: string): boolean;
}

/**
 * Number formats the library gives up on: Indian grouping, signs such as ₹ or ° outside quotes, points in dates such as
 * dd.mm.yyyy, and a space before the per cent sign. Undefined for all others.
 */
function formatNumber(value: number, format: string, SSF: NumberFormats, date1904: boolean): string | undefined {
	const [, , between] = GAP.exec(format) ?? [];
	const gap = (between?.match(FORMAT) ?? []).map((part) => (part.startsWith('"') ? part.slice(1, -1) : part.startsWith('_') ? ' ' : part.at(-1)!)).join('');
	const isDate = SSF.is_date(format);
	const parts = format.replace(new RegExp(GAP, 'gsu'), '$1%').match(FORMAT) ?? [];
	// A point followed by 0 is for fractions of a second.
	const known = parts.map((part, i) => (/^[^\0-\x7f]$/u.test(part) || (isDate ? part === '.' && parts[i + 1] !== '0' : /^[CFI-LNOQRT-Zn]$/.test(part)) ? `\\${part}` : part)).join('');
	const indian = INDIAN.test(known);
	if (!indian && known === format) return undefined;
	const text = SSF.format(known.replace(new RegExp(INDIAN, 'g'), '#,##0'), value, { date1904 }).replace('%', `${gap}%`);
	return (indian ? text.replace(/\d{1,3}(?:,\d{3})+/, (digits) => digits.replace(/,/g, '').replace(/\B(?=(?:\d{2})*\d{3}$)/g, ',')) : text).trim();
}

/** Excel shows 1.075 as 1.08. The library starts from what the computer stores, which is a little less, and writes 1.07. */
function rounded(value: number, format: string): number {
	// With a condition, as in [=0]"-";0.0%, the first part isn't the one for this number.
	if (/\[[<>=]/.test(format)) return value;
	const [first = '', negative = first] = format.replace(/"[^"]*"|[\\_*].|\[[^\]]*\]/gsu, '').split(';').filter((part) => !part.includes('@'));
	const own = value < 0 ? negative : first;
	const places = (/\.([0#?]+)/.exec(own)?.[1]!.length ?? 0) + 2 * (own.split('%').length - 1);
	const digits = String(Number(Math.abs(value).toPrecision(15)));
	// Powers, fractions and thousands don't show the number's own digits.
	if (digits.includes('e') || (digits.split('.')[1]?.length ?? 0) <= places || /e[+-]|\/|[0#?],+(?![0#?,])/i.test(own)) return value;
	// Zero often has a part of its own, which isn't for 0.4.
	return Math.sign(value) * Number(`${Math.round(Number(`${digits}e${places}`))}e-${places}`) || value;
}

/** What a cell shows. `plainly` is called when its number format can't be read, so that the number stands on its own. */
function cellText(cell: import('xlsx').CellObject, XLSX: typeof import('xlsx'), date1904: boolean, plainly?: () => void): string {
	if (cell.t === 'z' || cell.v === undefined || cell.v === null) return '';
	const format = String(cell.z ?? 'General');
	if (typeof cell.v === 'number' && cell.t === 'n') {
		// Excel shortens long numbers to fit the column, which would ruin a phone number or an ID.
		const bare = String(Number(cell.v.toPrecision(15)));
		if (format === 'General' || format === '@') return bare;
		if (format === 'm/d/yy h:mm') return XLSX.SSF.format('yyyy-mm-dd hh:mm', cell.v, { date1904 });
		let own: string | undefined;
		try {
			// The library drops the words beside a number in the general format. Excel allows 255 letters in any other.
			if (format.length < 256 && !/general.*["\\]|["\\].*general/i.test(format)) {
				const value = XLSX.SSF.is_date(format) ? cell.v : rounded(cell.v, format);
				own = formatNumber(value, format, XLSX.SSF, date1904) ?? (value === cell.v ? cell.w : (XLSX.SSF.format(format, value, { date1904 }) as string));
			}
		} catch {
			// Shown as it is.
		}
		// Nor can it write dates before 1900.
		if (own === undefined || (!own && XLSX.SSF.is_date(format))) {
			plainly?.();
			return bare;
		}
		return own.trim();
	}
	return (cell.w ?? XLSX.utils.format_cell(cell)).trim();
}

/** A sheet often holds more than one table, or a title above it. A gap and a change of columns sets them apart. */
function areas(rows: Inline[][][]): Block[] {
	const groups: { from: number; to: number; rows: Inline[][][] }[] = [];
	let gap = true;
	for (let r = 0; r < rows.length; r++) {
		const row = rows[r] ?? [];
		const from = row.findIndex((cell) => cell.length);
		if (from < 0) {
			gap = true;
			continue;
		}
		const to = row.findLastIndex((cell) => cell.length);
		const top = groups.at(-1);
		if (!top || (gap && (from !== top.from || to !== top.to || top.rows.length === 1))) groups.push({ from, to, rows: [row] });
		else {
			top.from = Math.min(top.from, from);
			top.to = Math.max(top.to, to);
			top.rows.push(row);
		}
		gap = false;
	}
	return groups.flatMap(({ from, to, rows: lines }): Block[] => {
		if (from === to && lines.length <= 3) return lines.map((row) => paragraph(row[from]!));
		// Columns that are empty all the way down only set the others apart.
		const used = new Set<number>();
		for (const row of lines) for (let c = from; c <= to; c++) if (row[c]?.length) used.add(c);
		const columns = [...used].sort((a, b) => a - b);
		if (lines.length * columns.length > CELL_LIMIT) throw tooLarge();
		return [{ kind: 'table', rows: lines.map((row) => columns.map((c) => ({ blocks: row[c]?.length ? [paragraph(row[c]!)] : [] }))) }];
	});
}

