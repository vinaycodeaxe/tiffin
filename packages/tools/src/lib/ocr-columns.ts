/** Finds columns on a page: text side by side that is read from top to bottom, one after the other. */
import { boxOf, height, at, isLone, isOnlyNumber, isWord, middle, partsOf, rowsOf, sizeOf, startsSmall, startsWithNumber, type Box, type Piece, type Row } from './ocr-lines';
import { digitsOf, inTurn, isNumbered } from './ocr-numbers';
import { withWholeRows } from './ocr-tables';

export interface Columns {
	/** Where to cut between them. */
	x: number;
	/** The first of their rows, and the one after the last. */
	from: number;
	to: number;
}
interface Found extends Columns {
	isColumns: boolean;
	/** A text beside a table. */
	isBeside: boolean;
	/** How much better the numbers follow each other when the columns are read one after the other. */
	turns: number;
	/** How many of their lines are beside each other, and how far they are apart. */
	shared: number;
	gap: number;
	/** How much more speaks for columns than for a table. */
	clear: number;
}
/** What a cut leaves on both sides of a row. */
interface Split {
	left: Row;
	right: Row;
	/** Whether it's a row of a table, with all lines of its cells. */
	isWhole: boolean;
}

/**
 * Columns, labels with their values, and rows of a table look alike. Numbers tell: 1 2 3 go on below, or across. Without
 * them, something new starts in the same row on both sides of a table. In columns one side starts while the other goes on.
 */
export function findColumns(rows: readonly Row[], whole: ReadonlySet<Row>): Columns | undefined {
	const text = rows.map((row) => ({ row: row.filter(({ words }) => words.some(isWord)), isWhole: whole.has(row) }));
	let last = -Infinity;
	const cuts = text.flatMap(({ row }) => row).sort((a, b) => a.x0 - b.x0).flatMap((piece) => {
		// A few pixels more or less are the same place.
		if (piece.x0 - last < sizeOf(piece) / 4) return [];
		last = piece.x0;
		return [columnsAt(text, piece.x0)];
	});
	// Where numbers go down the columns, that's certain. The topmost ones come first.
	const sum = (found: Found[]) => found.reduce((sum, { turns }) => sum + (turns > 1 ? turns : 0), 0);
	const [clearest = []] = cuts.sort((a, b) => sum(b) - sum(a));
	if (sum(clearest)) return clearest.find(({ turns }) => turns > 1);
	// Else the clearest cut decides about its part of the page. Others there are between the cells of a table, say.
	const found = cuts.flat();
	return found.sort((a, b) => Number(b.isBeside) - Number(a.isBeside) || (a.isBeside ? 0 : b.clear - a.clear) || b.shared - a.shared || b.gap - a.gap).find(({ isBeside, isColumns }) => isBeside || isColumns);
}

/**
 * Whether one side is a text and the other one a table beside it: the text has far fewer paragraphs than the table has rows.
 * In a column of a table there'd be one for each.
 */
function isBesideTable(side: readonly Piece[], other: readonly Piece[]): boolean {
	if (side.length < 3 || side.reduce((sum, { words }) => sum + words.length, 0) < 5 * side.length) return false;
	const lines = rowsOf(side);
	if (lines.length < side.length) return false;
	const { rows } = withWholeRows(rowsOf(other));
	const steps = lines.slice(1).map((line, i) => height(line) - height(lines[i]!));
	const step = at(steps, 0.25)!;
	const isLevel = (line: Row) => rows.some((row) => Math.abs(height(row) - height(line)) < sizeOf(line[0]!) / 3);
	const paragraphs = lines.filter((line, i) => !i || steps[i - 1]! > 1.25 * step || startsWithNumber(line[0]!)).length;
	const cells = lines.filter(isLevel).length > 0.7 * lines.length ? lines.length : paragraphs;
	return 2 * cells <= rows.filter((row) => row.length > 1).length;
}

/**
 * The rows of columns without a table right above or below them: the first one, and the one after the last. Lines of columns
 * start at the same few places, and cells of a table at others. Or there's more space before it than between any lines.
 */
function withoutTables(all: readonly Split[], size: number): [from: number, to: number] {
	const rows = all.filter(({ left, right }) => left.length || right.length);
	const isBoth = ({ left, right }: Split) => left.length > 0 && right.length > 0;
	/** One side starts at another place than the lines of columns do, and the other one isn't a question at its place. */
	const startsElsewhere = (row: Split, others: readonly Split[]) => {
		const starts = (['left', 'right'] as const).flatMap((side) => {
			const [start] = row[side];
			return start ? [{ start, isKnown: others.some((other) => other[side].some(({ x0 }) => Math.abs(x0 - start.x0) < size / 2)) }] : [];
		});
		return starts.some(({ isKnown }) => !isKnown) && !starts.some(({ start, isKnown }) => isKnown && startsWithNumber(start));
	};
	/** Cells side by side, without numbers and with few words each. */
	const isCells = (row: Row) => row.length > 1 && !startsWithNumber(row[0]!) && row.reduce((sum, { words }) => sum + words.length, 0) < 4 * row.length;
	/** Whether these rows have cells themselves. The number of an answer isn't always read as such, so it takes some. */
	const haveCells = (some: readonly Split[]) => {
		const several = some.flatMap(({ left, right }) => [left, right]).filter((row) => row.length > 1);
		return several.filter(isCells).length > several.length / 4;
	};
	const isTable = (some: readonly Split[], others: readonly Split[]) =>
		others.filter(isBoth).length > 1 && !haveCells(others) && some.filter(isBoth).length > some.length / 2 && some.filter(isBoth).every((row) => startsElsewhere(row, others));
	const heights = rows.map(({ left, right }) => height([...left, ...right]));
	const steps = heights.slice(1).map((one, i) => one - heights[i]!);
	const isAfterGap = (n: number) => {
		const some = rows.slice(n).map(({ left, right }) => [...left, ...right]);
		return steps[n - 1]! > 1.5 * Math.max(...steps.slice(0, n - 1)) && !haveCells(rows.slice(0, n)) && some.filter(isCells).length > some.length / 2 && !some.some((row) => startsWithNumber(row[0]!));
	};
	let [from, to] = [0, rows.length];
	for (let n = rows.length - 2; n > 1; n--) if ((rows.slice(n).every(isBoth) && isTable(rows.slice(n), rows.slice(0, n))) || isAfterGap(n)) to = n;
	for (let n = 2; n < to - 1; n++) if (isTable(rows.slice(0, n), rows.slice(n, to))) from = n;
	return [from && all.indexOf(rows[from]!), to < rows.length ? all.indexOf(rows[to]!) : all.length];
}

/** All that could be columns when the right one starts at this cut. */
function columnsAt(rows: readonly { row: Row; isWhole: boolean }[], cut: number): Found[] {
	const isLeft = (piece: Piece) => piece.x0 < cut - sizeOf(piece) / 2;
	const all = rows.map(({ row, isWhole }): Split => ({ left: row.filter(isLeft), right: row.filter((piece) => !isLeft(piece)), isWhole }));
	// Where a line of text goes on across the cut, columns end.
	const isAcross = ({ left }: Split) => left.some(({ x1 }) => x1 > cut);
	return partsOf(all, isAcross).flatMap(([from, to]) => {
		const run = all.slice(from, to);
		const size = at(run.flatMap(({ right }) => right.slice(0, 1).map(sizeOf)), 0.5);
		if (!size) return [];
		// The lines of the right one start at the cut, or a little further right, or where others do: at the text after a number.
		const begins = run.flatMap(({ right }) => right.filter(({ x0 }, i) => !i || x0 - right[i - 1]!.x1 > 1.5 * size));
		const isAt = (start: Piece, x: number) => Math.abs(start.x0 - x) < size / 2;
		const isInside = ({ right: [start] }: Split) => !start || (start.x0 > cut - size / 2 && start.x0 - cut < 4 * size) || begins.filter(({ x0 }) => isAt(start, x0)).length > 2;
		const isBeside = ({ left, right }: Split, i: number) =>
			(left.length && right.length) || run.slice(Math.max(0, i - 2), i + 3).some((other) => Math.abs(height(left.length ? other.right : other.left) - height(left.length ? left : right)) < 1.3 * size);
		const lines = new Set(run.filter((row, i) => isInside(row) && isBeside(row, i)));
		const atCut = run.filter(({ right: [start] }) => start && isAt(start, cut));
		if (!atCut.some((row) => lines.has(row))) return [];
		const edge = Math.max(...[...lines].map(({ left }) => left.at(-1)?.x1 ?? 0));
		// Columns also end at a short heading between them, or at a line with something there: class, subject and marks.
		const isBetween = (row: Split) => {
			if (lines.has(row)) return false;
			const pieces: Box[] = [...row.left, ...row.right];
			return (row.left.length && row.right.length ? pieces : [boxOf(pieces)]).some(({ x0, x1 }) => Math.abs(middle(x0, x1) - middle(edge, cut)) < Math.max((x1 - x0) / 4, (cut - edge) / 2));
		};
		return partsOf(run, isBetween).flatMap(([start, end]) => sectionsIn(run, start, end)).flatMap(([start, end]) => {
			const [a, b] = withoutTables(run.slice(start, end), size).map((n) => start + n) as [number, number];
			const part = run.slice(a, b);
			// Nor does a line above them belong to them, with a name on the left and a date on the right.
			const first = part.findIndex((row) => lines.has(row));
			const columns = first < 0 ? undefined : columnsIn(part.slice(first));
			// More than one line starts there, or a question does.
			return columns && (columns.isBeside || atCut.length > 1 || startsWithNumber(atCut[0]!.right[0]!)) ? [{ ...columns, x: middle(edge, cut), from: from + a + first, to: from + b }] : [];
		});
	});
}

/**
 * Sections of a paper, one below the other. The next one starts where the numbers go on from the right column, as 7. does
 * below 3. and beside 4. to 6., or with a new 1. Its heading is after the widest space there.
 */
function sectionsIn(run: readonly Split[], from: number, to: number): [from: number, to: number][] {
	const rows = run.slice(from, to).filter(({ left, right }) => left.length || right.length);
	/** What the questions start with. Letters of answers and marks are misread too often. */
	const numberOf = ([piece]: Row) => (piece && digitsOf(piece.words[0]!.text) ? [piece.words[0]!.text] : []);
	const numbers = rows.map(({ left, right }) => [numberOf(left), numberOf(right)] as const);
	const sides = (some: typeof numbers) => [some.flatMap(([left]) => left), some.flatMap(([, right]) => right)] as const;
	const follows = (one: string | undefined, other: string | undefined) => !!one && !!other && digitsOf(one) === digitsOf(other)! + 1;
	const heights = rows.map(({ left, right }) => height([...left, ...right]));
	let next: Split | undefined;
	let most = inTurn(sides(numbers).flat()) + 2;
	let space = 0;
	for (let n = 1; n < rows.length; n++) {
		const [[left, right], below] = [sides(numbers.slice(0, n)), sides(numbers.slice(n))];
		const [start] = below[0];
		if (!follows(start, right.at(-1)) && !(start && digitsOf(start) === 1 && follows(right[0], left.at(-1)))) continue;
		const turns = inTurn([...left, ...right, ...below.flat()]);
		const above = heights[n]! - heights[n - 1]!;
		if (turns > most || (turns === most && above > space)) [next, most, space] = [rows[n], turns, above];
	}
	if (!next) return [[from, to]];
	const start = run.indexOf(next);
	return [[from, start], ...sectionsIn(run, start, to)];
}

/** What is on one side of a row. */
interface Side extends Box {
	text: string;
	/** How wide its first word is. */
	width: number;
	/** How many words, without numbers and marks. */
	words: number;
	/** How many parts with wide gaps between them. In a line of a text there are none. */
	cells: number;
}
function sideOf(pieces: Row): Side | undefined {
	if (!pieces.length) return undefined;
	const words = pieces.flatMap((piece) => piece.words);
	return { ...boxOf(pieces), text: words.map(({ text }) => text).join(' '), width: words[0]!.bbox.x1 - words[0]!.bbox.x0, words: pieces.every(isLone) ? 0 : words.filter(({ text }) => /\p{L}{2}/u.test(text)).length, cells: pieces.filter((piece) => !isOnlyNumber(piece)).length };
}
function measure(side: readonly Side[]) {
	const size = at(side.map(sizeOf), 0.5)!;
	const step = at(side.slice(1).map((line, i) => height([line]) - height([side[i]!])), 0.1)!;
	// Labels with much space between them aren't the lines of one text.
	return { edge: Math.max(...side.map(({ x1 }) => x1)), size, pitch: Math.min(Math.max(size, step), 2 * size), isSmall: side.every(({ text }) => startsSmall(text)) };
}

/** Does something new start in this line, or does it go on from the one above? Sometimes that can't be told. */
function isNew(side: Side, above: Side | undefined, { edge, pitch, isSmall }: ReturnType<typeof measure>): boolean | undefined {
	if (!above || isNumbered(side.text) || height([side]) - height([above]) > 1.4 * pitch) return true;
	// A C by itself can be read as a small one.
	const goesOn = !isSmall && startsSmall(side.text) && side.text.replace(/[^\p{L}]/gu, '').length > 2;
	if (side.cells > 1 && !goesOn) return true;
	// Its first word would still have fitted above.
	if (above.x1 + sizeOf(side) / 2 + side.width < edge) return !goesOn;
	return goesOn ? false : undefined;
}

/** What a line can be numbered with: its first word, and letters in brackets inside it. */
const numbersIn = (pieces: Row) => pieces.flatMap(({ words }) => words.map(({ text }) => text).filter((text, i) => !i || /^\(?[\w¢©€@]{1,4}\)/.test(text)));

function columnsIn(rows: readonly Split[]): Omit<Found, keyof Columns> | undefined {
	const run = rows.filter(({ left, right }) => left.length || right.length).map((row) => ({ left: sideOf(row.left), right: sideOf(row.right), isWhole: row.isWhole }));
	const left = run.flatMap((line) => line.left ?? []);
	const right = run.flatMap((line) => line.right ?? []);
	if ([left, right].some((side) => side.filter(({ words }) => words).length < 2)) return undefined;
	const [l, r] = [measure(left), measure(right)];
	const beside = (side: Side[], other: Side[]) => side.filter(({ y0, y1 }) => y1 > other[0]!.y0 && y0 < other.at(-1)!.y1).length;
	const shared = Math.min(beside(left, right), beside(right, left));
	if (shared < 2) return undefined;
	const gap = Math.min(...right.map(({ x0 }) => x0)) - l.edge;
	const [allLeft, allRight] = [rows.flatMap(({ left }) => left), rows.flatMap(({ right }) => right)];
	const isBeside = isBesideTable(allLeft, allRight) || isBesideTable(allRight, allLeft);

	const numbers = rows.map((row) => [numbersIn(row.left), numbersIn(row.right)] as const);
	// Numbers beside the cut that belong to the other side: 5. of the text after it, or [2] marks of the question before it.
	const isStray = ({ left, right: [first, second] }: Split) =>
		first && (isLone(first) && (!second || startsWithNumber(second)) || (!startsWithNumber(first) && left.length && isOnlyNumber(left.at(-1)!)));
	const turns = inTurn([...numbers.flatMap(([left]) => left), ...numbers.flatMap(([, right]) => right)]) - inTurn(numbers.flat(2)) - rows.filter(isStray).length;
	// In justified text there are narrow gaps, in line by chance.
	if (Math.abs(turns) < 2 && gap < Math.min(l.size, r.size)) return undefined;

	/** Rows in which something new starts on both sides. Two running can be a heading and its text, so they count as one. */
	let together = 0;
	/** Lines that are new on one side only, or level with none on the other. */
	let apart = 0;
	/** Rows in which both sides go on. */
	let wraps = 0;
	let running = 0;
	const alone = { left: 0, right: 0 };
	let above: { left?: Side; right?: Side } = {};
	const isProse = [left, right].every((side) => side.reduce((sum, { words }) => sum + words, 0) > 4 * side.length && side.filter(({ cells }) => cells > 1).length < side.length / 2);
	// The text of a table isn't justified: its full lines don't all end at the same place.
	const isJustified = (side: Side[], own: ReturnType<typeof measure>) => {
		const full = side.filter((line, i) => i + 1 < side.length && !isNew(side[i + 1]!, line, own));
		return full.length > 1 && full.every(({ x1 }) => own.edge - x1 < own.size / 3);
	};
	const isText = isProse && isJustified(left, l) && isJustified(right, r);
	const isLevel = (a: Side, b: Side) => Math.abs(height([a]) - height([b])) <= sizeOf(a) / 2;
	for (const [i, { left: a, right: b, isWhole }] of run.entries()) {
		const [first, second] = [a && (isWhole || isNew(a, above.left, l)), b && (isWhole || isNew(b, above.right, r))];
		let isTogether = false;
		if (!above.left || !above.right) isTogether = !!a && !!b;
		else if (a && b) {
			if (!isWhole && !isLevel(a, b)) apart++;
			else if (first && second) {
				isTogether = true;
				if (isWhole) together += 3;
				else if (running !== 1 && !isText) together++;
			} else if (first === false && second === false) wraps++;
			else if (first !== undefined && second !== undefined) apart++;
		} else {
			const side = a ? 'left' : 'right';
			const [own, other] = a ? [a, 'right' as const] : [b!, 'left' as const];
			const { pitch } = a ? r : l;
			// Between two lines of the other side, and level with neither?
			const next = run.slice(i + 1).find((row) => row[other])?.[other];
			const [up, down] = [above[other], next].map((line) => (line ? Math.abs(height([line]) - height([own])) / pitch : Infinity)) as [number, number];
			const starts = a ? first : second;
			if ((Math.min(up, down) > 0.2 && up + down < 1.5) || (isProse && starts)) apart++;
			else if (starts) alone[side]++;
		}
		running = isTogether ? running + 1 : 0;
		above = { left: a ?? above.left, right: b ?? above.right };
	}
	// In a table, one side is empty here and there. In columns, both go their own way.
	apart += Math.min(alone.left, alone.right);
	// What stands beside a table is part of it, unless it's a text.
	const isInTable = [[left, right], [right, left]].some(([side, other]) => side!.filter((line) => line.cells > 1).length > 0.75 * side!.length && other!.reduce((sum, { words }) => sum + words, 0) < 4 * other!.length);
	return { turns, shared, gap, isBeside: isBeside && turns > -2, clear: apart + wraps - together, isColumns: turns > 1 || (turns > -2 && !isInTable && (apart >= together || wraps > 3 * together) && apart + wraps > (isProse ? 0 : 1)) };
}
