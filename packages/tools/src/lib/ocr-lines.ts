/** What the engine read on a page, as rows from top to bottom. Pure: the engine and the file are elsewhere. */
import { digitsOf, isNumber, isNumbered, likely } from './ocr-numbers';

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
export const boxOfWords = (words: readonly ReadWord[]) => boxOf(words.map(({ bbox }) => bbox));
/** The value that a share of the others is below: 0.5 is the middle one. */
export const at = (values: readonly number[], share: number) => [...values].sort((a, b) => a - b)[Math.floor(values.length * share)];

/** Words of a line that stand together, and the line and paragraph the engine has them in. */
export interface Piece extends Box {
	words: ReadWord[];
	line: ReadLine;
	paragraph: object;
	/** Set when the engine cut this line into several, without a gap between them. */
	parts?: Piece[];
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
function pieceOf(words: ReadWord[], { line, paragraph }: Pick<Piece, 'line' | 'paragraph'>): Piece {
	const text = words.filter(isWord);
	return { words, line, paragraph, ...boxOfWords(text.length ? text : words) };
}
/** Cuts words of a line at wide gaps. */
function cutAtGaps(words: readonly ReadWord[], from: Pick<Piece, 'line' | 'paragraph'>): Piece[] {
	const size = at(words.map(({ bbox }) => sizeOf(bbox)), 0.5)!;
	const pieces: ReadWord[][] = [];
	// Up to where the text goes. A speck in a gap doesn't close it.
	let edge = -Infinity;
	for (const word of words) {
		if (word.bbox.x0 - edge < size) pieces.at(-1)!.push(word);
		else pieces.push([word]);
		if (isWord(word)) edge = word.bbox.x1;
	}
	return pieces.map((words) => pieceOf(words, from));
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

/** The word I looks like a border. But no border is as high as the small word right after it. */
const readI = (words: readonly ReadWord[]) =>
	words.map((word, i) => {
		const next = words[i + 1];
		if (!/^\|,?$/.test(word.text) || !next || !startsSmall(next.text)) return word;
		const isBeside = next.bbox.x0 - word.bbox.x1 < sizeOf(next.bbox) && Math.abs(next.bbox.y1 - word.bbox.y1) < sizeOf(next.bbox) / 2;
		return isBeside && sizeOf(word.bbox) < 1.6 * sizeOf(next.bbox) ? { ...word, text: word.text.replace('|', 'I') } : word;
	});
/** The engine's lines, cut at wide gaps: whether it takes a number and its text, or four answers, for one line or for several depends on the rest of the page. */
export const piecesOf = (blocks: readonly ReadBlock[]): Piece[] =>
	blocks.flatMap(({ paragraphs }) => paragraphs.flatMap((paragraph) => paragraph.lines.flatMap((line) => {
		const words = line.words.map((word) => ({ ...word, text: word.text.trim() })).filter(({ text }) => text);
		return cutAtGaps(readI(words), { line, paragraph });
	})));

/** What the engine read as one part each. */
export const partsIn = (piece: Piece) => piece.parts ?? [piece];
/** Puts a line together that the engine cut without a gap, even inside a word: then its halves touch. */
function withoutCut(piece: Piece, more: Piece): Piece {
	const [end, start] = [piece.words.at(-1)!, more.words[0]!];
	const isCut = Math.abs(start.bbox.x0 - end.bbox.x1) < 0.2 * sizeOf(end.bbox) && /\p{L}$/u.test(end.text) && startsSmall(start.text);
	const word = { ...end, text: end.text + start.text, bbox: boxOf([end.bbox, start.bbox]), confidence: Math.min(end.confidence, start.confidence), ...(end.place && start.place && { place: boxOf([end.place, start.place]) }) };
	const words = isCut ? [...piece.words.slice(0, -1), word, ...more.words.slice(1)] : [...piece.words, ...more.words];
	return { ...pieceOf(words, piece), parts: [...partsIn(piece), ...partsIn(more)] };
}

/** Puts what is level into one row. */
export function rowsOf(pieces: readonly Piece[]): Row[] {
	const rows: Row[] = [];
	for (const piece of [...pieces].sort((a, b) => a.x0 - b.x0)) {
		const start = boxOfWords(piece.words.slice(0, 2));
		let best: Row | undefined;
		let nearest = Infinity;
		for (const row of rows) {
			const last = row.at(-1)!;
			if (middle(last.x0, last.x1) > piece.x0 || last.x1 > piece.x0 + sizeOf(piece) / 2) continue;
			// Where they meet: lines in a photo can slope. What the engine has in one line may be further off.
			const end = boxOfWords(last.words.slice(-2));
			const off = Math.abs(height([end]) - height([start]));
			const least = Math.min(sizeOf(end), sizeOf(start));
			if (last.line === piece.line ? off > least : Math.min(end.y1, start.y1) - Math.max(end.y0, start.y0) < least / 2) continue;
			if (off < nearest) [best, nearest] = [row, off];
		}
		const last = best?.at(-1);
		if (!best || !last) rows.push([piece]);
		else if (piece.x0 - last.x1 < 0.6 * sizeOf(piece) && [last, piece].every(({ words }) => words.some(isWord))) best[best.length - 1] = withoutCut(last, piece);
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
	pieces.flatMap((piece) => partsOf(piece.words, (word) => !isKept(word)).map(([from, to]) => pieceOf(piece.words.slice(from, to), piece)));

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
	if (box.x0 > own.x0 + sizeOf(own) / 2 || box.x1 < own.x1 - sizeOf(own) / 2) return false;
	// The surer one can have lost something: a space, letters at one end, or the colon in 10:45. The engine isn't sure of both
	// words when it isn't sure of the space between them.
	const [text, part] = [one, other].map((words) => lettersOnly(words.map(({ text }) => text).join(''))) as [string, string];
	if (one.length !== other.length && text === part && [one, other].every((words) => sureOf(words) >= 20)) {
		// But in 12/12/2026 there is none.
		const isTorn = [one, other].map((words) => words.some(({ text }, i) => i > 0 && /^\d/.test(text) && /\d[/:.,-]$/.test(words[i - 1]!.text)));
		return isTorn[0] === isTorn[1] ? one.length > other.length : !!isTorn[1];
	}
	const isOne = one.length === 1 && other.length === 1;
	const least = Math.min(...one.map(({ confidence }) => confidence), ...other.map(({ confidence }) => confidence));
	const [points, others] = [one, other].map((words) => pointsIn(words[0]!.text)) as [number, number];
	if (isOne && points !== others && least >= 40 && text === part) return points > others;
	if (!one.some(isSure)) return false;
	if (isOne && one[0]!.confidence >= 60 && one[0]!.text.includes(other[0]!.text) && lettersIn(one) > lettersIn(other)) return true;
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

/** A number that stands by itself to the left of its text: 7. or Q7. */
const hangs = (piece: Piece) => piece.words.length === 1 && piece.words[0]!.text.length < 6;
/**
 * Numbers of a list to the left of its text start or end below each other. So whatever stands there is one of them, however
 * unsure the engine is.
 */
export function numbersOfLists(pieces: readonly Piece[]): Piece[] {
	const short = pieces.filter(hangs);
	const known = short.filter(({ words: [word] }) => word!.confidence >= 60 && digitsOf(word!.text));
	return short.filter((piece) => known.filter((one) => Math.abs(one.x0 - piece.x0) < sizeOf(one) / 2 || Math.abs(one.x1 - piece.x1) < sizeOf(one) / 2).length > 1);
}

/**
 * Puts two readings of the same place together. One way of reading loses the numbers of a list when they stand below each
 * other, and the other one words beside lines that aren't level with them. Where both have something, the surer one counts.
 */
export function withMissing(own: readonly Piece[], more: readonly Piece[]): Piece[] {
	const [words, others] = [own, more].map((pieces) => pieces.flatMap((piece) => piece.words.filter(isWord))) as [ReadWord[], ReadWord[]];
	const [ownAt, othersAt] = [finder(words), finder(others)];
	const lineOf = new Map([...own, ...more].flatMap(({ words, line }) => words.map((word) => [word, line])));
	const listed = new Set(numbersOfLists(more).flatMap((piece) => piece.words));
	const instead = new Map<ReadWord, ReadWord[]>();
	const added = new Set<ReadWord>();
	const seen = new Set<ReadWord>();
	for (const one of others) {
		if (seen.has(one)) continue;
		// All that both have there: one can take two words for one.
		let there = [one];
		// The same word there and here is one, however far its box reaches.
		const same = ownAt(there).filter(({ text }) => text === one.text);
		let here = same.length === 1 ? same : [];
		for (let size = here.length ? Infinity : -1; size < here.length + there.length; ) {
			size = here.length + there.length;
			here = ownAt(there);
			if (here.length) there = othersAt(here);
		}
		for (const word of there) seen.add(word);
		const isInLine = [here, there].every((words) => new Set(words.map((word) => lineOf.get(word))).size === 1);
		if (isInLine && isBetter(there, here)) for (const [i, word] of here.entries()) instead.set(word, i ? [] : there);
		else for (const word of there) if ((isSure(word) || listed.has(word)) && !ownAt([word]).length) added.add(word);
	}
	const adding = keepWords(more, (word) => added.has(word));
	const better = own.flatMap((piece) => {
		const words = piece.words.flatMap((word) => instead.get(word) ?? word);
		return words.length ? cutAtGaps(words, piece) : [];
	});
	// What was read there instead goes, such as the dot that was left of a number.
	const taken = finder([...own, ...adding].flatMap((piece) => piece.words));
	const signs = keepWords(more, (word) => isSign(word) && !taken([word]).length);
	return [...(adding.length ? keepWords(better, (word) => !holds(adding, word)) : better), ...adding, ...signs];
}
