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
