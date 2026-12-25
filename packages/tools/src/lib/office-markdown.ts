/** Turns Word, PowerPoint and Excel files into GitHub-flavoured Markdown, without an Office engine. */
import { phrase, ToolError, uiLabel, type UiMessage } from '@tiffin/core';
import { drawingBlocks, drawingPictures, paragraph, pictureName, plain, plainText, type Block, type Inline, type Marks, type TableBlock } from './office-blocks';
import { child, childrenOf, descendants, OfficePackage } from './ooxml';
import { readSlides } from './slides-read';
import { readWord } from './word-read';

// ── Text ───────────────────────────────────────────────────────────────────

const WORD = /[\p{L}\p{N}]/u;
const PUNCTUATION = /[\p{P}\p{S}]/u;
const first = (text: string) => text.match(/^./su)?.[0] ?? '';
const last = (text: string) => text.match(/.$/su)?.[0] ?? '';

/** Escapes what Markdown would read as formatting, and leaves everything else readable. */
function escapeText(text: string, dollars: boolean): string {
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
		.replace(/<(?=[a-z/!?])/gi, '\\<')
		.replace(/&(?=#\d+;|#x[\da-f]+;|\w+;)/gi, '\\&')
		.replace(/\[(?=[^\]]*\][([:])|\[(?=\^)/g, '\\[');
	if ((out.match(/~/g)?.length ?? 0) > 1) out = out.replace(/~/g, '\\~');
	return dollars ? out.replace(/\$/g, '\\$') : out;
}

/** A line can't start with something that begins a heading, list, quote or rule. */
function escapeLine(line: string): string {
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

function address(link: string): string | undefined {
	const url = link.trim();
	if (!url || /^(?:javascript|vbscript|data|blob|about):/i.test(url.replace(/[\s\p{Cc}]/gu, ''))) return undefined;
	return url.replace(/[\s<>"`\\]/g, (c) => encodeURIComponent(c)).replace(/\(/g, '%28').replace(/\)/g, '%29');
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
	private readonly names = new Set<string>();
	private readonly noteOrder: string[] = [];
	private readonly targets = new Map<string, string>();
	private dollars = false;

	constructor(private readonly options: MarkdownOptions = {}) {}

	document(blocks: readonly Block[]): string {
		this.survey(blocks);
		const parts = [this.blocks(blocks)];
		// Notes can hold notes, so the list can grow while it is written.
		for (let i = 0; i < this.noteOrder.length; i++) {
			const text = this.blocks(this.options.notes?.get(this.noteOrder[i]!) ?? []);
			parts.push(`[^${i + 1}]: ${text.replace(/\n(?!\n)/g, '\n    ').trim() || '-'}`);
		}
		return parts.filter(Boolean).join('\n\n') + '\n';
	}

	/** Links within the document can only lead to headings, whose addresses GitHub makes from their text. */
	private survey(blocks: readonly Block[]) {
		const used = new Map<string, number>();
		for (const block of blocks) {
			if (block.kind !== 'paragraph') continue;
			if (block.inlines.some(({ kind }) => kind === 'math')) this.dollars = true;
			if (!block.heading) continue;
			const slug = `${block.list?.label ? `${block.list.label} ` : ''}${plainText(block.inlines)}`.trim().toLowerCase().replace(/[^\p{L}\p{M}\p{N}\p{Pc}\s-]/gu, '').replace(/\s/g, '-');
			const seen = used.get(slug) ?? 0;
			used.set(slug, seen + 1);
			for (const place of block.places ?? []) this.targets.set(place, seen ? `${slug}-${seen}` : slug);
		}
	}

	private picture(item: Extract<Inline, { kind: 'picture' }>): string {
		if (this.options.folder === undefined) return '';
		const alt = item.alt.replace(/[[\]\\]/g, '\\$&');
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

	/** One line for each line of the paragraph. */
	private inline(items: readonly Inline[], heading = false): string[] {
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
				line.push({ marks: { ...rest, ...(heading ? { bold: undefined } : {}), ...(link ? { link } : {}) }, text: item.marks.code ? item.text : item.text.replace(/[ \t]+/g, ' ') });
			} else if (item.kind === 'note') {
				if (!this.options.notes?.has(item.id)) continue;
				if (!this.noteOrder.includes(item.id)) this.noteOrder.push(item.id);
				line.push({ marks: {}, text: '', raw: `[^${this.noteOrder.indexOf(item.id) + 1}]` });
			} else if (item.kind === 'math') {
				if (item.tex) line.push({ marks: {}, text: '', raw: `$${item.tex}$` });
			} else {
				const raw = this.picture(item);
				if (raw) line.push({ marks: {}, text: '', raw });
			}
		}
		return lines.map((pieces) => this.spans(tidy(pieces), '', '', ['link', 'bold', 'italic', 'strike']).trim());
	}

	private spans(pieces: Piece[], before: string, after: string, kinds: Spans[]): string {
		const [kind, ...rest] = kinds;
		if (!kind) return pieces.map((piece) => this.leaf(piece)).join('');
		let out = '';
		for (let i = 0; i < pieces.length; ) {
			const value = pieces[i]!.marks[kind];
			let end = i + 1;
			while (end < pieces.length && pieces[end]!.marks[kind] === value) end++;
			const group = pieces.slice(i, end);
			const previous = last(out) || before;
			const next = end < pieces.length ? first(pieces[end]!.raw ?? pieces[end]!.text) : after;
			const all = this.spans(group, value ? '' : previous, value ? '' : next, rest);
			i = end;
			if (!value || !all.trim()) {
				out += all;
				continue;
			}
			const [, lead = '', inner = '', tail = ''] = /^(\s*)(.*?)(\s*)$/su.exec(all)!;
			out += lead;
			if (kind === 'link') {
				const text = group.map((piece) => piece.text).join('');
				if (out.endsWith('!')) out = `${out.slice(0, -1)}\\!`;
				out += text === value && /^https?:/.test(text) ? `<${text}>` : `[${inner.replace(/(?<!\\)[[\]]/g, '\\$&')}](${value})`;
			} else {
				const [mark, tag] = TAGS[kind];
				// Next to punctuation on one side and a letter on the other, these marks would be read as text.
				const opens = lead || !PUNCTUATION.test(first(inner)) || !WORD.test(previous);
				const closes = tail || !PUNCTUATION.test(last(inner)) || !WORD.test(next);
				out += opens && closes ? `${mark}${inner}${mark}` : `<${tag}>${inner}</${tag}>`;
			}
			out += tail;
		}
		return out;
	}

	private leaf({ text, raw, marks }: Piece): string {
		if (raw !== undefined) return raw;
		const inner = marks.code && text.trim() ? codeSpan(text) : escapeText(text, this.dollars);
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
			if (block.kind === 'rule') add('---');
			else if (block.kind === 'table') add(this.table(block));
			else if (block.role === 'contents') continue;
			else if (block.heading) {
				const [text = ''] = this.inline(block.inlines, true);
				const label = block.list?.label ? `${escapeText(block.list.label, false)} ` : '';
				if (text) add(`${'#'.repeat(Math.min(6, block.heading))} ${label}${text.replace(/(\s)(#+)$/, '$1\\$2')}`);
			} else if (block.role === 'code') {
				const lines: string[] = [];
				for (let next = list[i]; next?.kind === 'paragraph' && next.role === 'code'; next = list[++i]) lines.push(plainText(next.inlines));
				i--;
				const body = lines.join('\n').replace(/^\n+|\s+$/g, '');
				if (!body) continue;
				const fence = '`'.repeat(Math.max(3, ...[...body.matchAll(/`{3,}/g)].map(([run]) => run.length + 1)));
				add(`${fence}\n${body}\n${fence}`);
			} else {
				const lines = this.inline(block.inlines);
				while (lines.length && !lines.at(-1)) lines.pop();
				while (lines.length && !lines[0]) lines.shift();
				if (!lines.length) continue;
				if (block.list) {
					const { depth, label, number } = block.list;
					while (nest.length && nest.at(-1)!.depth > depth) nest.pop();
					const same = nest.at(-1)?.depth === depth ? nest.pop() : undefined;
					const indent = nest.at(-1)?.text ?? 0;
					const marker = number !== undefined && number < 1e9 ? `${number}. ` : '- ';
					// Markdown numbers a list from its first item, so a list that starts again has to be kept apart.
					const again = same && open === 'list' && number !== undefined && (same.number === undefined || number !== same.number + 1);
					const text = `${number === undefined && label ? `${escapeText(label, false)} ` : ''}${lines.map((line, at) => (at || number !== undefined || !label ? escapeLine(line) : line)).join(`\\\n${' '.repeat(indent + marker.length)}`)}`;
					if (again) {
						out.push(`\n\n${' '.repeat(indent)}<!-- -->\n`);
						open = 'list';
					}
					nest.push({ depth, text: indent + marker.length, ...(number === undefined ? {} : { number }) });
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
				return text && block.list ? `${block.list.label || '•'} ${text}` : text;
			})
			.filter(Boolean)
			.join('<br>');
	}

	private table({ rows }: TableBlock): string {
		const filled = rows.filter((row) => row.some(({ blocks }) => blocks.length));
		// Tables are also used for boxes and side-by-side layouts. Those read better as ordinary text.
		if (filled.length === 1 && (filled[0]!.filter(({ covered }) => !covered).length === 1 || filled[0]!.some(({ blocks }) => blocks.length > 2))) return this.blocks(filled[0]!.flatMap(({ blocks }) => blocks));
		const width = Math.max(0, ...rows.map((row) => row.length));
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
		const [, lead = '', core = '', tail = ''] = /^(\s*)(.*?)(\s*)$/su.exec(piece.text)!;
		return [lead, core, tail].filter(Boolean).map((text) => ({ marks: piece.marks, text }));
	});
	const out: Piece[] = [];
	for (const [i, piece] of split.entries()) {
		let { marks } = piece;
		if (piece.raw === undefined && !piece.text.trim()) {
			// A space belongs to whatever the words on both sides share.
			const [before, after] = [out.at(-1)?.marks ?? {}, split.slice(i + 1).find((next) => next.raw !== undefined || next.text.trim())?.marks ?? {}];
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
	} else if (root === 'p:presentation') {
		const slides = readSlides(pkg);
		const shown = slides.filter((slide) => options.hidden || !slide.hidden);
		writer = new MarkdownWriter({ folder, has });
		const blocks = shown.flatMap((slide, i): Block[] => [
			paragraph([plain(slide.title || `Slide ${slide.number}`)], { heading: i === 0 && slide.cover ? 1 : 2 }),
			...slide.blocks,
			...(options.notes && slide.notes.length ? [paragraph([plain('Notes:', { bold: true })], { role: 'quote' }), ...slide.notes.map((note): Block => (note.kind === 'paragraph' ? { ...note, list: undefined, role: 'quote', inlines: note.list ? [plain(`${note.list.label || '•'} `), ...note.inlines] : note.inlines } : note))] : [])
		]);
		markdown = writer.document(blocks);
		if (shown.length < slides.length) notes.push(phrase('{count} hidden slide(s) were left out.', { count: slides.length - shown.length }));
	} else if (root === 'x:workbook') {
		writer = new MarkdownWriter({ folder, has });
		const { blocks, hidden } = await readSheets(bytes, pkg, options.hidden);
		markdown = writer.document(blocks);
		if (hidden) notes.push(phrase('{count} hidden sheet(s) were left out.', { count: hidden }));
	} else throw new ToolError(phrase('“{name}” isn’t a Word, PowerPoint or Excel file.', { name }), 'Choose a DOCX, PPTX or XLSX file.');
	if (!markdown.trim()) throw new ToolError(phrase('There is nothing to convert in “{name}”.', { name }), 'It has no text, tables or pictures.');
	const pictures: OfficeMarkdown['pictures'] = [];
	for (const [path, picture] of writer.pictures) pictures.push({ name: picture, data: pkg.data(path) ?? new Uint8Array() });
	return { markdown, pictures, notes };
}

async function readSheets(bytes: Uint8Array, pkg: OfficePackage, all: boolean): Promise<{ blocks: Block[]; hidden: number }> {
	const XLSX = await import('xlsx');
	// Excel shows this date format the way each computer is set up, so write it the way everyone can read.
	const book = XLSX.read(bytes, { type: 'array', dense: true, cellNF: true, cellStyles: true, dateNF: 'yyyy-mm-dd' });
	const rels = pkg.rels(pkg.main);
	const parts = new Map(childrenOf(child(pkg.xml(pkg.main), 'x:sheets'), 'x:sheet').map(({ attrs }) => [attrs.name, { part: rels.get(attrs['r:id'] ?? '')?.target, hidden: /^(?:very)?hidden$/i.test(attrs.state ?? '') }]));
	const blocks: Block[] = [];
	let hidden = 0;
	let cells = 0;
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
		if (sheet['!type'] !== ('chart' as never))
			for (const [r, row] of ((sheet['!data'] as (import('xlsx').CellObject | undefined)[][] | undefined) ?? []).entries()) {
				if (out(sheet['!rows'], r)) continue;
				const line: Inline[][] = [];
				for (const [c, cell] of (row ?? []).entries()) {
					if (out(sheet['!cols'], c)) continue;
					const text = cell ? cellText(cell, XLSX) : '';
					if (text) cells++;
					const link = cell?.l?.Target;
					line.push(text ? text.split(/\r?\n/).flatMap((part, i): Inline[] => [...(i ? [{ kind: 'break' } as const] : []), plain(part, link && !link.startsWith('#') ? { link } : {})]) : []);
				}
				if (cells > CELL_LIMIT) throw new ToolError(phrase('This workbook has more than {count} filled cells, which is too many for Markdown.', { count: CELL_LIMIT }), 'Convert it to CSV instead, or split it first.');
				rows[r] = line;
			}
		blocks.push(...areas(rows));
		const drawing = part && pkg.related(part, 'drawing');
		if (drawing) {
			const content = pkg.xml(drawing);
			for (const picture of content ? descendants(content, 'xdr:pic') : []) blocks.push(paragraph(drawingPictures(picture, pkg, drawing, pictureName([...descendants(picture, 'xdr:cNvPr')][0]))));
			if (content) blocks.push(...drawingBlocks(content, pkg, drawing));
		}
	}
	return { blocks, hidden };
}

function cellText(cell: import('xlsx').CellObject, XLSX: typeof import('xlsx')): string {
	if (cell.t === 'z' || cell.v === undefined || cell.v === null) return '';
	const format = String(cell.z ?? 'General');
	if (typeof cell.v === 'number' && cell.t === 'n') {
		// Excel shortens long numbers to fit the column, which would ruin a phone number or an ID.
		if (format === 'General') return String(Number(cell.v.toPrecision(15)));
		if (format === 'm/d/yy h:mm') return XLSX.SSF.format('yyyy-mm-dd hh:mm', cell.v);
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
	return groups.flatMap(({ from, to, rows: lines }): Block[] =>
		from === to && lines.length <= 3
			? lines.map((row) => paragraph(row[from]!))
			: [{ kind: 'table', rows: lines.map((row) => Array.from({ length: to - from + 1 }, (_, i) => ({ blocks: row[from + i]?.length ? [paragraph(row[from + i]!)] : [] }))) }]
	);
}

