/** Rows of a table with more than one line, told by the space between them. Pure. */
import { at, boxOf, height, isSure, isWord, middle, sizeOf, startsWithNumber, type Box, type Piece, type ReadWord, type Row } from './ocr-lines';

/** Lines of text below each other. */
interface Cell extends Box {
	lines: Piece[];
}
/** From one line to the next one below it. */
interface Step {
	upper: Piece;
	lower: Piece;
	step: number;
}

/** Where the line is that it stands on: nothing hangs below that but the tails of some letters. */
function baseOf({ words, line }: Piece, size: number): number {
	const baseIn = (words: readonly ReadWord[]) => {
		// What was read together with a border is much taller.
		const level = words.filter((word) => isWord(word) && sizeOf(word.bbox) < 1.4 * size);
		const flat = level.filter(({ text }) => /^[A-IK-PR-Za-ehik-or-xz\d.:?!'’-]+$/.test(text));
		return at(flat.length ? flat.map(({ bbox }) => bbox.y1) : level.map(({ bbox }) => bbox.y1 - 0.22 * sizeOf(bbox)), 0.5);
	};
	const { y0, y1 } = words.find(isWord)!.bbox;
	const beside = baseIn(line.words);
	return baseIn(words) ?? (beside && beside > y0 && beside <= y1 ? beside : y0 + size);
}
const widthOf = ({ x0, x1 }: Box) => x1 - x0;
const isInColumn = (a: Box, b: Box) => Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0) > Math.min(widthOf(a), widthOf(b)) / 2;
const isAmount = ({ words }: Piece) => words.every(({ text }) => !/\p{L}/u.test(text));
/** Lines of a text, and not a few words. */
const isProse = ({ lines }: Cell) => lines.reduce((sum, { words }) => sum + words.length, 0) > 4 * lines.length;
/** One cell of each column. */
const isRow = (band: readonly Cell[]) =>
	band.length > 1 && band.every((cell, i) => (!i || cell.x0 > band[i - 1]!.x1) && cell.lines.every((line, n) => !n || line.y0 > cell.lines[n - 1]!.y0 + sizeOf(line) / 2));

function stepsIn(pieces: readonly Piece[], size: number): Step[] {
	const placed = pieces.map((piece) => ({ piece, base: baseOf(piece, size) })).sort((a, b) => a.base - b.base);
	return placed.flatMap((upper, i): Step[] => {
		const lower = placed.slice(i + 1).find(({ piece, base }) => base - upper.base > size && isInColumn(piece, upper.piece));
		return lower ? [{ upper: upper.piece, lower: lower.piece, step: lower.base - upper.base }] : [];
	}).sort((a, b) => a.step - b.step);
}

/** What stands side by side, when these lines are one cell with the ones below them. */
function bandsWith(pieces: readonly Piece[], steps: readonly Step[]): Cell[][] {
	const cellOf = new Map(pieces.map((piece) => [piece, [piece]]));
	for (const { upper, lower } of steps) {
		const [a, b] = [cellOf.get(upper)!, cellOf.get(lower)!];
		if (a === b) continue;
		a.push(...b);
		for (const piece of b) cellOf.set(piece, a);
	}
	const cells = [...new Set(cellOf.values())].map((lines): Cell => ({ lines: lines.sort((a, b) => a.y0 - b.y0), ...boxOf(lines) })).sort((a, b) => a.y0 - b.y0);
	const bands: Cell[][] = [];
	let edge = -Infinity;
	for (const cell of cells) {
		// Tails and dots can reach a little further.
		if (cell.y0 > edge - sizeOf(cell.lines[0]!) / 4) bands.push([]);
		bands.at(-1)!.push(cell);
		edge = Math.max(edge, cell.y1);
	}
	return bands.map((band) => band.sort((a, b) => a.x0 - b.x0));
}

/** The rows of a table that have more than one line. */
function rowsWithLines(bands: readonly Cell[][]): Cell[][] {
	const isLike = (a: readonly Cell[], b: readonly Cell[] | undefined) => !!b && isRow(b) && a.filter((cell) => b.some((other) => isInColumn(cell, other))).length > 1;
	const rows = bands.filter((band, i) => isRow(band) && (isLike(band, bands[i - 1]) || isLike(band, bands[i + 1])));
	const several = rows.filter((row) => row.some(({ lines }) => lines.length > 1) && !row.every(isProse));
	// In most of them some cells have one line only. And no cell goes on with a number, or with an amount below an amount.
	const isTable = several.filter((row) => row.some(({ lines }) => lines.length === 1)).length >= 0.75 * several.length;
	const goesOn = several.flat().flatMap(({ lines }) => lines.slice(1).map((line, i) => !startsWithNumber(line) && !(isAmount(line) && isAmount(lines[i]!))));
	return isTable && goesOn.filter((one) => one).length >= 0.9 * goesOn.length ? several : [];
}

/**
 * Puts the lines of a table's row together, cell by cell, when its rows are clearly further apart than the lines inside its
 * cells. Else they stay as they are.
 */
export function withWholeRows(rows: readonly Row[]): { rows: Row[]; whole: Set<Row> } {
	const whole = new Set<Row>();
	// Borders and specks can look like short words.
	const pieces = rows.flat().filter(({ words }) => words.some((word) => isWord(word) && isSure(word)));
	const size = at(pieces.map(sizeOf), 0.5) ?? 0;
	const steps = stepsIn(pieces, size);
	let found: Cell[][] = [];
	for (let i = 1; i < steps.length && steps[i - 1]!.step < 3 * size; i++) {
		if (steps[i]!.step < 1.1 * steps[i - 1]!.step) continue;
		const more = rowsWithLines(bandsWith(pieces, steps.slice(0, i)));
		if (more.flat().length > found.flat().length) found = more;
	}
	if (!found.length) return { rows: [...rows], whole };
	const taken = new Set(found.flatMap((cells) => cells.flatMap(({ lines }) => lines)));
	const joined = found.map((cells) => {
		const { y0, y1 } = boxOf(cells);
		// What isn't sure stays beside what it is next to.
		const others = rows.flat().filter((piece) => !pieces.includes(piece) && !taken.has(piece) && middle(piece.y0, piece.y1) > y0 && middle(piece.y0, piece.y1) < y1);
		for (const piece of others) taken.add(piece);
		const row = [...cells.map(({ lines, x0 }) => ({ x0, lines })), ...others.map((piece) => ({ x0: piece.x0, lines: [piece] }))].sort((a, b) => a.x0 - b.x0).flatMap(({ lines }) => lines);
		whole.add(row);
		return row;
	});
	const others = rows.map((row) => row.filter((piece) => !taken.has(piece))).filter((row) => row.length);
	return { rows: [...joined, ...others].sort((a, b) => height(a) - height(b)), whole };
}
