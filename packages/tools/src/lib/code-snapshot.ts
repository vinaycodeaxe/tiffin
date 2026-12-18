import { phrase, ToolError } from '@tiffin/core';
import { MAX_AREA, MAX_SIDE } from './creator';
import { segmenter } from './text';
import { fontFor } from './watermark';

export const codeBytes = 16_000;
const padding = 28;
const lineHeight = 34;
const font = fontFor('mono', 22);
const palettes = {
	dark: { paper: '#151928', ink: '#f5f6fa', number: '#a7b4d5', accent: '#9ee3c9' },
	light: { paper: '#f8fafc', ink: '#152039', number: '#475875', accent: '#12684e' }
};

export interface SnapshotSettings {
	palette: keyof typeof palettes;
	wrap: boolean;
	lineNumbers: boolean;
}

interface Row { text: string; line?: number }

/** Unlike prose wrapping, code needs all its blank lines, repeated spaces and leading indentation. */
export function codeLayout(code: string, { wrap, lineNumbers }: SnapshotSettings, measure: (s: string) => number) {
	if (code.length > codeBytes || new TextEncoder().encode(code).length > codeBytes)
		throw new ToolError('Use up to 16 KB of UTF-8 code.');
	if (!code.trim()) throw new ToolError('Enter code to create a snapshot.');
	const lines = code.split(/\r\n?|\n/);
	const gutter = lineNumbers ? Math.ceil(measure(String(lines.length))) + padding : 0;
	const available = wrap ? 960 : MAX_SIDE - 2 * padding - gutter;
	const rows: Row[] = [];
	let widest = 0;
	function add(text: string, line?: number) {
		if ((rows.length + 1) * lineHeight + 2 * padding > MAX_SIDE)
			throw new ToolError('Too many lines for one image. Use a shorter snippet.');
		widest = Math.max(widest, measure(text));
		rows.push({ text, line });
	}
	const seg = segmenter('grapheme');
	for (const [index, source] of lines.entries()) {
		const text = source.replace(/\t/g, '    ');
		const number = lineNumbers ? index + 1 : undefined;
		if (measure(text) <= available) {
			add(text, number);
			continue;
		}
		if (!wrap) throw new ToolError(phrase('Line {index} is too wide. Turn on wrapping or shorten it.', { index: index + 1 }));
		if (!seg) throw new ToolError('This browser cannot wrap joined characters. Turn off wrapping or update your browser.');
		const boundaries = Array.from(seg.segment(text), (part) => part.index);
		boundaries.push(text.length);
		let start = 0;
		while (start + 1 < boundaries.length) {
			let lo = start;
			let hi = boundaries.length - 1;
			while (lo < hi) {
				const mid = Math.ceil((lo + hi) / 2);
				if (measure(text.slice(boundaries[start], boundaries[mid])) <= available) lo = mid;
				else hi = mid - 1;
			}
			if (lo === start) throw new ToolError(phrase('A character on line {index} is too wide to fit.', { index: index + 1 }));
			add(text.slice(boundaries[start], boundaries[lo]), start === 0 ? number : undefined);
			start = lo;
		}
	}
	const width = Math.max(400, Math.ceil(widest) + gutter + 2 * padding);
	const height = 2 * padding + rows.length * lineHeight;
	if (width > MAX_SIDE || width * height > MAX_AREA)
		throw new ToolError('The snapshot exceeds 8 megapixels. Turn on wrapping or use a shorter snippet.');
	return { rows, width, height, gutter };
}

export function drawSnapshot(g: CanvasRenderingContext2D, code: string, settings: SnapshotSettings) {
	const colours = palettes[settings.palette];
	g.textRendering = 'geometricPrecision';
	g.font = font;
	const layout = codeLayout(code, settings, (s) => g.measureText(s).width);
	const { width, height, gutter, rows } = layout;
	g.canvas.width = width;
	g.canvas.height = height;
	g.fillStyle = colours.paper;
	g.fillRect(0, 0, width, height);
	g.fillStyle = colours.accent;
	g.fillRect(0, 0, 6, height);
	g.textRendering = 'geometricPrecision';
	g.font = font;
	g.direction = 'ltr';
	g.textBaseline = 'middle';
	for (const [i, row] of rows.entries()) {
		const y = padding + lineHeight * (i + 0.5);
		if (row.line) {
			g.textAlign = 'right';
			g.fillStyle = colours.number;
			g.fillText(String(row.line), gutter, y);
		}
		g.textAlign = 'left';
		g.fillStyle = colours.ink;
		g.fillText(row.text, padding + gutter, y);
	}
	return { width, height, count: rows.length };
}
