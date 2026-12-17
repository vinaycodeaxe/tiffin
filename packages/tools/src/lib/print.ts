import { SHEETS } from './passport';

export const papers = [
	SHEETS.a4,
	{ label: 'A3', w: 297, h: 420 },
	{ label: 'A5', w: 148, h: 210 },
	{ label: 'US Letter', w: 215.9, h: 279.4 },
	SHEETS['4x6'],
	{ label: '8×10 in', w: 203.2, h: 254 }
];
export type Paper = (typeof papers)[number];

export function pageSize(paper: Paper, landscape: boolean) {
	return landscape ? { w: paper.h, h: paper.w } : { w: paper.w, h: paper.h };
}

export function contain(width: number, height: number, boxWidth: number, boxHeight: number) {
	const scale = Math.min(boxWidth / width, boxHeight / height);
	return { width: width * scale, height: height * scale, scale };
}

export interface PrintInput {
	mode: 'pixels' | 'paper' | 'density';
	width: number;
	height: number;
	mmWidth: number;
	mmHeight: number;
	ppi: number;
	paper: Paper;
	landscape: boolean;
	margin: number;
}

const physical = (n: number) => n >= 0.01 && n <= 100_000;
const pixels = (n: number) => Number.isInteger(n) && n > 0 && n <= 1_000_000;

export function printPlan(input: PrintInput) {
	const { mode, paper, landscape, margin } = input;
	let { width, height, mmWidth, mmHeight, ppi } = input;
	const sheet = pageSize(paper, landscape);
	if (!(margin >= 0 && 2 * margin < Math.min(sheet.w, sheet.h)))
		return { error: 'Leave some printable space inside the margins.' } as const;
	if (mode !== 'density' && !(ppi >= 1 && ppi <= 10_000))
		return { error: 'Use a density from 1 to 10,000 PPI.' } as const;
	if ((mode !== 'pixels' && !physical(mmWidth)) || (mode === 'paper' && !physical(mmHeight)))
		return { error: 'Use a print length from 0.01 to 100,000 mm.' } as const;
	if (mode === 'paper') {
		width = Math.round(mmWidth / 25.4 * ppi);
		height = Math.round(mmHeight / 25.4 * ppi);
	}
	if (!pixels(width) || !pixels(height))
		return { error: 'Use whole pixel dimensions from 1 to 1,000,000. Check the print size and density.' } as const;
	if (mode === 'density') ppi = width * 25.4 / mmWidth;
	if (mode !== 'paper') {
		mmWidth = width * 25.4 / ppi;
		mmHeight = height * 25.4 / ppi;
	}
	let a = width;
	let b = height;
	while (b) [a, b] = [b, a % b];
	const fit = contain(width, height, sheet.w - 2 * margin, sheet.h - 2 * margin);
	return {
		width, height, mmWidth, mmHeight, ppi, sheet, fit,
		ratio: `${width / a}:${height / a}`,
		fits: mmWidth <= sheet.w - 2 * margin + 1e-8 && mmHeight <= sheet.h - 2 * margin + 1e-8,
		fitPpi: 25.4 / fit.scale
	};
}

/** Coordinates in PDF points from the top left, shared with the page preview. */
export function contactLayout(paper: Paper, landscape: boolean, columns: number, rows: number, count: number) {
	if (!Number.isInteger(columns) || columns < 1 || columns > 6 || !Number.isInteger(rows) || rows < 1 || rows > 8)
		return { error: 'Choose 1–6 columns and 1–8 rows.' } as const;
	const sheet = pageSize(paper, landscape);
	const width = sheet.w * 72 / 25.4;
	const height = sheet.h * 72 / 25.4;
	const margin = 24;
	const top = 54;
	const gutter = 10;
	const cellW = (width - 2 * margin + gutter) / columns;
	const cellH = (height - top - margin + gutter) / rows;
	const capacity = rows * columns;
	const cells = Array.from({ length: count }, (_, index) => ({
		index,
		x: margin + (index % columns) * cellW,
		y: top + Math.floor((index % capacity) / columns) * cellH,
		width: cellW - gutter,
		height: cellH - gutter - 15
	}));
	return { width, height, margin, pages: Math.ceil(count / capacity), capacity, cells };
}

export type ContactLayout = Exclude<ReturnType<typeof contactLayout>, { error: string }>;
