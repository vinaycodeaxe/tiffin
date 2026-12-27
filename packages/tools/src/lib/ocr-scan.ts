/** What a scanned sheet needs: how askew it lay, and whether a reading has all that's printed on it. Pure. */
import type { Pixels } from './ocr-borders';
import { at, hasText, height, isSure, linesOf, middle, piecesOf, sizeOf, type Box, type ReadBlock, type ReadWord } from './ocr-lines';

/** What half of all lines are below, by their length. */
function usual(slopes: readonly { width: number; slope: number }[]): number {
	let half = slopes.reduce((sum, { width }) => sum + width, 0) / 2;
	return [...slopes].sort((a, b) => a.slope - b.slope).find(({ width }) => (half -= width) <= 0)?.slope ?? 0;
}
/** How much the lines fall from left to right, as on a sheet that lay askew on the scanner. */
export function tiltOf(blocks: readonly ReadBlock[]): number {
	const pieces = piecesOf(blocks).filter(({ words }) => words.some(isSure));
	const size = at(pieces.map(sizeOf), 0.5) ?? 0;
	/** Nothing of these hangs below the line, so their lower edges are level. */
	const slopes = (least: number) =>
		pieces.flatMap(({ words }) => {
			const flat = words.filter((word) => isSure(word) && /^[A-IK-PR-Za-ehik-or-xz.:?!'’-]+$/.test(word.text)).map(({ bbox }) => bbox);
			const [first, last] = [flat[0], flat.at(-1)];
			const width = first && last ? middle(last.x0, last.x1) - middle(first.x0, first.x1) : 0;
			return first && last && width > least * size ? [{ width, slope: (last.y1 - first.y1) / width }] : [];
		});
	// Long lines show it best. Both readings have them, so these are three at least.
	const long = slopes(8);
	if (long.length > 4) return Math.abs(usual(long)) > 0.003 ? usual(long) : 0;
	// In tables, rows do. It only matters where the ends of some are no longer level.
	const rows = linesOf(blocks).flatMap((line) => {
		const cells = piecesOf([{ paragraphs: [{ lines: [line] }] }]).filter(({ words }) => words.some(isSure));
		const [first, last] = [cells[0], cells.at(-1)];
		const width = first && last ? middle(last.x0, last.x1) - middle(first.x0, first.x1) : 0;
		return width > 8 * size ? [{ cells, width, slope: (height([last!]) - height([first!])) / width }] : [];
	});
	const tilt = usual(rows);
	if (rows.filter(({ width }) => Math.abs(tilt) * width > size / 2).length < 3) return 0;
	// Two columns that aren't level look the same at first. But their words are level, and further columns aren't lower and lower.
	const off = rows.flatMap(({ cells }) => cells.slice(1, -1).map((cell) => Math.abs(height([cell]) - height([cells[0]!]) - tilt * (middle(cell.x0, cell.x1) - middle(cells[0]!.x0, cells[0]!.x1)))));
	const isEven = off.length > 2 && at(off, 0.7)! < size / 4;
	return isEven || usual(slopes(2)) / tilt > 0.4 ? tilt : 0;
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

/**
 * Whether a reading has everything that's printed on a page: nearly all its words are sure, and they cover nearly all the ink.
 * Words that it missed leave some.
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
