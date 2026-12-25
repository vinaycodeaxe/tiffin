/** Flashcards from typed text or a table, and double-sided sheets whose backs line up with their fronts. */
import { extOf, phrase, ToolError, type TFile } from '@tiffin/core';
import Papa from 'papaparse';
import { readListFile, rowReader, rowsText } from './list-table';
import { fitText, line, textLines, type Label, type PageArt, type PathStep } from './page-art';
import { MM } from './pdf-crop';
import type { PdfTextFonts } from './pdf-text';
import { pageSize, type Paper } from './print';
import { maxCards, maxCardSide } from './print-limits';
import { safeCell } from './formula-guard';

export interface Card {
	front: string;
	back: string;
	known: boolean;
}

type Mark = '\t' | ',' | ';' | '|' | '-' | '=' | ':';
export type CardSeparator = 'auto' | Mark;

const clean = (text: string) => text.normalize('NFC').replace(/\r\n?/g, '\n').replace(/[^\S\n]+/g, ' ').trim();
export const cardKey = (card: Pick<Card, 'front' | 'back'>) => `${card.front}\0${card.back}`;

/** What may stand between the two sides, most telling first: a comma can also be part of an answer. */
const MARKS: [Mark, RegExp][] = [
	['\t', /\t/], ['|', /\|/], ['=', /\s*=\s*/], ['-', /\s[-–—]\s/], [';', /;/], [',', /,/], [':', /:\s/]
];

export function guessSeparator(text: string): Mark {
	const lines = text.split('\n').filter((l) => l.trim());
	const uses = MARKS.map(([mark, pattern]) => ({ mark, count: lines.filter((l) => pattern.test(l)).length }));
	// Half-typed lines have no separator yet, so without a clear choice take the one used most.
	const best = uses.find((u) => u.count && u.count >= lines.length * 0.6) ?? uses.reduce((a, b) => (b.count > a.count ? b : a));
	return best.mark;
}

function checkCards(cards: Card[]): Card[] {
	if (cards.length > maxCards) throw new ToolError(phrase('Use up to {most} cards in one deck. This has {count}.', { most: maxCards, count: cards.length }));
	const long = cards.findIndex((c) => Math.max(c.front.length, c.back.length) > maxCardSide);
	if (long >= 0) throw new ToolError(phrase('Card {index} is longer than {most} characters on one side. Split it into two cards.', { index: long + 1, most: maxCardSide }));
	return cards;
}

/** A line's two sides, or all of it where this mark isn't in it. */
function part(line: string, mark: Mark): string[] {
	const found = MARKS.find(([m]) => m === mark)![1].exec(line);
	return found ? [line.slice(0, found.index), line.slice(found.index + found[0].length)] : [line];
}

/** What Word puts before the tab in a list. */
const LISTED = /^\s*(?:\(?\d{1,3}[.)]|[•·▪◦‣*–-])\s*$/;

/** One card per line. Lines without both sides are counted, not guessed at. */
export function readCards(input: string, separator: CardSeparator): { cards: Card[]; incomplete: string[] } {
	const text = input.replace(/^\ufeff/, '').replace(/\r\n?/g, '\n');
	const chosen = separator === 'auto' ? guessSeparator(text) : separator;
	const readers = { '\t': rowReader('\t'), ',': rowReader(','), ';': rowReader(';'), '|': rowReader('|') };
	const incomplete: string[] = [];
	const cards: Card[] = [];
	for (let at = 0; at < text.length; ) {
		// Saved decks and tables are shown with tabs, which nobody can type here. So a tab always parts the two sides, whatever
		// else is in them, and the mark is for lines added by hand. In a deck, each of those may have its own.
		const row = readers['\t'](text, at);
		const filled = row.cells.filter((cell) => cell.trim());
		const mark = chosen === '\t' && row.cells.length < 2 ? guessSeparator(row.cells[0]!) : chosen;
		const dashed = mark === '-' || mark === '=' || mark === ':';
		const listed = mark !== '\t' && filled.length > 1 && LISTED.test(filled[0]!) ? filled.slice(1).join(' ') : '';
		const inside = listed && (dashed ? part(listed, mark) : readers[mark as ','](listed, 0).cells);
		const tabbed = inside.length < 2 && (mark === '\t' || filled.length > 1);
		const { cells, next } = tabbed ? row
			: inside.length > 1 ? { cells: inside as string[], next: row.next }
			: dashed ? { cells: part(filled[0] ?? '', mark), next: row.next } : readers[mark](text, at);
		// Someone typing "cat, small, furry" means everything after the first comma.
		const [front = '', ...rest] = cells;
		const card = { front: clean(front), back: clean(rest.map((cell) => cell.trim()).filter(Boolean).join(tabbed ? ' ' : `${mark} `)), known: false };
		if (card.front && card.back) cards.push(card);
		else if (card.front || card.back) incomplete.push((card.front || card.back).slice(0, 60));
		at = next;
	}
	return { cards: checkCards(cards), incomplete };
}

const FRONT = /^(front|question|term|word|prompt|side 1|प्रश्न|शब्द)$/i;
const BACK = /^(back|answer|definition|meaning|translation|side 2|उत्तर|अर्थ)$/i;
const KNOWN = /^known$/i;
// An apostrophe keeps a spreadsheet from running a card like "=SUM" as a formula. Cards that already start
// with one get another, so taking one away always gives back the card as it was.
const guard = (text: string) => (/^'+[=+\-@]/.test(text) ? `'${text}` : safeCell(text));
const unguard = (cell: string) => (/^'+[=+\-@]/.test(cell) ? cell.slice(1) : cell);

export interface CardTable {
	rows: string[][];
	front: number;
	back: number;
	/** The first row names the columns. */
	headed: boolean;
}

export interface FoundCards {
	cards: Card[];
	/** The cards as lines. Rows with only one side are in their places, so they can be completed there. */
	text: string;
	separator: CardSeparator;
	table?: CardTable;
}

/** Cards from a table's rows. A first row that names the sides is used as headings, unless `headings` says otherwise. */
export function cardsFromRows(rows: string[][], front?: number, back?: number, headings?: boolean): FoundCards & { table: CardTable } {
	const head = rows[0] ?? [];
	const named = { front: head.findIndex((c) => FRONT.test(c)), back: head.findIndex((c) => BACK.test(c)), known: head.findIndex((c) => KNOWN.test(c)) };
	const both = named.front >= 0 && named.back >= 0;
	const headed = headings ?? both;
	const f = front ?? (both ? named.front : 0);
	const b = back ?? (both ? named.back : 1);
	const body = headed ? rows.slice(1) : rows;
	// Only our own export has a Known column, and only its cells carry the extra apostrophe.
	const own = headed && named.known >= 0;
	const cell = (text = '') => clean(own ? unguard(text) : text);
	const all = body.map((row) => ({ front: cell(row[f]), back: cell(row[b]), known: own && /^(yes|true|1)$/i.test(row[named.known] ?? '') }));
	return {
		cards: checkCards(all.filter((c) => c.front && c.back)), text: cardsText(all.filter((c) => c.front || c.back)), separator: '\t',
		table: { rows, front: f, back: b, headed }
	};
}

/** A file's cards. Only CSV and TSV files promise columns: in a text file with “dog - chien, toutou” the comma is part of the answer. */
export async function readCardFile(file: TFile): Promise<FoundCards> {
	const columns = /^[ct]sv$/.test(extOf(file.name)) || file.type === 'text/csv';
	// Our own export is CSV to the letter, so any card comes back as it was.
	const own = /^\ufeff?Front[,;\t]Back[,;\t]Known\s/.test(await file.blob.slice(0, 40).text());
	let rows = await readListFile(file, columns ? 'auto' : 'line', maxCards, own ? 'csv' : undefined);
	if (!columns && rows[0]!.length === 1 && rows[0]![0]!.includes('\t')) rows = await readListFile(file, '\t', maxCards);
	if (rows[0]!.length > 1) return cardsFromRows(rows);
	// A single column holds lines like the typed ones, so they're read the same way.
	const { text } = rowsText(rows);
	return { cards: readCards(text, 'auto').cards, text, separator: 'auto' };
}

export const cardsText = (cards: Card[]) => Papa.unparse(cards.map((c) => [c.front, c.back]), { delimiter: '\t', newline: '\n' });

/** A CSV that opens in a spreadsheet and comes back here with the same cards sorted the same way. */
export function cardsCsv(cards: Card[]): string {
	return Papa.unparse({ fields: ['Front', 'Back', 'Known'], data: cards.map((c) => [guard(c.front), guard(c.back), c.known ? 'yes' : 'no']) }, { newline: '\r\n' }) + '\r\n';
}

export const cardGrids = [
	{ columns: 1, rows: 2 }, { columns: 2, rows: 2 }, { columns: 2, rows: 3 }, { columns: 2, rows: 4 },
	{ columns: 2, rows: 5 }, { columns: 3, rows: 4 }, { columns: 3, rows: 6 }
];

export interface CardStyle {
	paper: Paper;
	landscape: boolean;
	columns: number;
	rows: number;
	/** The edge the printer turns each sheet on. */
	flip: 'long' | 'short';
	/** Cut lines, on the fronts only. A slightly shifted back would show a second set beside them. */
	lines: boolean;
}

const MARGIN = 8;
const INSET = 5;
const LEADING = 1.25;

export function cardSize({ paper, landscape, columns, rows }: Pick<CardStyle, 'paper' | 'landscape' | 'columns' | 'rows'>) {
	const { w, h } = pageSize(paper, landscape);
	return { width: (w - 2 * MARGIN) / columns, height: (h - 2 * MARGIN) / rows };
}

/** Pages in printing order, each sheet's front followed by its back, and the cards too long to print. */
export function cardPages(cards: Pick<Card, 'front' | 'back'>[], style: CardStyle, fonts: PdfTextFonts): { pages: PageArt[]; long: number[] } {
	const { columns, rows, landscape } = style;
	const page = pageSize(style.paper, landscape);
	const { width, height } = cardSize(style);
	const each = columns * rows;
	const most = Math.min(40, height * 0.55);
	const long = new Set<number>();
	const pages: PageArt[] = [];

	const side = (text: string, column: number, row: number, index: number): Label[] => {
		const fitted = fitText(fonts, text, { width: width - 2 * INSET, height: height - 2 * INSET, size: most, min: 7, leading: LEADING });
		if (!fitted.fits) long.add(index);
		const line1 = (fitted.size * LEADING) / MM;
		const middle = MARGIN + (row + 0.5) * height;
		const y = middle - (fitted.lines.length * line1) / 2 + line1 / 2 + (fitted.size * 0.34) / MM;
		return textLines(fonts, fitted, { x: MARGIN + (column + 0.5) * width, y, align: 'center' }, LEADING);
	};
	for (let from = 0; from < cards.length; from += each) {
		const sheet = cards.slice(from, from + each);
		const place = (i: number) => ({ row: Math.floor(i / columns), column: i % columns });
		const cuts: PathStep[] = [];
		const used = Math.ceil(sheet.length / columns);
		const across = Math.min(columns, sheet.length);
		for (let r = 0; r <= used; r++) cuts.push(...line(MARGIN, MARGIN + r * height, MARGIN + across * width, MARGIN + r * height));
		for (let c = 0; c <= across; c++) cuts.push(...line(MARGIN + c * width, MARGIN, MARGIN + c * width, MARGIN + used * height));
		pages.push({
			width: page.w, height: page.h,
			shapes: style.lines ? [{ path: cuts, stroke: '#8b919c', width: 0.2, dash: [2, 1.5] }] : [],
			labels: sheet.flatMap((card, i) => side(card.front, place(i).column, place(i).row, from + i))
		});
		pages.push({
			width: page.w, height: page.h, shapes: [],
			// Turning a sheet over like a page swaps left and right, so the first card's back goes last in its row.
			labels: sheet.flatMap((card, i) => side(card.back, columns - 1 - place(i).column, place(i).row, from + i)),
			// Turned on the other edge it would come out upside down, unless it's printed that way.
			turned: landscape !== (style.flip === 'short')
		});
	}
	return { pages, long: [...long].sort((a, b) => a - b) };
}
