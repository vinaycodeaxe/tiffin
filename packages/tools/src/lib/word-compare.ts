/** Compares two Word documents by paragraph and by word, with their tables, notes, headers and footers. */
import { diffArrays } from 'diff';
import type { Block, Cell, Inline, Look, Paragraph } from './office-blocks';
import { OfficePackage } from './ooxml';
import { readWord, type WordDocument } from './word-read';

export interface Piece {
	text: string;
	kind: 'same' | 'added' | 'removed';
}

/** 'format': the words are the same but they look different. */
export type Status = 'same' | 'changed' | 'added' | 'removed' | 'moved-away' | 'moved-here' | 'format';

export interface FormatChange {
	/** As in Look, such as 'bold' or 'style'. */
	property: string;
	from: string;
	to: string;
	/** The part of the paragraph it applies to, unless that is all of it. */
	text?: string;
}

export interface ComparedText {
	kind: 'text';
	status: Status;
	pieces: Piece[];
	/** The number or letter in front of it, in the document it is from. */
	label: string;
	heading: number;
	formats: FormatChange[];
}

export interface ComparedCell {
	status: Status;
	pieces: Piece[];
	formats: FormatChange[];
}

export interface ComparedTable {
	kind: 'table';
	status: Status;
	rows: { status: Status; cells: ComparedCell[] }[];
}

export type Compared = ComparedText | ComparedTable;
export type PartName = 'body' | 'notes' | 'headers' | 'footers';

export interface DocumentFacts {
	words: number;
	comments: number;
	/** Tracked changes to the text, and to how it looks. */
	tracked: { text: number; format: number };
}

export interface Comparison {
	parts: { name: PartName; blocks: Compared[] }[];
	/** Paragraph styles that both documents use but that look different, together where the difference is the same. */
	styles: { names: string[]; changes: FormatChange[] }[];
	counts: { changed: number; added: number; removed: number; moved: number; format: number };
	first: DocumentFacts;
	second: DocumentFacts;
}

export interface CompareOptions {
	/** Take tracked changes in either document as accepted, or as rejected. */
	changes: 'accept' | 'reject';
	/** What to show in place of things that aren't text. */
	labels: { picture: string; note: string };
}

// ── Words ──────────────────────────────────────────────────────────────────

/** Scripts that are written without spaces between words. */
const UNSPACED = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;
const TOKENS = /\s+|\p{N}+(?:[.,:/]\p{N}+)*|[\p{L}\p{M}\p{N}]+(?:['’][\p{L}\p{M}]+)*|[^\s\p{L}\p{M}\p{N}]/gu;
const WORDS = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]|[\p{L}\p{M}\p{N}]+/gu;

interface Token {
	text: string;
	/** Tokens with the same key count as the same, such as straight and curly quotes. */
	key: string;
}

const keyOf = (text: string) => (/^\s+$/.test(text) ? ' ' : text.replace(/[‘’‛]/g, "'").replace(/[“”„‟]/g, '"').normalize('NFC'));

let words: Intl.Segmenter | null | undefined;
function split(text: string): string[] {
	if (UNSPACED.test(text)) {
		words ??= typeof Intl !== 'undefined' && 'Segmenter' in Intl ? new Intl.Segmenter(undefined, { granularity: 'word' }) : null;
		return words ? Array.from(words.segment(text), ({ segment }) => segment) : [...text];
	}
	return text.match(TOKENS) ?? [];
}

/** Something to line up with its counterpart in the other document. */
interface Unit {
	key: string;
	/** Its words as numbers, in order of size, to see quickly how much two units share. */
	bag: Uint32Array;
	/** Only like is compared with like: tables with tables. */
	table?: boolean;
	/** What a table row is about: its first cell. The rest may well be numbers that all changed. */
	name?: string;
}

class Reader {
	private readonly pictures = new Map<string, number>();

	constructor(
		private readonly pkg: OfficePackage,
		private readonly labels: CompareOptions['labels'],
		/** Both documents number their words from the same list. */
		private readonly numbers: Map<string, number>
	) {}

	bag(text: string): Uint32Array {
		return Uint32Array.from(text.match(WORDS) ?? [], (word) => {
			let number = this.numbers.get(word);
			if (number === undefined) this.numbers.set(word, (number = this.numbers.size));
			return number;
		}).sort();
	}

	/** Two pictures are the same when their data is, whatever they are called. */
	private fingerprint(path: string): number {
		let hash = this.pictures.get(path);
		if (hash === undefined) {
			const data = this.pkg.data(path) ?? new Uint8Array();
			hash = data.length;
			for (const byte of data) hash = Math.imul(hash ^ byte, 16777619);
			this.pictures.set(path, hash);
		}
		return hash;
	}

	tokens(inlines: readonly Inline[]): Token[] {
		const out: Token[] = [];
		let text = '';
		const flush = () => {
			for (const part of split(text)) out.push({ text: part, key: keyOf(part) });
			text = '';
		};
		for (const item of inlines) {
			if (item.kind === 'text') text += item.text;
			else if (item.kind === 'break') text += '\n';
			else {
				flush();
				if (item.kind === 'math') out.push({ text: item.tex, key: `\u0001${item.tex}` });
				else if (item.kind === 'note') out.push({ text: `[${this.labels.note}]`, key: '\u0001note' });
				else out.push({ text: `[${this.labels.picture}${item.alt ? `: ${item.alt}` : ''}]`, key: `\u0001${item.path ? this.fingerprint(item.path) : item.url}` });
			}
		}
		flush();
		while (out[0]?.key === ' ') out.shift();
		while (out.at(-1)?.key === ' ') out.pop();
		return out;
	}
}

/** From 0 to 1. */
function likeness(x: Unit, y: Unit): number {
	if (x.key === y.key) return 1.001;
	if (x.table !== y.table) return 0;
	return x.name && x.name === y.name ? Math.max(0.6, sameBag(x.bag, y.bag)) : sameBag(x.bag, y.bag);
}

const sameBag = (a: Uint32Array, b: Uint32Array): number => {
	if (!a.length || !b.length) return 0;
	// Too different in length to share half of their words.
	if (Math.min(a.length, b.length) * 3 < Math.max(a.length, b.length)) return 0;
	let shared = 0;
	for (let i = 0, j = 0; i < a.length && j < b.length; ) {
		if (a[i] === b[j]) {
			shared++;
			i++;
			j++;
		} else if (a[i]! < b[j]!) i++;
		else j++;
	}
	return (2 * shared) / (a.length + b.length);
};

// ── Lining up ──────────────────────────────────────────────────────────────

type Pair = [number | null, number | null];
const ALIKE = 0.5;
const BAND = 1_500_000;

/** The longest run of pairs that go up in both lists. */
function increasing(pairs: [number, number][]): [number, number][] {
	const tails: number[] = [];
	const before = new Int32Array(pairs.length).fill(-1);
	for (const [i, [, b]] of pairs.entries()) {
		let low = 0;
		let high = tails.length;
		while (low < high) {
			const middle = (low + high) >> 1;
			if (pairs[tails[middle]!]![1] < b) low = middle + 1;
			else high = middle;
		}
		if (low) before[i] = tails[low - 1]!;
		tails[low] = i;
	}
	const out: [number, number][] = [];
	for (let i = tails.at(-1) ?? -1; i >= 0; i = before[i]!) out.unshift(pairs[i]!);
	return out;
}

/** Pairs each unit with its counterpart. Text that appears once in both is matched first and splits up the rest. */
export function align(a: readonly Unit[], b: readonly Unit[]): Pair[] {
	const out: Pair[] = [];
	const between = (a0: number, a1: number, b0: number, b1: number) => {
		const tail: Pair[] = [];
		while (a0 < a1 && b0 < b1 && a[a0]!.key === b[b0]!.key) out.push([a0++, b0++]);
		while (a0 < a1 && b0 < b1 && a[a1 - 1]!.key === b[b1 - 1]!.key) tail.push([--a1, --b1]);
		if (a0 < a1 && b0 < b1) {
			const places = new Map<string, [inA: number, inB: number, first: number, second: number]>();
			for (let i = a0; i < a1; i++) {
				const known = places.get(a[i]!.key);
				if (known) known[0]++;
				else places.set(a[i]!.key, [1, 0, i, -1]);
			}
			for (let j = b0; j < b1; j++) {
				const known = places.get(b[j]!.key);
				if (!known) continue;
				known[1]++;
				known[3] = j;
			}
			const anchors = increasing([...places.values()].filter(([x, y]) => x === 1 && y === 1).map(([, , i, j]): [number, number] => [i, j]).sort((x, y) => x[0] - y[0]));
			if (anchors.length) {
				let [i, j] = [a0, b0];
				for (const [x, y] of anchors) {
					between(i, x, j, y);
					out.push([x, y]);
					[i, j] = [x + 1, y + 1];
				}
				between(i, a1, j, b1);
			} else for (const pair of similar(a, b, a0, a1, b0, b1)) out.push(pair);
		} else {
			for (let i = a0; i < a1; i++) out.push([i, null]);
			for (let j = b0; j < b1; j++) out.push([null, j]);
		}
		out.push(...tail.reverse());
	};
	between(0, a.length, 0, b.length);
	return out;
}

/** Pairs what is most alike without changing the order. In long stretches only nearby units are considered. */
function similar(a: readonly Unit[], b: readonly Unit[], a0: number, a1: number, b0: number, b1: number): Pair[] {
	const [rows, columns] = [a1 - a0, b1 - b0];
	const reach = Math.max(8, Math.min(columns, Math.floor(BAND / rows / 2)));
	const from = (i: number) => Math.max(0, Math.min(columns, Math.round((i * columns) / rows) - reach));
	const to = (i: number) => Math.min(columns, Math.round((i * columns) / rows) + reach);
	const width = reach * 2 + 1;
	const steps = new Uint8Array((rows + 1) * (width + 1));
	let previous = new Float64Array(columns + 1);
	let current = new Float64Array(columns + 1);
	for (let i = 1; i <= rows; i++) {
		const start = from(i);
		const end = to(i + 1);
		current[start] = previous[start]!;
		for (let j = start + 1; j <= end; j++) {
			if (j > to(i)) {
				current[j] = Math.max(current[j - 1]!, previous[j]!);
				continue;
			}
			const alike = likeness(a[a0 + i - 1]!, b[b0 + j - 1]!);
			const pair = alike >= ALIKE ? previous[j - 1]! + alike : -1;
			const best = Math.max(pair, previous[j]!, current[j - 1]!);
			current[j] = best;
			steps[i * (width + 1) + j - start] = best === pair ? 3 : best === previous[j] ? 1 : 2;
		}
		[previous, current] = [current, previous];
	}
	const out: Pair[] = [];
	for (let i = rows, j = columns; i || j; ) {
		const step = !i ? 2 : !j || j <= from(i) ? 1 : j > to(i) ? 2 : steps[i * (width + 1) + j - from(i)];
		if (step === 3) out.push([a0 + --i, b0 + --j]);
		else if (step === 1) out.push([a0 + --i, null]);
		else out.push([null, b0 + --j]);
	}
	return out.reverse();
}

/** What was removed comes before what took its place. */
function removedFirst(pairs: Pair[]): Pair[] {
	const out: Pair[] = [];
	for (let i = 0; i < pairs.length; ) {
		let end = i;
		while (end < pairs.length && (pairs[end]![0] === null || pairs[end]![1] === null)) end++;
		const loose = pairs.slice(i, end);
		out.push(...loose.filter(([, b]) => b === null), ...loose.filter(([a]) => a === null));
		if (end < pairs.length) out.push(pairs[end++]!);
		i = end;
	}
	return out;
}

// ── Differences ────────────────────────────────────────────────────────────

const whole = (tokens: readonly Token[], kind: Piece['kind']): Piece[] => (tokens.length ? [{ text: tokens.map(({ text }) => text).join(''), kind }] : []);

export function wordChanges(a: readonly Token[], b: readonly Token[]): Piece[] {
	const parts = diffArrays([...a], [...b], { comparator: (x, y) => x.key === y.key });
	const out: Piece[] = [];
	const add = (text: string, kind: Piece['kind']) => {
		const top = out.at(-1);
		if (top?.kind === kind) top.text += text;
		else if (text) out.push({ text, kind });
	};
	for (let i = 0; i < parts.length; ) {
		if (!parts[i]!.added && !parts[i]!.removed) {
			add(parts[i++]!.value.map(({ text }) => text).join(''), 'same');
			continue;
		}
		// A changed phrase reads better as one than as single words with unchanged spaces between them.
		let removed = '';
		let added = '';
		for (; i < parts.length; i++) {
			const part = parts[i]!;
			const text = part.value.map((token) => token.text).join('');
			if (part.removed) removed += text;
			else if (part.added) added += text;
			else if (part.value.every(({ key }) => key === ' ') && (parts[i + 1]?.added || parts[i + 1]?.removed)) {
				removed += text;
				added += text;
			} else break;
		}
		if (removed.trim()) add(removed, 'removed');
		if (added.trim() || !removed.trim()) add(added, 'added');
	}
	return out.filter(({ text }) => text);
}

/** Properties that differ and that aren't simply a consequence of the paragraphs' styles. */
function lookChanges(a: Look = {}, b: Look = {}, baseA: Look = {}, baseB: Look = {}): Omit<FormatChange, 'text'>[] {
	const out: Omit<FormatChange, 'text'>[] = [];
	if (a === b && baseA === baseB) return out;
	for (const property of new Set([...Object.keys(a), ...Object.keys(b)])) {
		const [from, to] = [a[property] ?? '', b[property] ?? ''];
		if (from !== to && (property === 'style' || from !== (baseA[property] ?? '') || to !== (baseB[property] ?? ''))) out.push({ property, from, to });
	}
	return out;
}

function formatChanges(a: Paragraph, b: Paragraph, first: WordDocument, second: WordDocument): FormatChange[] {
	const [baseA, baseB] = [first.styles.get(a.look?.style ?? ''), second.styles.get(b.look?.style ?? '')];
	const out: FormatChange[] = lookChanges(a.look, b.look, baseA, baseB);
	// Walk through both side by side, as the same words can be cut into runs differently.
	const texts = (paragraph: Paragraph) => paragraph.inlines.flatMap((item) => (item.kind === 'text' && item.text.trim() ? [{ letters: [...item.text.replace(/\s+/g, '')], text: item.text, look: item.look }] : []));
	const [left, right] = [texts(a), texts(b)];
	const total = left.reduce((sum, { letters }) => sum + letters.length, 0);
	const found = new Map<string, { change: Omit<FormatChange, 'text'>; text: string; count: number }>();
	for (let i = 0, j = 0, x = 0, y = 0; i < left.length && j < right.length; ) {
		const step = Math.min(left[i]!.letters.length - x, right[j]!.letters.length - y);
		for (const change of lookChanges(left[i]!.look, right[j]!.look, baseA, baseB)) {
			const key = `${change.property} ${change.from} ${change.to}`;
			const known = found.get(key) ?? { change, text: '', count: 0 };
			known.count += step;
			const full = step === left[i]!.letters.length ? left[i]!.text : step === right[j]!.letters.length ? right[j]!.text : left[i]!.letters.slice(x, x + step).join('');
			if (known.text.length < 80) known.text += full;
			found.set(key, known);
		}
		x += step;
		y += step;
		if (x === left[i]!.letters.length) [i, x] = [i + 1, 0];
		if (y === right[j]!.letters.length) [j, y] = [j + 1, 0];
	}
	for (const { change, text, count } of found.values()) out.push({ ...change, ...(count < total ? { text: text.replace(/\s+/g, ' ').trim() } : {}) });
	return out;
}

// ── Documents ──────────────────────────────────────────────────────────────

interface TextUnit extends Unit {
	paragraph: Paragraph;
	tokens: Token[];
}
interface CellUnit {
	tokens: Token[];
	paragraphs: Paragraph[];
}
interface TableUnit extends Unit {
	rows: CellUnit[][];
}
type AnyUnit = TextUnit | TableUnit;

const paragraphsIn = (blocks: readonly Block[]): Paragraph[] => blocks.flatMap((block) => (block.kind === 'paragraph' ? [block] : block.kind === 'table' ? block.rows.flatMap((row) => row.flatMap((cell) => paragraphsIn(cell.blocks))) : []));

function units(blocks: readonly Block[], reader: Reader): AnyUnit[] {
	const out: AnyUnit[] = [];
	const text = (tokens: Token[]) => tokens.map(({ key }) => key).join('');
	for (const block of blocks) {
		if (block.kind === 'table') {
			const cell = ({ blocks: inner }: Cell): CellUnit => {
				const paragraphs = paragraphsIn(inner);
				return { paragraphs, tokens: reader.tokens(paragraphs.flatMap((p, i): Inline[] => [...(i ? [{ kind: 'break' } as const] : []), ...p.inlines])) };
			};
			const rows = block.rows.map((row) => row.map(cell)).filter((row) => row.length);
			const keys = rows.map((row) => row.map((c) => text(c.tokens)).join('\u0002')).join('\u0003');
			if (rows.length) out.push({ rows, key: `\u0004${keys}`, bag: reader.bag(keys), table: true });
		} else if (block.kind === 'paragraph' && block.role !== 'contents') {
			const tokens = reader.tokens(block.inlines);
			const key = text(tokens);
			if (key) out.push({ paragraph: block, tokens, key, bag: reader.bag(key) });
		}
	}
	return out;
}

const isTable = (unit: AnyUnit): unit is TableUnit => 'rows' in unit;

function compareTables(a: TableUnit, b: TableUnit, reader: Reader, first: WordDocument, second: WordDocument): ComparedTable {
	const rowUnit = (row: CellUnit[]): Unit => {
		const texts = row.map(({ tokens }) => tokens.map((token) => token.key).join(''));
		const key = texts.join('\u0002');
		return { key, bag: reader.bag(key), name: texts[0] };
	};
	const count = (table: TableUnit) => Math.max(...table.rows.map((row) => row.length));
	const columnUnits = (table: TableUnit) => Array.from({ length: count(table) }, (_, i) => rowUnit(table.rows.map((row) => row[i] ?? { tokens: [], paragraphs: [] })));
	// The same number of columns are taken as the same columns.
	const columns: Pair[] = count(a) === count(b) ? Array.from({ length: count(a) }, (_, i) => [i, i]) : removedFirst(align(columnUnits(a), columnUnits(b)));
	const rows = removedFirst(align(a.rows.map(rowUnit), b.rows.map(rowUnit))).map(([i, j]) => {
		const cells = columns.map(([x, y]): ComparedCell => {
			const [from, to] = [i === null || x === null ? undefined : a.rows[i]![x], j === null || y === null ? undefined : b.rows[j]![y]];
			if (j === null || y === null) return { status: 'removed', pieces: whole(from?.tokens ?? [], 'removed'), formats: [] };
			if (i === null || x === null) return { status: 'added', pieces: whole(to?.tokens ?? [], 'added'), formats: [] };
			const pieces = wordChanges(from?.tokens ?? [], to?.tokens ?? []);
			if (pieces.some(({ kind }) => kind !== 'same')) return { status: 'changed', pieces, formats: [] };
			const formats = from && to && from.paragraphs.length === to.paragraphs.length ? from.paragraphs.flatMap((paragraph, k) => formatChanges(paragraph, to.paragraphs[k]!, first, second)) : [];
			return { status: formats.length ? 'format' : 'same', pieces, formats };
		});
		const status: Status = j === null ? 'removed' : i === null ? 'added' : cells.some((cell) => cell.status !== 'same' && cell.status !== 'format') ? 'changed' : cells.some((cell) => cell.status === 'format') ? 'format' : 'same';
		return { status, cells };
	});
	return { kind: 'table', status: rows.every(({ status }) => status === 'same') ? 'same' : rows.every(({ status }) => status === 'same' || status === 'format') ? 'format' : 'changed', rows };
}

function comparePart(a: readonly Block[], b: readonly Block[], readers: [Reader, Reader], first: WordDocument, second: WordDocument): Compared[] {
	const [left, right] = [units(a, readers[0]), units(b, readers[1])];
	const alone = (unit: AnyUnit, kind: Piece['kind']): Compared =>
		isTable(unit)
			? { kind: 'table', status: kind, rows: unit.rows.map((row) => ({ status: kind, cells: row.map(({ tokens }) => ({ status: kind, pieces: whole(tokens, kind), formats: [] })) })) }
			: { kind: 'text', status: kind, pieces: whole(unit.tokens, kind), label: unit.paragraph.list?.label ?? '', heading: unit.paragraph.heading, formats: [] };
	const pairs = removedFirst(align(left, right));
	const gone = new Map<string, number[]>();
	for (const [i, j] of pairs) if (i !== null && j === null && left[i]!.bag.length >= 4) gone.set(left[i]!.key, [...(gone.get(left[i]!.key) ?? []), i]);
	const moved = new Set<AnyUnit>();
	for (const [i, j] of pairs) {
		if (i !== null || j === null) continue;
		const from = gone.get(right[j]!.key)?.shift();
		if (from === undefined) continue;
		moved.add(left[from]!);
		moved.add(right[j]!);
	}
	return pairs.map(([i, j]): Compared => {
		const [x, y] = [i === null ? undefined : left[i]!, j === null ? undefined : right[j]!];
		if (!x || !y) {
			const unit = (x ?? y)!;
			if (moved.has(unit)) return { ...alone(unit, 'same'), status: x ? 'moved-away' : 'moved-here' };
			return alone(unit, x ? 'removed' : 'added');
		}
		if (isTable(x) && isTable(y)) return compareTables(x, y, readers[1], first, second);
		if (isTable(x) || isTable(y)) throw new Error('A table was paired with a paragraph');
		const { paragraph } = y;
		const more = { label: paragraph.list?.label ?? '', heading: paragraph.heading };
		if (x.key !== y.key) return { kind: 'text', status: 'changed', pieces: wordChanges(x.tokens, y.tokens), ...more, formats: [] };
		const formats = formatChanges(x.paragraph, paragraph, first, second);
		return { kind: 'text', status: formats.length ? 'format' : 'same', pieces: whole(y.tokens, 'same'), ...more, formats };
	});
}

export function compareWord(a: { bytes: Uint8Array; name: string }, b: { bytes: Uint8Array; name: string }, { changes, labels }: CompareOptions): Comparison {
	const numbers = new Map<string, number>();
	const open = ({ bytes, name }: { bytes: Uint8Array; name: string }) => {
		const pkg = OfficePackage.open(bytes, name);
		return { document: readWord(pkg, { changes, looks: true, hidden: true }), reader: new Reader(pkg, labels, numbers) };
	};
	const [{ document: first, reader: one }, { document: second, reader: two }] = [open(a), open(b)];
	const readers: [Reader, Reader] = [one, two];
	const parts: Comparison['parts'] = [];
	const add = (name: PartName, left: readonly Block[], right: readonly Block[]) => {
		const blocks = comparePart(left, right, readers, first, second);
		if (blocks.length || name === 'body') parts.push({ name, blocks });
	};
	add('body', first.blocks, second.blocks);
	add('notes', [...first.notes.values()].flat(), [...second.notes.values()].flat());
	add('headers', first.headers, second.headers);
	add('footers', first.footers, second.footers);

	const counts: Comparison['counts'] = { changed: 0, added: 0, removed: 0, moved: 0, format: 0 };
	const count = (status: Status) => {
		if (status === 'moved-here') counts.moved++;
		else if (status !== 'same' && status !== 'moved-away') counts[status]++;
	};
	for (const block of parts.flatMap((part) => part.blocks)) {
		if (block.kind === 'text' || block.status !== 'changed') count(block.status);
		// In a table every row that differs counts, as a paragraph would.
		else for (const row of block.rows) count(row.status);
	}
	const styles = new Map<string, Comparison['styles'][number]>();
	for (const [name, look] of first.styles) {
		const other = second.styles.get(name);
		const list = other ? lookChanges(look, other) : [];
		if (!list.length) continue;
		const key = JSON.stringify(list);
		styles.set(key, { names: [...(styles.get(key)?.names ?? []), name], changes: list });
	}
	const facts = (document: WordDocument): DocumentFacts => ({
		words: paragraphsIn(document.blocks).reduce((sum, { inlines }) => sum + (inlines.map((item) => (item.kind === 'text' ? item.text : ' ')).join('').match(WORDS)?.length ?? 0), 0),
		comments: document.comments,
		tracked: document.tracked
	});
	return { parts, styles: [...styles.values()], counts, first: facts(first), second: facts(second) };
}
