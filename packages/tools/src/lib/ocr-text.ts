/** Text read from a picture, as paragraphs for a document. Pure: the engine and the file are elsewhere. */
interface Box {
	x0: number;
	y0: number;
	x1: number;
	y1: number;
}
interface ReadLine {
	text: string;
	bbox: Box;
	words: { text: string; bbox: Box }[];
}
/** What the engine finds on a page. Its blocks, such as columns, are in reading order. */
export interface ReadBlock {
	paragraphs: { lines: ReadLine[] }[];
}

const ITEM = /^(?:[•●▪◦*–—-]|\(?(?:\d{1,3}|[a-z]|[ivx]{1,4})[.)])\s/i;
/** Words far apart in one line are cells of a table, or a label and its value. */
const isRow = ({ words, bbox }: ReadLine) => words.some((word, i) => i > 0 && word.bbox.x0 - words[i - 1]!.bbox.x1 > 2 * (bbox.y1 - bbox.y0));

/** A line up to a wide gap, or what comes after one. */
interface Stretch extends Box {
	words: number;
}
function stretches({ bbox, words }: ReadLine): Stretch[] {
	const parts: Stretch[] = [];
	for (const { bbox: word } of words) {
		const last = parts.at(-1);
		if (last && word.x0 - last.x1 <= bbox.y1 - bbox.y0) Object.assign(last, { x1: word.x1, words: last.words + 1 });
		else parts.push({ ...word, y0: bbox.y0, y1: bbox.y1, words: 1 });
	}
	return parts;
}

/**
 * Does the page have columns of running text, as newspapers and question papers do? Each has to be read from top to
 * bottom then. Labels with their values, and the cells of a table, are read across: their lines are short on one side.
 */
export function hasColumns(blocks: readonly ReadBlock[]): boolean {
	const all = blocks.flatMap((block) => block.paragraphs.flatMap((paragraph) => paragraph.lines.flatMap(stretches)));
	const isText = (side: Stretch[]) => {
		const long = side.filter(({ words }) => words >= 5).length;
		return side.length >= 6 && long >= 3 && long >= side.length / 8;
	};
	// Every place where some text starts could be the left edge of a column.
	return [...new Set(all.map(({ x0 }) => x0))].some((edge) => {
		const left = all.filter(({ x1 }) => x1 <= edge);
		const right = all.filter(({ x0 }) => x0 >= edge);
		if (!isText(left) || !isText(right)) return false;
		// Only as far down the page as there is text on both sides, and a line more.
		const top = Math.max(Math.min(...left.map(({ y0 }) => y0)), Math.min(...right.map(({ y0 }) => y0)));
		const bottom = Math.min(Math.max(...left.map(({ y1 }) => y1)), Math.max(...right.map(({ y1 }) => y1)));
		const beside = (side: Stretch[]) => side.filter(({ y0, y1 }) => 2 * y1 - y0 > top && 2 * y0 - y1 < bottom);
		const across = all.filter(({ x0, x1, y0, y1 }) => x0 < edge && x1 > edge && y0 >= top && y1 <= bottom).length;
		return isText(beside(left)) && isText(beside(right)) && across <= (beside(left).length + beside(right).length) / 10;
	});
}

interface ReadPage {
	text: string;
	confidence: number;
	blocks: ReadBlock[] | null;
}
/**
 * Reads a page as one column (mode 4), so that labels stay with their values and rows of a table in one piece. Real
 * columns need the engine's own idea of the layout (3). That one splits rows and can lose short ones, so it has to find
 * about as many words.
 */
export async function readPage(read: (mode: '3' | '4') => Promise<ReadPage>): Promise<ReadPage> {
	const page = await read('4');
	if (!hasColumns(page.blocks ?? [])) return page;
	const columns = await read('3');
	const count = ({ text }: ReadPage) => text.match(/\S+/g)?.length ?? 0;
	return count(columns) >= 0.9 * count(page) ? columns : page;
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
