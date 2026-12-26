/** What the engine read on a page, as rows from top to bottom. Pure: the engine and the file are elsewhere. */
import { isNumber, isNumbered, likely } from './ocr-numbers';

export interface Box {
	x0: number;
	y0: number;
	x1: number;
	y1: number;
}
export interface ReadWord {
	text: string;
	bbox: Box;
	/** Up to 100. What the engine makes of a border or a speck has far less than a word. */
	confidence: number;
	/** Where it is on the page itself, if that lay askew and `bbox` is where it would be on a straight one. */
	place?: Box;
}
export interface ReadLine {
	text: string;
	bbox: Box;
	words: ReadWord[];
}
/** What the engine finds on a page. Its blocks are in the order it reads them, which often isn't that of the page. */
export interface ReadBlock {
	paragraphs: { lines: ReadLine[] }[];
}

export const linesOf = (blocks: readonly ReadBlock[]) => blocks.flatMap((block) => block.paragraphs.flatMap((paragraph) => paragraph.lines));
export const startsSmall = (text: string) => /^[^\p{L}\p{N}]*\p{Ll}/u.test(text);
export const hasText = (text: string) => /[\p{L}\p{N}]/u.test(text);
export const middle = (from: number, to: number) => (from + to) / 2;
export const boxOf = (boxes: readonly Box[]): Box => ({
	x0: Math.min(...boxes.map(({ x0 }) => x0)), y0: Math.min(...boxes.map(({ y0 }) => y0)),
	x1: Math.max(...boxes.map(({ x1 }) => x1)), y1: Math.max(...boxes.map(({ y1 }) => y1))
});
const boxOfWords = (words: readonly ReadWord[]) => boxOf(words.map(({ bbox }) => bbox));
/** The value that a share of the others is below: 0.5 is the middle one. */
export const at = (values: readonly number[], share: number) => [...values].sort((a, b) => a - b)[Math.floor(values.length * share)];

/** Words of a line that stand together, and the paragraph they were found in. */
export interface Piece extends Box {
	words: ReadWord[];
	paragraph: object;
}
/** What stands side by side, from left to right. */
export type Row = Piece[];

/** A sign that surely stands there by itself, such as a } in code. Dust looks like a dot, and a border like a bar or dash. */
export const isSign = ({ text, confidence }: ReadWord) => confidence >= 60 && !hasText(text) && /[{}()[\]<>=+%&@#$€£₹?!;:/\\]/.test(text);
/** A word, and not a speck or a border. */
export const isWord = ({ text }: ReadWord) => hasText(likely(text));
export const startsWithNumber = ({ words }: Piece) => isNumbered(words[0]!.text);
export const isOnlyNumber = (piece: Piece) => piece.words.length === 1 && startsWithNumber(piece);
/** A figure by itself, such as the marks for a question: (2) or [5 marks]. */
export const isLone = ({ words }: Piece) => /^\W*\d{1,3}\s*(?:m|marks?)?\W*$/i.test(words.map(({ text }) => text).join(' '));
export const sizeOf = ({ y0, y1 }: Box) => y1 - y0;
/** Where a row is, from top to bottom. */
export const height = (row: readonly Box[]) => row.reduce((sum, { y0, y1 }) => sum + middle(y0, y1), 0) / row.length;

/** Specks at its ends don't make it longer. */
function pieceOf(words: ReadWord[], paragraph: object): Piece {
	const text = words.filter(isWord);
	return { words, paragraph, ...boxOfWords(text.length ? text : words) };
}

/** The parts of a list between those where it's cut. */
export function partsOf<T>(list: readonly T[], isCut: (one: T) => boolean): [from: number, to: number][] {
	const parts: [number, number][] = [];
	let from = 0;
	for (let i = 0; i <= list.length; i++) {
		if (i < list.length && !isCut(list[i]!)) continue;
		if (i > from) parts.push([from, i]);
		from = i + 1;
	}
	return parts;
}

/** Cuts the engine's lines at wide gaps: whether it takes a number and its text, or four answers, for one line or for several depends on the rest of the page. */
export function piecesOf(blocks: readonly ReadBlock[]): Piece[] {
	return blocks.flatMap(({ paragraphs }) =>
		paragraphs.flatMap((paragraph) =>
			paragraph.lines.flatMap((line) => {
				const words = line.words.map((word) => ({ ...word, text: word.text.trim() })).filter(({ text }) => text);
				const size = at(words.map(({ bbox }) => sizeOf(bbox)), 0.5)!;
				const pieces: ReadWord[][] = [];
				// Up to where the text goes. A speck in a gap doesn't close it.
				let edge = -Infinity;
				for (const word of words) {
					if (word.bbox.x0 - edge < size) pieces.at(-1)!.push(word);
					else pieces.push([word]);
					if (isWord(word)) edge = word.bbox.x1;
				}
				return pieces.map((words) => pieceOf(words, paragraph));
			})
		)
	);
}

/** Puts what is level into one row. */
export function rowsOf(pieces: readonly Piece[]): Row[] {
	const rows: Row[] = [];
	for (const piece of [...pieces].sort((a, b) => a.x0 - b.x0)) {
		const start = boxOfWords(piece.words.slice(0, 2));
		let best: Row | undefined;
		let least = Infinity;
		for (const row of rows) {
			const last = row.at(-1)!;
			if (middle(last.x0, last.x1) > piece.x0 || last.x1 > piece.x0 + sizeOf(piece) / 2) continue;
			// Where they meet: lines in a photo can slope.
			const end = boxOfWords(last.words.slice(-2));
			if (Math.min(end.y1, start.y1) - Math.max(end.y0, start.y0) < Math.min(sizeOf(end), sizeOf(start)) / 2) continue;
			const off = Math.abs(height([end]) - height([start]));
			if (off < least) [best, least] = [row, off];
		}
		const last = best?.at(-1);
		if (!best || !last) rows.push([piece]);
		else best.push(piece);
	}
	return rows.sort((a, b) => height(a) - height(b));
}

/** Rows as the lines of paragraphs. */
export function blocksOf(rows: readonly Row[]): ReadBlock[] {
	const paragraphs: ReadBlock['paragraphs'] = [];
	let current: object | undefined;
	for (const row of rows) {
		const { paragraph } = row.reduce((a, b) => (b.words.length > a.words.length ? b : a));
		if (paragraph !== current) paragraphs.push({ lines: [] });
		current = paragraph;
		const words = row.flatMap((piece) => piece.words);
		paragraphs.at(-1)!.lines.push({ text: words.map(({ text }) => text).join(' '), words, bbox: boxOfWords(words) });
	}
	return paragraphs.length ? [{ paragraphs }] : [];
}

/**
 * Surely a word: on 170 test pages, what was made of borders and specks had 58 at most, and no word less than 60. What looks
 * like the number of a line nearly always is one, however unsure the engine: 1 of 5,600 wasn't.
 */
export const isSure = ({ text, confidence }: ReadWord) => confidence >= 60 || (confidence >= 20 && isNumber(likely(text)));
/** Whether two words are in the same place. Two readings differ by a few pixels, and one can take two words for one. */
const isSamePlace = (a: Box, b: Box) =>
	Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0) > Math.min(a.x1 - a.x0, b.x1 - b.x0) / 3 && Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0) > Math.min(sizeOf(a), sizeOf(b)) / 3;
const holds = (pieces: readonly Piece[], { bbox }: ReadWord) => pieces.some((piece) => isSamePlace(piece, bbox) && piece.words.some((word) => isSamePlace(word.bbox, bbox)));

/** What's left of pieces without some of their words. */
export const keepWords = (pieces: readonly Piece[], isKept: (word: ReadWord) => boolean) =>
	pieces.flatMap(({ words, paragraph }) => partsOf(words, (word) => !isKept(word)).map(([from, to]) => pieceOf(words.slice(from, to), paragraph)));

const lettersIn = (words: readonly ReadWord[]) => words.reduce((sum, { text }) => sum + [...likely(text)].filter(hasText).length, 0);
const lettersOnly = (text: string) => text.replace(/[^\p{L}\p{N}]/gu, '');
/** Signs between digits. */
const pointsIn = (text: string) => text.match(/(?<=\d)[^\p{L}\p{N}](?=\d)/gu)?.length ?? 0;
/** How sure the engine is of these words. Long ones count more, and what looks like the number of a line is likely right. */
function sureOf(words: readonly ReadWord[]): number {
	const letters = lettersIn(words);
	return words.reduce((sum, word) => sum + (word.confidence * lettersIn([word])) / letters + (isNumber(word.text) ? 40 : 0), 0);
}
/** Whether this reading of a place is better than the other one, and has all that the other has. */
function isBetter(one: readonly ReadWord[], other: readonly ReadWord[]): boolean {
	const [box, own] = [boxOfWords(one), boxOfWords(other)];
	if (!one.some(isSure) || box.x0 > own.x0 + sizeOf(own) / 2 || box.x1 < own.x1 - sizeOf(own) / 2) return false;
	// The surer one can have lost something: a space, letters at one end, the mark before an answer, or the colon in 10:45.
	const [text, part] = [one, other].map((words) => lettersOnly(words.map(({ text }) => text).join(''))) as [string, string];
	if (one.length !== other.length && text === part && [...one, ...other].every(isSure)) return one.length > other.length;
	if (one.length === 1 && other.length === 1) {
		const [{ text, confidence }, { text: part, confidence: least }] = [one[0]!, other[0]!];
		if (confidence >= 60 && text.includes(part) && lettersIn(one) > lettersIn(other)) return true;
		const points = pointsIn(text) - pointsIn(part);
		if (points && Math.min(confidence, least) >= 40 && lettersOnly(text) === lettersOnly(part)) return points > 0;
	}
	return sureOf(one) > sureOf(other);
}

/** Finds the words that are where some others are. Only those in the same stripes across the page are compared. */
function finder(words: readonly ReadWord[]): (others: readonly ReadWord[]) => ReadWord[] {
	const stripes = new Map<number, ReadWord[]>();
	const stripesOf = ({ y0, y1 }: Box) => Array.from({ length: Math.floor(y1 / 50) - Math.floor(y0 / 50) + 1 }, (_, i) => Math.floor(y0 / 50) + i);
	for (const word of words)
		for (const stripe of stripesOf(word.bbox)) {
			if (!stripes.has(stripe)) stripes.set(stripe, []);
			stripes.get(stripe)!.push(word);
		}
	return (others) => {
		const found = others.flatMap(({ bbox }) => stripesOf(bbox).flatMap((stripe) => (stripes.get(stripe) ?? []).filter((word) => isSamePlace(word.bbox, bbox))));
		return [...new Set(found)].sort((a, b) => a.bbox.x0 - b.bbox.x0);
	};
}

/**
 * Puts two readings of the same place together. One way of reading loses the numbers of a list when they stand below each
 * other, and the other one most of a table with borders. Where both have something, the surer one counts.
 */
export function withMissing(own: readonly Piece[], more: readonly Piece[]): Piece[] {
	const [words, others] = [own, more].map((pieces) => pieces.flatMap((piece) => piece.words.filter(isWord))) as [ReadWord[], ReadWord[]];
	const [ownAt, othersAt] = [finder(words), finder(others)];
	const lineOf = new Map([...own, ...more].flatMap((piece) => piece.words.map((word) => [word, piece])));
	const instead = new Map<ReadWord, ReadWord[]>();
	const added = new Set<ReadWord>();
	const seen = new Set<ReadWord>();
	for (const one of others) {
		if (seen.has(one)) continue;
		// All that both have there: one can take two words for one.
		let there = [one];
		let here: ReadWord[] = [];
		for (let size = -1; size < here.length + there.length; ) {
			size = here.length + there.length;
			here = ownAt(there);
			if (here.length) there = othersAt(here);
		}
		for (const word of there) seen.add(word);
		const isInLine = [here, there].every((words) => new Set(words.map((word) => lineOf.get(word))).size === 1);
		if (isInLine && isBetter(there, here)) for (const [i, word] of here.entries()) instead.set(word, i ? [] : there);
		else for (const word of there) if (isSure(word) && !ownAt([word]).length) added.add(word);
	}
	const adding = keepWords(more, (word) => added.has(word));
	const better = own.map(({ words, paragraph }) => pieceOf(words.flatMap((word) => instead.get(word) ?? word), paragraph));
	// What was read there instead goes, such as the dot that was left of a number.
	const taken = finder([...own, ...adding].flatMap((piece) => piece.words));
	const signs = keepWords(more, (word) => isSign(word) && !taken([word]).length);
	return [...(adding.length ? keepWords(better, (word) => !holds(adding, word)) : better), ...adding, ...signs];
}
