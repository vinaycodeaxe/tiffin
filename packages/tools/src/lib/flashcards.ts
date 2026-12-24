/** Flashcards from typed text or a table, and double-sided sheets whose backs line up with their fronts. */
import { Duplex } from '@cantoo/pdf-lib';
import { phrase, ToolError } from '@tiffin/core';
import Papa from 'papaparse';
import { addSheet, drawArt, fitText, line, printDocument, requireGlyphs, textLines, type Label, type PageArt, type PathStep } from './page-art';
import { savePdf } from './pdf';
import { MM } from './pdf-crop';
import { pdfTextFonts, type AssetContext, type PdfTextFonts } from './pdf-text';
import { pageSize, type Paper } from './print';
import { safeCell } from './table';

export const MAX_CARDS = 500;
export const MAX_SIDE = 500;

export interface Card {
	front: string;
	back: string;
	known: boolean;
}

export type CardSeparator = 'auto' | '\t' | ',' | ';' | '|' | '-' | '=' | ':';

const clean = (text: string) => text.normalize('NFC').replace(/\r\n?/g, '\n').replace(/[^\S\n]+/g, ' ').trim();
export const cardKey = (card: Pick<Card, 'front' | 'back'>) => `${card.front}\0${card.back}`;

/** What may stand between the two sides, most telling first: a comma can also be part of an answer. */
const MARKS: [Exclude<CardSeparator, 'auto'>, RegExp][] = [
	['\t', /\t/], ['|', /\|/], ['=', /\s*=\s*/], ['-', /\s[-–—]\s/], [';', /;/], [',', /,/], [':', /:\s/]
];

export function guessSeparator(text: string): Exclude<CardSeparator, 'auto'> {
	const lines = text.split('\n').filter((l) => l.trim());
	const uses = MARKS.map(([mark, pattern]) => ({ mark, count: lines.filter((l) => pattern.test(l)).length }));
	// Half-typed lines have no separator yet, so without a clear choice take the one used most.
	const best = uses.find((u) => u.count && u.count >= lines.length * 0.6) ?? uses.reduce((a, b) => (b.count > a.count ? b : a));
	return best.mark;
}

function checkCards(cards: Card[]): Card[] {
	if (cards.length > MAX_CARDS) throw new ToolError(phrase('Use up to {most} cards in one deck. This has {count}.', { most: MAX_CARDS, count: cards.length }));
	const long = cards.findIndex((c) => Math.max(c.front.length, c.back.length) > MAX_SIDE);
	if (long >= 0) throw new ToolError(phrase('Card {index} is longer than {most} characters on one side. Split it into two cards.', { index: long + 1, most: MAX_SIDE }));
	return cards;
}

/** One card per line. Lines without both sides are counted, not guessed at. */
export function readCards(input: string, separator: CardSeparator): { cards: Card[]; incomplete: string[] } {
	const text = input.replace(/^\ufeff/, '').replace(/\r\n?/g, '\n');
	const mark = separator === 'auto' ? guessSeparator(text) : separator;
	const incomplete: string[] = [];
	const cards: Card[] = [];
	const add = (front: string, back: string) => {
		const card = { front: clean(front), back: clean(back), known: false };
		if (card.front && card.back) cards.push(card);
		else if (card.front || card.back) incomplete.push((card.front || card.back).slice(0, 60));
	};
	if (mark === '-' || mark === '=' || mark === ':') {
		const pattern = MARKS.find(([m]) => m === mark)![1];
		for (const l of text.split('\n')) {
			const found = pattern.exec(l);
			add(found ? l.slice(0, found.index) : l, found ? l.slice(found.index + found[0].length) : '');
		}
	} else {
		const { data } = Papa.parse<string[]>(text, { delimiter: mark, skipEmptyLines: 'greedy' });
		// Someone typing "cat, small, furry" means everything after the first comma.
		for (const [front = '', ...rest] of data) add(front, rest.map((cell) => cell.trim()).filter(Boolean).join(mark === '\t' ? ' ' : `${mark} `));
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

/** Cards from a table's rows. A first row that names the sides is used as headings. */
export function cardsFromRows(rows: string[][], front?: number, back?: number): { cards: Card[]; headed: boolean; front: number; back: number; incomplete: number } {
	const head = rows[0] ?? [];
	const named = { front: head.findIndex((c) => FRONT.test(c)), back: head.findIndex((c) => BACK.test(c)), known: head.findIndex((c) => KNOWN.test(c)) };
	const headed = named.front >= 0 && named.back >= 0;
	const f = front ?? (headed ? named.front : 0);
	const b = back ?? (headed ? named.back : 1);
	const body = headed ? rows.slice(1) : rows;
	// Only our own export has a Known column, and only its cells carry the extra apostrophe.
	const own = headed && named.known >= 0;
	const cell = (text = '') => clean(own ? unguard(text) : text);
	const cards = body.map((row) => ({ front: cell(row[f]), back: cell(row[b]), known: own && /^(yes|true|1)$/i.test(row[named.known] ?? '') }));
	const whole = cards.filter((c) => c.front && c.back);
	return { cards: checkCards(whole), headed, front: f, back: b, incomplete: cards.length - whole.length };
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
	const most = Math.min(30, height * 0.42);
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

export async function cardsPdf(cards: Card[], style: CardStyle, assets: AssetContext): Promise<Uint8Array> {
	if (!cards.length) throw new ToolError('Add at least one card with both sides.');
	const doc = await printDocument('Flashcards');
	doc.catalog.getOrCreateViewerPreferences().setDuplex(style.flip === 'long' ? Duplex.DuplexFlipLongEdge : Duplex.DuplexFlipShortEdge);
	const texts = cards.flatMap((c) => [c.front, c.back]);
	const fonts = await pdfTextFonts(doc, assets, texts);
	requireGlyphs(fonts, texts.map((t) => t.replace(/\n/g, ' ')));
	const { pages, long } = cardPages(cards, style, fonts);
	if (long.length) throw new ToolError(
		phrase('Too much text for this card size on card {cards}.', { cards: long.slice(0, 8).map((i) => i + 1).join(', ') + (long.length > 8 ? '…' : '') }),
		'Print fewer cards on each sheet, or shorten the text.'
	);
	for (const art of pages) drawArt(addSheet(doc, art), art, fonts);
	return savePdf(doc);
}
