/** Text read from a picture, as paragraphs for a document. Pure: the engine and the file are elsewhere. */
export interface Box {
	x0: number;
	y0: number;
	x1: number;
	y1: number;
}
interface ReadWord {
	text: string;
	bbox: Box;
	/** Up to 100. What the engine makes of a border or a speck has far less than a word. */
	confidence: number;
}
interface ReadLine {
	text: string;
	bbox: Box;
	words: ReadWord[];
}
/** What the engine finds on a page. Its blocks are in reading order. */
export interface ReadBlock {
	paragraphs: { lines: ReadLine[] }[];
}

const ITEM = /^(?:[•●▪◦*–—-]|\(?(?:\d{1,3}|[a-z]|[ivx]{1,4})[.)])\s/i;
/** Words far apart in one line are cells of a table, or a label and its value. */
const isRow = ({ words, bbox }: ReadLine) => words.some((word, i) => i > 0 && word.bbox.x0 - words[i - 1]!.bbox.x1 > 2 * (bbox.y1 - bbox.y0));
const linesOf = (blocks: readonly ReadBlock[]) => blocks.flatMap((block) => block.paragraphs.flatMap((paragraph) => paragraph.lines));
const hasText = (text: string) => /[\p{L}\p{N}]/u.test(text);
const middle = (from: number, to: number) => (from + to) / 2;

// ── Nothing gets lost ──────────────────────────────────────────────────────

/** Surely a word: on 170 test pages, what was made of borders and specks had 58 at most, and no word less than 60. */
const SURE = 60;
/** Whether two words are in the same place. Two readings differ by a few pixels, and one can take two words for one. */
const isAt = (a: Box, b: Box) =>
	Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0) > Math.min(a.x1 - a.x0, b.x1 - b.x0) / 3 && Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0) > Math.min(a.y1 - a.y0, b.y1 - b.y0) / 3;

/**
 * Adds the words that only another reading of the same page has, each to its line. One reading drops the numbers of a list
 * when they stand below each other, and the other one most of a table with borders.
 */
function addMissing(blocks: readonly ReadBlock[], more: readonly ReadBlock[]): void {
	const own = linesOf(blocks);
	const words = own.flatMap((line) => line.words.filter(({ text }) => hasText(text)));
	for (const line of linesOf(more)) {
		const missing = line.words.filter(({ text, bbox, confidence }) => confidence >= SURE && hasText(text) && !words.some((word) => isAt(word.bbox, bbox)));
		if (!missing.length) continue;
		const y = middle(line.bbox.y0, line.bbox.y1);
		let place = own.find(({ bbox }) => bbox.y0 < y && bbox.y1 > y);
		if (!place) {
			place = { text: '', bbox: { ...line.bbox }, words: [] };
			const above = own.findLastIndex(({ bbox }) => bbox.y1 <= y);
			const paragraph = blocks.flatMap((block) => block.paragraphs).find(({ lines }) => lines.includes(own[Math.max(0, above)]!));
			if (!paragraph) return;
			paragraph.lines.splice(paragraph.lines.indexOf(own[above]!) + 1, 0, place);
			own.splice(above + 1, 0, place);
		}
		// The dot that was left of a number goes: “1.” has it.
		place.words = [...place.words.filter(({ text, bbox }) => hasText(text) || !missing.some((word) => isAt(word.bbox, bbox))), ...missing].sort((a, b) => a.bbox.x0 - b.bbox.x0);
		place.text = place.words.map(({ text }) => text).join(' ');
		place.bbox = { ...place.bbox, x0: Math.min(place.bbox.x0, missing[0]!.bbox.x0), x1: Math.max(place.bbox.x1, missing.at(-1)!.bbox.x1) };
	}
}

// ── Columns ────────────────────────────────────────────────────────────────

/** What is on one side of a line. */
interface Side extends Box {
	text: string;
	last: string;
	/** How wide its first word is. */
	width: number;
	/** Words, without the numbers of a list. */
	words: number;
}
/** 7. or Q7) in front of a text, but not 9.30 or 7.5. */
const NUMBER = /^\(?(?:Q\.?\s?)?(\d{1,3})[.)](?!\d)/i;
const MARK = /^\(?(?:[a-z]|[ivx]{1,4})[.)](?!\w)/i;

function sideOf(words: ReadWord[]): Side | undefined {
	const [word] = words;
	if (!word) return undefined;
	const text = words.map(({ text }) => text).join(' ');
	return {
		x0: word.bbox.x0, x1: Math.max(...words.map(({ bbox }) => bbox.x1)), y0: Math.min(...words.map(({ bbox }) => bbox.y0)), y1: Math.max(...words.map(({ bbox }) => bbox.y1)),
		text, last: words.at(-1)!.text, width: word.bbox.x1 - word.bbox.x0, words: words.filter(({ text }) => /\p{L}{2}/u.test(text)).length
	};
}

/** Does something new start in this line, or does it go on from the one above? Sometimes that can't be told. */
function starts(side: Side, above: Side | undefined, edge: number, pitch: number): boolean | undefined {
	if (!above || NUMBER.test(side.text) || MARK.test(side.text) || side.y0 - above.y0 > 1.4 * pitch) return true;
	if (/^[^\p{L}\p{N}]*\p{Ll}/u.test(side.text)) return false;
	return above.x1 + (side.y1 - side.y0) / 2 + side.width < edge ? true : undefined;
}

interface Columns {
	/** Where to cut between them. */
	x: number;
	y0: number;
	y1: number;
}

/**
 * Two columns side by side, each to be read from top to bottom. Labels with their values, and rows of a table, look alike.
 * But there, something new starts in the same line on both sides. In columns one side starts while the other goes on, or
 * their lines aren't level.
 */
export function findColumns(blocks: readonly ReadBlock[]): Columns | undefined {
	const lines = linesOf(blocks)
		.map(({ words, bbox }) => ({ words: words.filter(({ text }) => hasText(text)), height: bbox.y1 - bbox.y0, y: middle(bbox.y0, bbox.y1) }))
		.filter(({ words }) => words.length)
		.sort((a, b) => a.y - b.y);
	const found: Found[] = [];
	for (const cut of new Set(lines.flatMap(({ words }) => words.map(({ bbox }) => bbox.x0)))) {
		let run: { left?: Side; right?: Side }[] = [];
		const end = () => {
			const columns = columnsIn(run);
			if (columns) found.push(columns);
			run = [];
		};
		for (const { words, height } of lines) {
			const isRight = ({ bbox }: ReadWord) => bbox.x0 >= cut - height / 2;
			const left = words.filter((word) => !isRight(word));
			const right = words.filter(isRight);
			// Where a line of text goes on across the cut, columns end.
			const last = left.findLast(({ confidence }) => confidence >= 50)?.bbox.x1 ?? 0;
			const next = right.find(({ confidence }) => confidence >= 50)?.bbox.x0 ?? Infinity;
			if (last > cut || (last && next - last < height)) end();
			else run.push({ left: sideOf(left), right: sideOf(right) });
		}
		end();
	}
	// The clearest cut decides about its part of the page. Others there are between a number and its text, say.
	const [best] = found.sort((a, b) => b.score - a.score).filter((one, i, all) => one.columns && !all.slice(0, i).some((other) => other.y0 < one.y1 && other.y1 > one.y0));
	return best && { x: best.x, y0: best.y0, y1: best.y1 };
}
interface Found extends Columns {
	columns: boolean;
	score: number;
}

function columnsIn(run: { left?: Side; right?: Side }[]): Found | undefined {
	const left = run.flatMap((line) => line.left ?? []);
	const right = run.flatMap((line) => line.right ?? []);
	const isText = (side: Side[]) => side.filter(({ words }) => words > 0).length >= 2;
	// Between the numbers of a list and its text there's a gap too.
	const besideNumbers = run.filter(({ left, right }) => left && right && NUMBER.test(left.last)).length;
	if (!isText(left) || !isText(right) || besideNumbers > run.length / 3) return undefined;
	const measure = (side: Side[]) => {
		const steps = side.slice(1).map(({ y0 }, i) => y0 - side[i]!.y0).sort((a, b) => a - b);
		return { edge: Math.max(...side.map(({ x1 }) => x1)), pitch: steps[steps.length >> 1]! };
	};
	const [l, r] = [measure(left), measure(right)];
	// How many lines there are beside each other. Between a few words in line, or in justified text, there are gaps as well.
	const beside = (side: Side[], other: Side[]) => side.filter(({ y0, y1 }) => y1 > other[0]!.y0 && y0 < other.at(-1)!.y1).length;
	const shared = Math.min(beside(left, right), beside(right, left));
	const gap = Math.min(...right.map(({ x0 }) => x0)) - l.edge;
	if (shared < (gap > 1.5 * (left[0]!.y1 - left[0]!.y0) ? 2 : 4)) return undefined;
	let rows = 0;
	let columns = 0;
	let wraps = 0;
	let above: { left?: Side; right?: Side } = {};
	for (const { left: a, right: b } of run) {
		if (a && b) {
			const [first, second] = [starts(a, above.left, l.edge, l.pitch), starts(b, above.right, r.edge, r.pitch)];
			if (above.left && above.right) {
				// The (a) of two questions, side by side. Answers to one question are (a) and (b), and below them (c) and (d).
				const mark = MARK.exec(a.text)?.[0];
				if ((mark && mark === MARK.exec(b.text)?.[0]) || Math.abs(a.y0 + a.y1 - b.y0 - b.y1) > a.y1 - a.y0) columns++;
				else if (first && second) rows++;
				else if (first === false && second === false) wraps++;
				else if (first !== undefined && second !== undefined) columns++;
			}
		} else {
			// A line of its own that is level with none on the other side, but not below it either.
			const [side, other] = a ? [a, above.right] : [b!, above.left];
			if (other && side.y0 < other.y1 - (other.y1 - other.y0) / 4) columns++;
		}
		above = { left: a ?? above.left, right: b ?? above.right };
	}
	// Questions go on in the next column: 7, 8, 9. The first ones can be missing here, which is why columns are read again.
	const [before, after] = [left, right].map((side) => side.flatMap(({ text }) => NUMBER.exec(text)?.[1] ?? []));
	const numbered = after!.length > 1 && (before!.length > 1 || Number(after![0]) > 1);
	return { x: l.edge + gap / 2, y0: Math.min(...[...left, ...right].map(({ y0 }) => y0)), y1: Math.max(...[...left, ...right].map(({ y1 }) => y1)), columns: numbered || ((columns >= rows || wraps > 3 * rows) && columns + wraps > 0), score: shared + run.length / 100 + gap / 1e6 };
}

// ── The page ───────────────────────────────────────────────────────────────

export interface ReadPage {
	text: string;
	confidence: number;
	blocks: ReadBlock[] | null;
}
/** Reads the page, or only an area of it, in one of the engine's page modes. */
export type Read = (mode: '4' | '6', area?: Box) => Promise<ReadPage>;

/** Around an area, in pixels: letters need some room. */
const MARGIN = 5;

/** The lines whose middle is in an area. */
function within(blocks: readonly ReadBlock[], { x0, y0, x1, y1 }: Box): ReadBlock[] {
	return blocks.map(({ paragraphs }) => ({
		paragraphs: paragraphs.map(({ lines }) => ({
			lines: lines.flatMap((line) => {
				const y = middle(line.bbox.y0, line.bbox.y1);
				if (y < y0 || y >= y1) return [];
				const words = line.words.filter(({ bbox }) => middle(bbox.x0, bbox.x1) >= x0 && middle(bbox.x0, bbox.x1) < x1);
				if (words.length === line.words.length) return [line];
				return words.length ? [{ text: words.map(({ text }) => text).join(' '), words, bbox: { ...line.bbox, x0: words[0]!.bbox.x0, x1: words.at(-1)!.bbox.x1 } }] : [];
			})
		}))
	}));
}

/**
 * A page in the order somebody reads it, with everything that is on it. Read as one column (mode 4), labels stay with
 * their values and rows of a table in one piece. Read as one block (6), no numbers get lost, but tables with borders do.
 * So the page is read both ways, and what only the second one has is added. Columns are read one after the other, as
 * areas of their own: across them, lines that aren't level run into each other.
 */
export async function readPage(read: Read): Promise<ReadPage> {
	const page = await read('4');
	/** `done`: these lines are read as they should be. Else they are what the whole page's reading has in this area. */
	const inOrder = async (blocks: ReadBlock[], area: Box, done: boolean, deep = 0): Promise<ReadBlock[]> => {
		const columns = deep < 5 ? findColumns(blocks) : undefined;
		if (columns) {
			const { x, y0, y1 } = columns;
			const parts: [Box, boolean][] = [[{ ...area, y1: y0 }, done], [{ ...area, x1: x, y0: y0 - MARGIN, y1: y1 + MARGIN }, false], [{ ...area, x0: x, y0: y0 - MARGIN, y1: y1 + MARGIN }, false], [{ ...area, y0: y1 }, done]];
			const ordered: ReadBlock[] = [];
			for (const [part, done] of parts) {
				const lines = within(blocks, part);
				if (linesOf(lines).length) ordered.push(...(await inOrder(lines, part, done, deep + 1)));
			}
			return ordered;
		}
		if (done) return blocks;
		const again = (await read('6', area)).blocks ?? [];
		addMissing(again, blocks);
		return linesOf(again).length ? inOrder(again, area, true, deep + 1) : blocks;
	};
	const blocks = await inOrder(page.blocks ?? [], { x0: 0, y0: 0, x1: Infinity, y1: Infinity }, true);
	const plain = await read('6');
	const all = linesOf(blocks).length ? blocks : (plain.blocks ?? []);
	addMissing(all, plain.blocks ?? []);
	return { confidence: (all === blocks ? page : plain).confidence, blocks: all, text: linesOf(all).map(({ text }) => text.trim()).join('\n') };
}

/**
 * One text for each paragraph. Its lines run on, as they do in a book, unless they were ended on purpose: then the line
 * break stays. That is so in addresses, lists and tables, and where the next word would still have fitted.
 */
export function readParagraphs(blocks: readonly ReadBlock[]): string[] {
	return blocks.flatMap((block) =>
		block.paragraphs.flatMap((paragraph) => {
			const lines = paragraph.lines.filter((line) => /[\p{L}\p{N}]/u.test(line.text));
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
				const { x0, x1 } = line.words[0]?.bbox ?? line.bbox;
				// A space, and as much again for what the engine measures wrong.
				const space = (line.bbox.y1 - line.bbox.y0) / 2;
				const ended = !flows || isRow(last) || isRow(line) || ITEM.test(next) || last.bbox.x1 + space + (x1 - x0) < edge;
				// A word split at the end of a line becomes whole again.
				if (!ended && /\p{L}-$/u.test(text) && /^\p{Ll}/u.test(next)) text = text.slice(0, -1) + next;
				else text += (ended ? '\n' : ' ') + next;
			}
			return [text];
		})
	);
}
