/** What a scanned sheet needs: how askew it lay, and whether a reading has all that's printed on it. Pure. */
import { at, hasText, isSure, linesOf, middle, piecesOf, sizeOf, type Box, type ReadBlock, type ReadWord } from './ocr-lines';

/** What half of all lines are below, by their length. */
function usual(slopes: readonly { width: number; slope: number }[]): number {
	let half = slopes.reduce((sum, { width }) => sum + width, 0) / 2;
	return [...slopes].sort((a, b) => a.slope - b.slope).find(({ width }) => (half -= width) <= 0)?.slope ?? 0;
}
/** How much the lines fall from left to right, as on a sheet that lay askew on the scanner. */
export function tiltOf(blocks: readonly ReadBlock[]): number {
	const all = piecesOf(blocks).filter(({ words }) => words.some(isSure));
	const size = at(all.map(sizeOf), 0.5) ?? 0;
	// Two readings have most of them twice.
	const places = new Set<string>();
	const pieces = all.filter(({ x0, y0 }) => {
		const [x, y] = [x0 / size, y0 / size].map(Math.round) as [number, number];
		const isNew = ![-1, 0, 1].some((dx) => [-1, 0, 1].some((dy) => places.has(`${x + dx},${y + dy}`)));
		if (isNew) places.add(`${x},${y}`);
		return isNew;
	});
	/** Between the first and the last word of each line. The longer it is, the surer. */
	const slopes = (lines: readonly { words: ReadWord[] }[], isMeant: (word: ReadWord) => boolean, heightOf: (box: Box) => number, least: number) =>
		lines.flatMap(({ words }) => {
			const meant = words.filter((word) => isSure(word) && isMeant(word));
			const [first, last] = [meant[0]?.bbox, meant.at(-1)?.bbox];
			const width = first && last ? middle(last.x0, last.x1) - middle(first.x0, first.x1) : 0;
			return first && last && width > least * size ? [{ width, slope: (heightOf(last) - heightOf(first)) / width }] : [];
		});
	/** Nothing of these hangs below the line. */
	const isFlat = ({ text }: ReadWord) => /^[A-IK-PR-Za-ehik-or-xz.:?!'’-]+$/.test(text);
	const long = slopes(pieces, isFlat, ({ y1 }) => y1, 8);
	if (long.length > 2) return Math.abs(usual(long)) > 0.003 ? usual(long) : 0;
	// Tables have no long lines. But their cells start below each other, further and further left or right on such a sheet.
	const starts = (slope: number) => {
		const count = new Map<number, number>();
		for (const { x0, y0 } of pieces) for (const k of [0, 1]) {
			const place = 2 * Math.floor((x0 + slope * y0) / 4 + k / 2) + k;
			count.set(place, (count.get(place) ?? 0) + 1);
		}
		return [...count.values()].reduce((sum, n) => sum + (n > 3 ? n * n : 0), 0);
	};
	const best = Array.from({ length: 121 }, (_, i) => ({ slope: (i - 60) / 1000, score: starts((i - 60) / 1000) })).sort((a, b) => b.score - a.score || Math.abs(a.slope) - Math.abs(b.slope))[0]!;
	if (best.score > 1.25 * starts(0)) return Math.abs(best.slope) > 0.003 ? best.slope : 0;
	// Or the ends of wide rows are no longer level. In columns that aren't level either, the words of each still are.
	const rows = slopes(linesOf(blocks), () => true, ({ y0, y1 }) => middle(y0, y1), 8);
	const short = usual(slopes(pieces, isFlat, ({ y1 }) => y1, 2));
	const isAskew = rows.length > 2 && Math.abs(usual(rows)) * at(rows.map(({ width }) => width), 0.5)! > size / 2 && short / usual(rows) > 0.4;
	return isAskew ? usual(rows) : 0;
}
/** The words where they would be on a straight page. */
export function straightened(blocks: readonly ReadBlock[], tilt: number): readonly ReadBlock[] {
	if (!tilt) return blocks;
	const turned = ({ x0, y0, x1, y1 }: Box): Box => {
		const [x, y] = [middle(x0, x1), middle(y0, y1)];
		const [w, h] = [(x1 - x0) / 2, Math.max((y1 - y0) / 2 - (Math.abs(tilt) * (x1 - x0)) / 2, (y1 - y0) / 4)];
		const [cx, cy] = [x + tilt * y, y - tilt * x];
		return { x0: cx - w, x1: cx + w, y0: cy - h, y1: cy + h };
	};
	return blocks.map(({ paragraphs }) => ({ paragraphs: paragraphs.map(({ lines }) => ({ lines: lines.map((line) => ({ ...line, words: line.words.map((word) => ({ ...word, place: word.bbox, bbox: turned(word.bbox) })) })) })) }));
}

/** The pixels of a page, as RGBA. */
export interface Pixels {
	data: ArrayLike<number>;
	width: number;
	height: number;
}
/**
 * Whether a reading has everything that's printed on a page: nearly all its words are sure, and they cover nearly all the ink.
 * Words that it missed leave some, and so do borders. A table with borders is what one reading loses most of.
 */
export function isWhole(words: readonly ReadWord[], { data, width, height }: Pixels): boolean {
	const text = words.filter((word) => hasText(word.text));
	const sure = text.filter(({ confidence }) => confidence >= 60);
	if (!sure.length || text.length - sure.length > text.length / 100) return false;
	const covered = new Uint8Array(width * height);
	for (const { bbox } of sure)
		for (let y = Math.max(0, Math.floor(bbox.y0) - 3); y < Math.min(height, bbox.y1 + 3); y++) covered.fill(1, y * width + Math.max(0, Math.floor(bbox.x0) - 3), y * width + Math.min(width, Math.ceil(bbox.x1) + 3));
	let ink = 0;
	let open = 0;
	for (let i = 0; i < covered.length; i++) {
		// Green alone tells well enough how dark it is.
		if (data[i * 4 + 1]! > 140) continue;
		ink++;
		if (!covered[i]) open++;
	}
	return open < 0.03 * ink;
}
