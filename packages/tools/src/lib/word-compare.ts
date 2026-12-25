/** Compares two Word documents by paragraph and by word, with their tables, notes, headers and footers. */
import { diffArrays } from 'diff';
import { paragraphsIn, type Block, type Cell, type Inline, type Look, type Paragraph } from './office-blocks';
import { OfficePackage } from './ooxml';
import { readWord, type WordDocument } from './word-read';

export interface Piece {
	text: string;
	kind: 'same' | 'added' | 'removed';
	/** Formatted as hidden, so whoever opens the document doesn't see it. */
	hidden?: boolean;
	/** Formatted with a line through it, so it no longer counts. */
	struck?: boolean;
}

/** 'format': the words are the same but they look different. */
export type Status = 'same' | 'changed' | 'added' | 'removed' | 'moved-away' | 'moved-here' | 'format';

export interface FormatChange {
	/** As in Look, such as 'bold', 'style' or 'link'. 'link-new' is where words lead that weren't there before. */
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
	/** Other files inside the documents. */
	embedded: number;
	first: DocumentFacts;
	second: DocumentFacts;
}

export interface CompareOptions {
	/** Take tracked changes in either document as accepted, or as rejected. */
	changes: 'accept' | 'reject';
	/** What to show in place of things that aren't text. */
	labels: { picture: string; note: string; file: string };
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
	/** Where its text starts in all of the paragraph's. */
	start: number;
	hidden?: boolean;
	struck?: boolean;
	/** For what isn't text, such as a picture. */
	look?: Look;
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
	/** What a table is about: its headings. For a table row: its first cell, as the rest may well be numbers that all changed. */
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

	/** Other files inside the document. */
	files = 0;

	tokens(inlines: readonly Inline[]): Token[] {
		const out: Token[] = [];
		let text = '';
		let start = 0;
		let marks: Pick<Token, 'hidden' | 'struck'> = {};
		const flush = () => {
			for (const part of split(text)) {
				out.push({ text: part, key: keyOf(part), start, ...marks });
				start += part.length;
			}
			text = '';
		};
		for (const item of inlines) {
			if (item.kind === 'text') {
				const { hidden, strike } = item.look ?? {};
				// Half a word can be hidden, which leaves another word: "un" and "limited".
				if (!!hidden !== !!marks.hidden || !!strike !== !!marks.struck) flush();
				marks = { ...(hidden ? { hidden: true } : {}), ...(strike ? { struck: true } : {}) };
				text += item.text;
			} else if (item.kind === 'break') text += '\n';
			else {
				flush();
				const look = item.kind === 'math' ? undefined : item.look;
				const add = (shown: string, key: string) => out.push({ text: shown, key: `\u0001${key}`, start, ...(look ? { look, ...(look.hidden ? { hidden: true } : {}) } : {}) });
				if (item.kind === 'math') add(item.tex, item.tex);
				else if (item.kind === 'note') add(`[${this.labels.note}]`, 'note');
				else {
					if (item.kind === 'object') this.files++;
					const name = item.kind === 'object' ? this.labels.file : `${this.labels.picture}${item.alt ? `: ${item.alt}` : ''}`;
					add(`[${name}]`, String(item.path ? this.fingerprint(item.path) : item.url));
				}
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

function addPieces(out: Piece[], tokens: readonly Token[], kind: Piece['kind']) {
	for (const { text, hidden, struck } of tokens) {
		const top = out.at(-1);
		if (top?.kind === kind && top.hidden === hidden && top.struck === struck) top.text += text;
		else if (text) out.push({ text, kind, ...(hidden ? { hidden } : {}), ...(struck ? { struck } : {}) });
	}
}

const whole = (tokens: readonly Token[], kind: Piece['kind']): Piece[] => {
	const out: Piece[] = [];
	addPieces(out, tokens, kind);
	return out;
};

/** What changed, which words of both are the same ones, and which are new. */
export function wordChanges(a: readonly Token[], b: readonly Token[]): { pieces: Piece[]; shared: [Token, Token][]; fresh: Token[] } {
	const parts = diffArrays([...a], [...b], { comparator: (x, y) => x.key === y.key });
	const pieces: Piece[] = [];
	const shared: [Token, Token][] = [];
	const fresh: Token[] = [];
	const blank = (tokens: readonly Token[]) => tokens.every(({ key }) => key === ' ');
	let [i, j] = [0, 0];
	for (let k = 0; k < parts.length; ) {
		if (!parts[k]!.added && !parts[k]!.removed) {
			const { length } = parts[k++]!.value;
			for (let n = 0; n < length; n++) shared.push([a[i + n]!, b[j + n]!]);
			addPieces(pieces, b.slice(j, j + length), 'same');
			i += length;
			j += length;
			continue;
		}
		// A changed phrase reads better as one than as single words with unchanged spaces between them.
		const removed: Token[] = [];
		const added: Token[] = [];
		for (; k < parts.length; k++) {
			const part = parts[k]!;
			const { length } = part.value;
			const isSame = !part.added && !part.removed;
			if (isSame && !(blank(part.value) && (parts[k + 1]?.added || parts[k + 1]?.removed))) break;
			if (!part.added) for (const token of a.slice(i, (i += length))) removed.push(token);
			if (!part.removed) for (const token of b.slice(j, (j += length))) added.push(token);
		}
		// Spaces that came or went aren't worth a mention.
		if (!blank(removed)) addPieces(pieces, removed, 'removed');
		if (!blank(added)) {
			addPieces(pieces, added, 'added');
			for (const token of added) fresh.push(token);
		} else if (blank(removed)) addPieces(pieces, added, 'same');
	}
	return { pieces, shared, fresh };
}

/** Text that nobody sees or that no longer counts means something else, wherever that comes from. */
const MEANING = new Set(['strike', 'hidden']);

/** Properties that differ and that aren't simply a consequence of the paragraphs' styles. */
function lookChanges(a: Look = {}, b: Look = {}, baseA: Look = {}, baseB: Look = {}): Omit<FormatChange, 'text'>[] {
	const out: Omit<FormatChange, 'text'>[] = [];
	if (a === b && baseA === baseB) return out;
	for (const property of new Set([...Object.keys(a), ...Object.keys(b)])) {
		const [from, to] = [a[property] ?? '', b[property] ?? ''];
		if (from !== to && (property === 'style' || MEANING.has(property) || from !== (baseA[property] ?? '') || to !== (baseB[property] ?? ''))) out.push({ property, from, to });
	}
	return out;
}

interface Run {
	from: number;
	to: number;
	look?: Look;
}

/** Where each run of text is among all of them, as `Reader.tokens` counts. */
function runsOf(inlines: readonly Inline[]): Run[] {
	const out: Run[] = [];
	let at = 0;
	for (const item of inlines) {
		if (item.kind === 'text') out.push({ from: at, to: at + item.text.length, look: item.look });
		at += item.kind === 'text' ? item.text.length : item.kind === 'break' ? 1 : 0;
	}
	return out;
}

interface Words {
	inlines: readonly Inline[];
	paragraphs: readonly Paragraph[];
}

/** Where words lead that weren't in the first version. */
function newLinks(tokens: readonly Token[], inlines: readonly Inline[]): FormatChange[] {
	const out: FormatChange[] = [];
	const runs = runsOf(inlines);
	let run = 0;
	let end = -1;
	for (const { key, text, start, look } of tokens) {
		while (run < runs.length && runs[run]!.to <= start) run++;
		const isText = !key.startsWith('\u0001');
		const to = (isText ? runs[run]?.look : look)?.link;
		const top = out.at(-1);
		if (to && top?.to === to && end === start) top.text += text;
		else if (to) out.push({ property: 'link-new', from: '', to, text });
		end = to ? start + (isText ? text.length : 0) : -1;
	}
	return out;
}

/** How the words that both versions have look different, and the paragraphs they are in. */
function formatChanges(a: Words, b: Words, shared: readonly (readonly [Token, Token])[], first: WordDocument, second: WordDocument): FormatChange[] {
	const base = (paragraph: Paragraph | undefined, { styles }: WordDocument) => styles.get(paragraph?.look?.style ?? '');
	const out: FormatChange[] = [];
	if (a.paragraphs.length === b.paragraphs.length) for (const [i, one] of a.paragraphs.entries()) out.push(...lookChanges(one.look, b.paragraphs[i]!.look, base(one, first), base(b.paragraphs[i], second)));
	const [baseA, baseB] = [base(a.paragraphs[0], first), base(b.paragraphs[0], second)];
	const [left, right] = [runsOf(a.inlines), runsOf(b.inlines)];
	const found = new Map<string, { change: Omit<FormatChange, 'text'>; text: string; count: number; end: number }>();
	const known = new Map<Look | undefined, Map<Look | undefined, Omit<FormatChange, 'text'>[]>>();
	let total = 0;
	let [i, j] = [0, 0];
	const note = (change: Omit<FormatChange, 'text'>, text: string, count: number, start: number) => {
		const key = `${change.property} ${change.from} ${change.to}`;
		const entry = found.get(key) ?? { change, text: '', count: 0, end: -1 };
		if (entry.text.length < 80) entry.text += `${entry.text && entry.end < start ? ' ' : ''}${text}`;
		entry.count += count;
		entry.end = start + count;
		found.set(key, entry);
	};
	for (const [x, y] of shared) {
		if (x.key === ' ') continue;
		const { length } = x.text;
		total += length;
		if (x.key.startsWith('\u0001')) {
			for (const change of lookChanges(x.look, y.look)) note(change, y.text, length, y.start);
			continue;
		}
		// A word can be cut into runs differently in both.
		for (let at = 0; at < length; ) {
			while (i < left.length && left[i]!.to <= x.start + at) i++;
			while (j < right.length && right[j]!.to <= y.start + at) j++;
			const [one, two] = [left[i], right[j]];
			if (!one || !two) break;
			const step = Math.max(1, Math.min(length - at, one.to - x.start - at, two.to - y.start - at));
			let changes = known.get(one.look)?.get(two.look);
			if (!changes) {
				changes = lookChanges(one.look, two.look, baseA, baseB);
				known.set(one.look, (known.get(one.look) ?? new Map()).set(two.look, changes));
			}
			for (const change of changes) note(change, y.text.slice(at, at + step), step, y.start + at);
			at += step;
		}
	}
	for (const { change, text, count } of found.values()) out.push({ ...change, ...(count < total ? { text } : {}) });
	return out;
}

const pairUp = (a: readonly Token[], b: readonly Token[]) => a.map((token, i): [Token, Token] => [token, b[i]!]);
/** Words that lead somewhere else say something else. */
const statusOf = (pieces: readonly Piece[], formats: readonly FormatChange[]): Status => (pieces.some(({ kind }) => kind !== 'same') || formats.some(({ property }) => property.startsWith('link')) ? 'changed' : formats.length ? 'format' : 'same');

// ── Documents ──────────────────────────────────────────────────────────────

interface TextUnit extends Unit {
	paragraph: Paragraph;
	tokens: Token[];
}
interface CellUnit extends Words {
	tokens: Token[];
	paragraphs: Paragraph[];
	look?: Look;
}
interface TableUnit extends Unit {
	rows: CellUnit[][];
}
type AnyUnit = TextUnit | TableUnit;

function units(blocks: readonly Block[], reader: Reader): AnyUnit[] {
	const out: AnyUnit[] = [];
	const text = (tokens: Token[]) => tokens.map(({ key }) => key).join('');
	for (const block of blocks) {
		if (block.kind === 'table') {
			const cell = ({ blocks: inner, look }: Cell): CellUnit => {
				const paragraphs = paragraphsIn(inner);
				const inlines = paragraphs.flatMap((p, i): Inline[] => [...(i ? [{ kind: 'break' } as const] : []), ...p.inlines]);
				return { paragraphs, inlines, tokens: reader.tokens(inlines), ...(look ? { look } : {}) };
			};
			const rows = block.rows.map((row) => row.map(cell)).filter((row) => row.length);
			const keys = rows.map((row) => row.map((c) => text(c.tokens)).join('\u0002'));
			if (rows.length) out.push({ rows, key: `\u0004${keys.join('\u0003')}`, bag: reader.bag(keys.join('\u0003')), table: true, name: rows.length > 1 ? keys[0] : undefined });
		} else if (block.kind === 'paragraph' && block.role !== 'contents') {
			const tokens = reader.tokens(block.inlines);
			const key = text(tokens);
			if (key) out.push({ paragraph: block, tokens, key, bag: reader.bag(key) });
		}
	}
	return out;
}

const isTable = (unit: AnyUnit): unit is TableUnit => 'rows' in unit;
const widthOf = (table: TableUnit) => table.rows.reduce((most, row) => Math.max(most, row.length), 0);

/** Takes a table that went and one that came in the same place as one that changed, when they have something in common. */
function pairTables(pairs: Pair[], left: readonly AnyUnit[], right: readonly AnyUnit[]): Pair[] {
	const out: Pair[] = [];
	const shared = (a: Uint32Array, b: Uint32Array) => {
		const words = new Set(a);
		return b.filter((word) => words.has(word)).length / Math.max(1, Math.min(a.length, b.length));
	};
	const alike = (a: TableUnit, b: AnyUnit) => isTable(b) && (widthOf(a) === widthOf(b) || shared(a.bag, b.bag) > 0.2);
	for (let i = 0; i < pairs.length; ) {
		let end = i;
		while (end < pairs.length && (pairs[end]![0] === null || pairs[end]![1] === null)) end++;
		const loose = pairs.slice(i, end);
		const gone = loose.flatMap(([a]) => (a === null ? [] : [a]));
		const came = loose.flatMap(([, b]) => (b === null ? [] : [b]));
		// Both lists are only ever cut into pieces, so that nothing can get lost and the order of each stays as it is.
		let [k, n] = [0, 0];
		const alone = (a: number, b: number) => {
			while (k < a) out.push([gone[k++]!, null]);
			while (n < b) out.push([null, came[n++]!]);
		};
		for (const [a, index] of gone.entries()) {
			const table = left[index]!;
			const b = isTable(table) ? came.findIndex((other, at) => at >= n && alike(table, right[other]!)) : -1;
			if (b < 0) continue;
			alone(a, b);
			out.push([gone[k++]!, came[n++]!]);
		}
		alone(gone.length, came.length);
		if (end < pairs.length) out.push(pairs[end++]!);
		i = end;
	}
	return out;
}

function compareTables(a: TableUnit, b: TableUnit, reader: Reader, first: WordDocument, second: WordDocument): ComparedTable {
	const rowUnit = (row: CellUnit[]): Unit => {
		const texts = row.map(({ tokens }) => tokens.map((token) => token.key).join(''));
		const key = texts.join('\u0002');
		return { key, bag: reader.bag(key), name: texts[0] };
	};
	const columnUnits = (table: TableUnit) => Array.from({ length: widthOf(table) }, (_, i) => rowUnit(table.rows.map((row) => row[i] ?? { tokens: [], paragraphs: [], inlines: [] })));
	// The same number of columns are taken as the same columns.
	const columns: Pair[] = widthOf(a) === widthOf(b) ? Array.from({ length: widthOf(a) }, (_, i) => [i, i]) : removedFirst(align(columnUnits(a), columnUnits(b)));
	const rows = removedFirst(align(a.rows.map(rowUnit), b.rows.map(rowUnit))).map(([i, j]) => {
		const cells = columns.map(([x, y]): ComparedCell => {
			const [from, to] = [i === null || x === null ? undefined : a.rows[i]![x], j === null || y === null ? undefined : b.rows[j]![y]];
			if (j === null || y === null) return { status: 'removed', pieces: whole(from?.tokens ?? [], 'removed'), formats: [] };
			if (i === null || x === null) return { status: 'added', pieces: whole(to?.tokens ?? [], 'added'), formats: newLinks(to?.tokens ?? [], to?.inlines ?? []) };
			const { pieces, shared, fresh } = wordChanges(from?.tokens ?? [], to?.tokens ?? []);
			const formats = [...(from && to ? [...lookChanges(from.look, to.look), ...formatChanges(from, to, shared, first, second)] : []), ...newLinks(fresh, to?.inlines ?? [])];
			return { status: statusOf(pieces, formats), pieces, formats };
		});
		const status: Status = j === null ? 'removed' : i === null ? 'added' : cells.some((cell) => cell.status !== 'same' && cell.status !== 'format') ? 'changed' : cells.some((cell) => cell.status === 'format') ? 'format' : 'same';
		return { status, cells };
	});
	return { kind: 'table', status: rows.every(({ status }) => status === 'same') ? 'same' : rows.every(({ status }) => status === 'same' || status === 'format') ? 'format' : 'changed', rows };
}

function comparePart(a: readonly Block[], b: readonly Block[], readers: [Reader, Reader], first: WordDocument, second: WordDocument): Compared[] {
	const [left, right] = [units(a, readers[0]), units(b, readers[1])];
	const alone = (unit: AnyUnit, kind: Piece['kind']): Compared => {
		const links = (tokens: Token[], inlines: readonly Inline[]) => (kind === 'added' ? newLinks(tokens, inlines) : []);
		return isTable(unit)
			? { kind: 'table', status: kind, rows: unit.rows.map((row) => ({ status: kind, cells: row.map(({ tokens, inlines }) => ({ status: kind, pieces: whole(tokens, kind), formats: links(tokens, inlines) })) })) }
			: { kind: 'text', status: kind, pieces: whole(unit.tokens, kind), label: unit.paragraph.list?.label ?? '', heading: unit.paragraph.heading, formats: links(unit.tokens, unit.paragraph.inlines) };
	};
	const together = (x: AnyUnit, y: AnyUnit): Compared => {
		if (isTable(x) && isTable(y)) return compareTables(x, y, readers[1], first, second);
		if (isTable(x) || isTable(y)) throw new Error('A table was paired with a paragraph');
		const { paragraph } = y;
		const { pieces, shared, fresh } = x.key === y.key && x.tokens.length === y.tokens.length ? { pieces: whole(y.tokens, 'same'), shared: pairUp(x.tokens, y.tokens), fresh: [] } : wordChanges(x.tokens, y.tokens);
		const words = (p: Paragraph): Words => ({ inlines: p.inlines, paragraphs: [p] });
		const formats = [...formatChanges(words(x.paragraph), words(paragraph), shared, first, second), ...newLinks(fresh, paragraph.inlines)];
		return { kind: 'text', status: statusOf(pieces, formats), pieces, label: paragraph.list?.label ?? '', heading: paragraph.heading, formats };
	};
	const pairs = pairTables(removedFirst(align(left, right)), left, right);
	const gone = new Map<string, number[]>();
	for (const [i, j] of pairs) if (i !== null && j === null && left[i]!.bag.length >= 4) gone.set(left[i]!.key, [...(gone.get(left[i]!.key) ?? []), i]);
	/** Where what was moved here came from, and what was moved away. */
	const origin = new Map<AnyUnit, AnyUnit>();
	const away = new Set<AnyUnit>();
	for (const [i, j] of pairs) {
		if (i !== null || j === null) continue;
		const from = gone.get(right[j]!.key)?.shift();
		if (from === undefined) continue;
		origin.set(right[j]!, left[from]!);
		away.add(left[from]!);
	}
	return pairs.map(([i, j]): Compared => {
		const [x, y] = [i === null ? undefined : left[i]!, j === null ? undefined : right[j]!];
		if (x && y) return together(x, y);
		if (x) return away.has(x) ? { ...alone(x, 'same'), status: 'moved-away' } : alone(x, 'removed');
		const from = origin.get(y!);
		return from ? { ...together(from, y!), status: 'moved-here' } : alone(y!, 'added');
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
		if (block.kind === 'text') {
			count(block.status);
			continue;
		}
		// In a table every row that differs counts, as a paragraph would.
		const moved = block.status === 'moved-here' || block.status === 'moved-away';
		for (const row of block.rows) count(moved ? block.status : row.status);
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
	return { parts, styles: [...styles.values()], counts, embedded: one.files + two.files, first: facts(first), second: facts(second) };
}
