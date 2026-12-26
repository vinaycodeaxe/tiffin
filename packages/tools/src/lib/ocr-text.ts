/** Text read from a picture, in the order somebody reads it. Pure: the engine and the file are elsewhere. */
import { findColumns } from './ocr-columns';
import { at, blocksOf, boxOf, hasText, height, isLone, isOnlyNumber, isSign, isWord, keepWords, linesOf, middle, piecesOf, rowsOf, sizeOf, startsSmall, startsWithNumber, withMissing, type Box, type Piece, type ReadBlock, type ReadLine, type ReadWord, type Row } from './ocr-lines';
import { isNumbered, rightNumbers } from './ocr-numbers';
import { straightened, tiltOf } from './ocr-scan';

export type { ReadBlock, ReadWord } from './ocr-lines';

// ── Cells ──────────────────────────────────────────────────────────────────

/** A cell of a table, or an answer beside others: its lines, and where its text starts, after its number. */
interface Cell {
	lines: Piece[];
	x: number;
}
function cellsOf(row: Row): Cell[] {
	const cells: Cell[] = [];
	for (const [i, piece] of row.entries()) {
		const before = row[i - 1];
		if (before && isOnlyNumber(before) && !startsWithNumber(piece)) Object.assign(cells.at(-1)!, { x: piece.x0 }).lines.push(piece);
		else cells.push({ lines: [piece], x: (startsWithNumber(piece) ? piece.words[1]?.bbox.x0 : undefined) ?? piece.x0 });
	}
	return cells;
}
const isAmount = ({ words }: Piece) => words.every(({ text }) => !/\p{L}/u.test(text));

/** Reads each cell as a whole when its text goes on in the next row. */
function wholeCells(rows: readonly Row[]): Row[] {
	const pieces = rows.flat();
	const size = at(pieces.map(sizeOf), 0.5) ?? 0;
	const step = at(rows.slice(1).map((row, i) => height([row[0]!]) - height([rows[i]![0]!])).filter((step) => step > size), 0.1) ?? 0;
	/** The cells that this row goes on in. */
	const cellsAbove = (cells: readonly Cell[], row: Row): Cell[] | undefined => {
		let isSure = false;
		const above = row.map((piece) => {
			const starts = (x: number, cell: Cell) => Math.min(Math.abs(x - cell.x), Math.abs(x - cell.lines[0]!.x0)) < size / 2;
			const i = cells.findIndex((cell) => starts(piece.x0, cell));
			const cell = cells[i];
			if (!cell || startsWithNumber(piece)) return undefined;
			const last = cell.lines.at(-1)!;
			const beside = cells[i + 1]?.lines[0];
			const next = beside?.x0 ?? Infinity;
			// A question can run on below its marks at the right edge.
			const isBeside = piece.x1 > next && !(isLone(beside!) && i === cells.length - 2);
			const down = height([piece]) - height([last]);
			if (isBeside || down <= 0 || down > 1.3 * step || down > 2.2 * Math.max(size, sizeOf(last))) return undefined;
			// Would its first word still have fitted above? Then it was started on purpose. Nor do amounts go on.
			const edge = Math.min(next - size, Math.max(...pieces.filter(({ x0 }) => starts(x0, cell)).map(({ x1 }) => x1)));
			const { text, bbox } = piece.words.find(isWord)!;
			if (last.x1 + size + bbox.x1 - bbox.x0 < edge || (isAmount(piece) && isAmount(last))) return undefined;
			// A new row of answers would have its letters, and a new row of a table something in its first column.
			const isBelowNumber = startsWithNumber(cell.lines[0]!) && (i > 0 || row.length > 1 || cell.x - cell.lines[0]!.x0 > size / 2);
			isSure ||= (startsSmall(text) && !startsSmall(cell.lines[0]!.words[0]!.text)) || isBelowNumber || (i > 0 && row.length <= cells.length / 3);
			return cell;
		});
		return isSure && new Set(above).size === row.length && above.every((cell) => cell) ? (above as Cell[]) : undefined;
	};
	const result: Cell[][] = [];
	for (const row of rows) {
		const cells = result.at(-1);
		const text = row.filter((piece) => piece.words.some(isWord));
		const above = cells && cells.length > 1 && text.length ? cellsAbove(cells, text) : undefined;
		if (above) for (const [i, piece] of text.entries()) above[i]!.lines.push(piece);
		else result.push(cellsOf(row));
	}
	return result.map((cells) => cells.flatMap(({ lines }) => lines));
}

/** Puts misread numbers right, in the order they are read. */
function withRightNumbers(rows: readonly Row[]): Row[] {
	const numbers = rows.flat().flatMap(({ words }) => words.filter(({ text }, i) => (!i || /^\(?[\w@¢©€®]{1,4}\)/.test(text)) && isNumbered(text)));
	const right = rightNumbers(numbers.map(({ text }) => text));
	const texts = new Map(numbers.map((word, i) => [word, right[i]!]));
	return rows.map((row) => row.map((piece) => ({ ...piece, words: piece.words.map((word) => ({ ...word, text: texts.get(word) ?? word.text })) })));
}

// ── The page ───────────────────────────────────────────────────────────────

export interface Reading {
	confidence: number;
	blocks: ReadBlock[] | null;
}
export interface ReadPage extends Reading {
	text: string;
	blocks: ReadBlock[];
}
/** Reads the page, or only an area of it, in one of the engine's page modes. */
export type Read = (mode: '4' | '6', area?: Box) => Promise<Reading>;

/** Around an area, in pixels: letters need some room. */
const MARGIN = 5;

/**
 * A page in the order somebody reads it, with everything that is on it. Read as one block (mode 6), tables with borders get
 * lost, and read as one column (4), the numbers of a list do. So the page is read both ways, unless the first one is known to
 * have it all. Which words make a line, and which columns there are, is told from where they stand, as the engine often cuts
 * a page into parts and mixes them up. Columns are then read again one by one: across them, lines that aren't level run into
 * each other.
 */
export async function readPage(read: Read, hasAll?: (words: ReadWord[]) => boolean): Promise<ReadPage> {
	const plain = await read('6');
	const isDone = !!hasAll?.(linesOf(plain.blocks ?? []).flatMap(({ words }) => words));
	const page = isDone ? plain : await read('4');
	const all = [...(page.blocks ?? []), ...(plain.blocks ?? [])];
	const tilt = tiltOf(all);
	const edge = Math.max(...linesOf(all).map(({ bbox }) => bbox.x1));
	/** The rectangle on the page that such an area is in. */
	const onPage = ({ x0, y0, x1, y1 }: Box): Box => {
		const [xs, ys] = [[tilt * y0, tilt * y1], [tilt * x0, tilt * Math.min(x1, edge)]];
		return { x0: x0 && x0 - Math.max(...xs), x1: x1 - Math.min(...xs), y0: y0 + Math.min(...ys), y1: y1 + Math.max(...ys) };
	};
	/** `isRead`: these pieces are as they should be. Else they are what the whole page's reading has in this area. */
	const inOrder = async (pieces: Piece[], area: Box, isRead: boolean, deep = 0): Promise<Row[]> => {
		const rows = rowsOf(pieces);
		const columns = deep < 5 ? findColumns(rows) : undefined;
		if (columns) {
			const { x, from, to } = columns;
			const [above, inside, below] = [rows.slice(0, from).flat(), rows.slice(from, to).flat(), rows.slice(to).flat()];
			const { y0, y1 } = boxOf(inside);
			const isLeft = (piece: Piece) => middle(piece.x0, piece.x1) < x;
			return [
				...(await inOrder(above, { ...area, y1: y0 }, isRead, deep)),
				...(await inOrder(inside.filter(isLeft), { ...area, x1: x, y0, y1 }, isDone, deep + 1)),
				...(await inOrder(inside.filter((piece) => !isLeft(piece)), { ...area, x0: x, y0, y1 }, isDone, deep + 1)),
				...(await inOrder(below, { ...area, y0: y1 }, isRead, deep))
			];
		}
		if (isRead || !pieces.length) return wholeCells(rows);
		const { blocks } = await read('6', onPage({ ...area, y0: area.y0 - MARGIN, y1: area.y1 + MARGIN }));
		// What's around it can reach into the area.
		const again = keepWords(piecesOf(straightened(blocks ?? [], tilt)), ({ bbox }) => height([bbox]) > area.y0 && height([bbox]) < area.y1 && middle(bbox.x0, bbox.x1) > area.x0 && middle(bbox.x0, bbox.x1) < area.x1);
		return again.length ? inOrder(withMissing(again, pieces), area, true, deep + 1) : wholeCells(rows);
	};
	const [own, more] = [page, plain].map(({ blocks }) => piecesOf(straightened(blocks ?? [], tilt))) as [Piece[], Piece[]];
	const blocks = blocksOf(withRightNumbers(await inOrder(isDone ? own : withMissing(own, more), { x0: 0, y0: 0, x1: Infinity, y1: Infinity }, true)));
	return { confidence: (page.blocks?.length ? page : plain).confidence, blocks, text: linesOf(blocks).map(({ text }) => text).join('\n') };
}

// ── Text ───────────────────────────────────────────────────────────────────

/** Not just specks. */
const isPrinted = ({ text, words }: ReadLine) => hasText(text) || words.some(isSign);
const lineSize = ({ words }: ReadLine) => at(words.map(({ bbox }) => sizeOf(bbox)), 0.5)!;
/** From one line to the next. Both can be more than one on the page: a cell that was put together. */
function down(line: ReadLine, last: ReadLine): number {
	const edgeOf = (line: ReadLine, edge: (...heights: number[]) => number) => {
		const heights = line.words.map(({ bbox }) => height([bbox]));
		const near = heights.filter((one) => Math.abs(one - edge(...heights)) < lineSize(line) / 2);
		return near.reduce((sum, one) => sum + one, 0) / near.length;
	};
	return edgeOf(line, Math.min) - edgeOf(last, Math.max);
}
/** How far it usually is from one line to the next: the value that a share of the others is below. */
const stepOf = (lines: readonly ReadLine[], share: number) => at(lines.slice(1).map((line, i) => down(line, lines[i]!)).filter((step) => step > 0), share) ?? 0;

/** Line by line as on the page, with an empty line where there's more space, or where a new column starts with something new. */
export function readLines(blocks: readonly ReadBlock[]): string {
	const lines = linesOf(blocks).filter(isPrinted);
	const step = stepOf(lines, 0.25);
	return lines.map((line, i) => {
		const space = i ? down(line, lines[i - 1]!) : 0;
		return (space > 1.4 * step || (space < 0 && !startsSmall(line.text)) ? '\n' : '') + line.text;
	}).join('\n');
}

/** Words far apart in one line are cells of a table, or a label and its value. */
const isRow = (line: ReadLine) => line.words.some(({ bbox }, i) => i > 0 && bbox.x0 - line.words[i - 1]!.bbox.x1 > 2 * lineSize(line));
const isItem = (text: string) => /^[•●▪◦*–—-]\s/.test(text) || isNumbered(text);

/**
 * One text for each paragraph. Its lines run on, as they do in a book, unless they were ended on purpose: then the line
 * break stays. That is so in addresses, lists and tables, below a heading, and where the next word would still have fitted.
 */
export function readParagraphs(blocks: readonly ReadBlock[]): string[] {
	const step = stepOf(linesOf(blocks), 0.5);
	return blocks.flatMap((block) =>
		block.paragraphs.flatMap((paragraph) => {
			const lines = paragraph.lines.filter(isPrinted);
			if (!lines.length) return [];
			const edge = Math.max(...lines.map((line) => line.bbox.x1));
			const flows = lines.reduce((n, line) => n + line.words.length, 0) / lines.length >= 4;
			let text = '';
			for (const [i, line] of lines.entries()) {
				const next = line.text.trim().replace(/\s+/g, ' ');
				const last = lines[i - 1];
				if (!last) {
					text = next;
					continue;
				}
				const size = lineSize(line);
				const { x0, x1 } = line.words[0]!.bbox;
				const goesOn = /^\p{Ll}/u.test(next) && last.words.length > 3 && !isRow(line) && !isItem(next);
				// With a space, and as much again for what the engine measures wrong.
				const fits = last.bbox.x1 + size / 2 + x1 - x0 < edge;
				const [left, right] = [line.bbox.x0 - last.bbox.x0, line.bbox.x1 - last.bbox.x1];
				const isCentred = Math.abs(left) > size && Math.abs(left + right) < size;
				const ended = fits || isCentred || down(line, last) > 1.25 * step || (!goesOn && (!flows || isRow(last) || isRow(line) || isItem(next)));
				// A word split at the end of a line becomes whole again.
				if (!ended && /\p{L}-$/u.test(text) && /^\p{Ll}/u.test(next)) text = text.slice(0, -1) + next;
				else text += (ended ? '\n' : ' ') + next;
			}
			return [text];
		})
	);
}
