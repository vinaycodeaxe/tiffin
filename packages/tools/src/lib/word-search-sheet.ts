/** A word search as printed: the grid and its word list on one sheet, and the answers on another. */
import { phrase, ToolError } from '@tiffin/core';
import { box, capsule, fitText, line, requireGlyphs, textLines, type Label, type PageArt, type Shape } from './page-art';
import { addSheet, drawArt, printDocument } from './page-pdf';
import { savePdf } from './pdf';
import { MM } from './pdf-crop';
import { pdfTextFonts, type AssetContext, type PdfTextFonts } from './pdf-text';
import { pageSize, type Paper } from './print';
import { wordCells, type Puzzle } from './word-search';

export interface PuzzleStyle {
	paper: Paper;
	landscape: boolean;
	title: string;
	/** A line under the title, for a name, a date or a hint. */
	note: string;
	/** Rules between the letters. */
	ruled: boolean;
}

export interface PuzzleSheets {
	puzzle: PageArt;
	answers: PageArt;
	/** The side of one grid square, in millimetres. */
	cell: number;
}

const ANSWERS = 'Answers';
const LIST_LEADING = 1.55;

export const puzzleTexts = (p: Puzzle, style: PuzzleStyle) => [style.title, style.note, `${style.title} — ${ANSWERS}`, ...p.grid, ...p.words.map((w) => w.text)];

/** Letters sit in the middle of their square, whichever part of the line their script uses. */
function lift(cell: string) {
	if (/[\u0900-\u0dff]/u.test(cell)) return 0.31;
	return cell === cell.toUpperCase() ? 0.36 : 0.26;
}

export function puzzleSheets(p: Puzzle, style: PuzzleStyle, fonts: PdfTextFonts): PuzzleSheets {
	if (style.title.length > 120 || style.note.length > 200) throw new ToolError('Keep the title to 120 characters and the line under it to 200.');
	const { w: width, h: height } = pageSize(style.paper, style.landscape);
	const margin = Math.min(width, height) < 170 ? 10 : 15;
	const inner = width - 2 * margin;

	function heading(title: string) {
		const labels: Label[] = [];
		let y = margin;
		if (title.trim()) {
			const text = fitText(fonts, title.trim(), { width: inner, lines: 2, size: 22, min: 11, bold: true });
			if (!text.fits) throw new ToolError('The title is too long for this paper. Shorten it.');
			labels.push(...textLines(fonts, text, { x: width / 2, y: y + (text.size * 0.8) / MM, align: 'center', bold: true }));
			y += (text.lines.length * text.size * 1.25) / MM + 2;
		}
		if (style.note.trim()) {
			const text = fitText(fonts, style.note.trim(), { width: inner, lines: 2, size: 11, min: 8 });
			if (!text.fits) throw new ToolError('The line under the title is too long for this paper. Shorten it.');
			labels.push(...textLines(fonts, text, { x: margin, y: y + (text.size * 0.9) / MM }));
			y += (text.lines.length * text.size * 1.25) / MM + 3;
		}
		return { labels, bottom: y };
	}
	const head = heading(style.title);
	const answerHead = heading(style.title.trim() ? `${style.title.trim()} — ${ANSWERS}` : ANSWERS);
	// Both sheets keep the grid in the same place, so one can be held over the other.
	const top = Math.max(head.bottom, answerHead.bottom) + 1;
	const tall = height - margin - top;

	/** The word list below the grid or beside it, whichever leaves the larger squares. */
	const words = p.words.map((w) => w.text);
	function arrange(size: number, beside: boolean) {
		const widest = Math.max(0, ...words.map((w) => fonts.measure(w, size))) / MM;
		const row = (size * LIST_LEADING) / MM;
		const column = widest + 7;
		let columns: number;
		if (beside) {
			const fit = Math.max(1, Math.floor(tall / row));
			columns = Math.max(1, Math.ceil(words.length / fit));
		} else columns = Math.max(1, Math.min(6, words.length, Math.floor((inner + 7) / column)));
		const rows = Math.ceil(words.length / columns);
		const listWidth = beside ? columns * column : inner;
		const listHeight = words.length ? rows * row + 5 : 0;
		const w = beside ? inner - listWidth : inner;
		const h = beside ? tall : tall - listHeight;
		const cell = Math.min(w / p.columns, h / p.rows, 14);
		return { size, beside, columns, rows, row, column, cell, listWidth, fits: widest <= inner };
	}
	const choices = [14, 12, 11, 10, 9, 8].map((size) => [arrange(size, false), arrange(size, true)].sort((a, b) => b.cell - a.cell)[0]!);
	// Shrink the word list only while that makes a crowded grid easier to read.
	const plan = choices.find((c) => c.fits && c.cell >= 7) ?? choices.filter((c) => c.fits).sort((a, b) => b.cell - a.cell)[0];
	if (!plan) throw new ToolError('A word is too long to list on this paper. Choose larger paper.');
	const { cell } = plan;
	if (cell < 3) throw new ToolError(
		phrase('The squares would be only {size} mm wide. Use fewer columns and rows, or larger paper.', { size: cell.toFixed(1) })
	);
	const gw = cell * p.columns;
	const gh = cell * p.rows;
	const x0 = plan.beside ? margin + (inner - plan.listWidth - gw) / 2 : (width - gw) / 2;
	const y0 = top;

	const list: Label[] = [];
	const used = plan.columns * plan.column - 7;
	const listX = plan.beside ? width - margin - used : (width - used) / 2;
	const listY = plan.beside ? y0 : y0 + gh + 5;
	words.forEach((text, i) => list.push({
		text, size: plan.size,
		x: listX + Math.floor(i / plan.rows) * plan.column,
		y: listY + (i % plan.rows) * plan.row + (plan.size * 0.95) / MM,
		width: fonts.measure(text, plan.size) / MM
	}));

	const full = cell * 0.62 * MM;
	const sizes = new Map<string, number>();
	const letter = (text: string, i: number, colour: string, bold = false): Label => {
		let size = sizes.get(text);
		if (size === undefined) {
			// Conjuncts with vowel signs can be wider than their square.
			const wide = fonts.measure(text, full, { bold: true }) / MM;
			sizes.set(text, (size = full * Math.min(1, (cell * 0.9) / wide)));
		}
		return {
			text, size, colour, bold, align: 'center',
			x: x0 + ((i % p.columns) + 0.5) * cell,
			y: y0 + (Math.floor(i / p.columns) + 0.5) * cell + (size * lift(text)) / MM,
			width: fonts.measure(text, size, { bold }) / MM
		};
	};
	const rules: Shape[] = [];
	if (style.ruled) rules.push({
		path: [
			...Array.from({ length: p.columns - 1 }, (_, i) => line(x0 + (i + 1) * cell, y0, x0 + (i + 1) * cell, y0 + gh)).flat(),
			...Array.from({ length: p.rows - 1 }, (_, i) => line(x0, y0 + (i + 1) * cell, x0 + gw, y0 + (i + 1) * cell)).flat()
		],
		stroke: '#b9bec8', width: 0.15
	});
	const frame: Shape = { path: box(x0, y0, gw, gh), stroke: '#222222', width: 0.4 };

	const inWord = new Set(p.words.flatMap((w) => wordCells(w, p.columns)));
	const loops = p.words.map((w) => {
		const cells = wordCells(w, p.columns);
		const centre = (i: number): [number, number] => [x0 + ((i % p.columns) + 0.5) * cell, y0 + (Math.floor(i / p.columns) + 0.5) * cell];
		return capsule(...centre(cells[0]!), ...centre(cells.at(-1)!), cell * 0.4);
	});
	return {
		cell,
		puzzle: {
			width, height,
			shapes: [...rules, frame],
			labels: [...head.labels, ...p.grid.map((text, i) => letter(text, i, '#111111')), ...list]
		},
		answers: {
			width, height,
			shapes: [
				...rules,
				...loops.map((path): Shape => ({ path, fill: '#e6eefb' })),
				...loops.map((path): Shape => ({ path, stroke: '#3f69b5', width: Math.min(0.35, cell * 0.05) })),
				frame
			],
			labels: [...answerHead.labels, ...p.grid.map((text, i) => (inWord.has(i) ? letter(text, i, '#111111', true) : letter(text, i, '#8f95a1'))), ...list]
		}
	};
}

export async function puzzleFonts(doc: Parameters<typeof pdfTextFonts>[0], p: Puzzle, style: PuzzleStyle, assets: AssetContext) {
	const texts = puzzleTexts(p, style);
	const fonts = await pdfTextFonts(doc, assets, texts, { bold: true });
	requireGlyphs(fonts, texts);
	return fonts;
}

/** The puzzle on page 1 and its answers on page 2. */
export async function puzzlePdf(p: Puzzle, style: PuzzleStyle, assets: AssetContext): Promise<Uint8Array> {
	const doc = await printDocument(style.title.trim() || 'Word search');
	const fonts = await puzzleFonts(doc, p, style, assets);
	const { puzzle, answers } = puzzleSheets(p, style, fonts);
	for (const art of [puzzle, answers]) drawArt(addSheet(doc, art), art, fonts);
	return savePdf(doc);
}
