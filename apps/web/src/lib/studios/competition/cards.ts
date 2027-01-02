import { ToolError } from '@tiffin/core';
import type { Standing } from '@tiffin/tools/data/standings';
import { fontFor } from '@tiffin/tools/lib/watermark';
import { wrapText } from '@tiffin/tools/lib/wrap';
import { context } from '../publishing/stills.svelte';

const ink = '#101831';
const mint = '#73f6d3';
const paper = '#f8f9ff';
const gold = '#ffd681';

export function background(canvas: HTMLCanvasElement, height: number) {
	const g = context(canvas, 1200, height);
	const wash = g.createLinearGradient(0, 0, 1200, height);
	wash.addColorStop(0, '#272459');
	wash.addColorStop(0.65, ink);
	wash.addColorStop(1, '#133546');
	g.fillStyle = wash;
	g.fillRect(0, 0, 1200, height);
	g.textRendering = 'geometricPrecision';
	g.textBaseline = 'middle';
	g.save();
	g.translate(1040, 48);
	g.rotate(Math.PI / 4);
	for (const colour of [mint, gold, '#a8a2ff']) {
		g.strokeStyle = colour;
		g.lineWidth = 13;
		g.strokeRect(-50, -50, 100, 100);
		g.translate(48, -48);
	}
	g.restore();
	return g;
}

function text(
	g: CanvasRenderingContext2D,
	value: string,
	x: number,
	y: number,
	size: number,
	colour: string,
	align: CanvasTextAlign = 'left'
) {
	g.fillStyle = colour;
	g.font = fontFor('sans-bold', size);
	g.textAlign = align;
	g.fillText(value, x, y);
}

function cell(
	g: CanvasRenderingContext2D,
	value: string,
	x: number,
	y: number,
	width: number,
	align: CanvasTextAlign,
	colour: string,
	wrap = false
) {
	for (let size = 40; size >= 20; size -= 2) {
		g.font = fontFor('sans-bold', size);
		const measure = (s: string) => g.measureText(s).width;
		const lines = wrap && size <= 34 ? wrapText(value, width, measure) : [value];
		if (lines.length > 2 || lines.some((s) => measure(s) > width)) continue;
		for (const [i, line] of lines.entries())
			text(g, line, x, y + (i - (lines.length - 1) / 2) * size * 1.24, size, colour, align);
		return;
	}
	throw new ToolError(
		'A value is too wide for the card. Shorten the team alias or score in the CSV.'
	);
}

export function drawStandings(canvas: HTMLCanvasElement, rows: Standing[]) {
	const g = background(canvas, 304 + 112 * rows.length);
	text(g, 'CTF    /    RESULTS', 64, 61, 28, mint);
	text(g, 'Final standings', 60, 138, 74, paper);
	text(g, 'RANK', 130, 222, 24, mint, 'center');
	text(g, 'TEAM ALIAS', 236, 222, 24, mint);
	text(g, 'SCORE', 1110, 222, 24, mint, 'right');
	for (const [i, row] of rows.entries()) {
		const y = 306 + i * 112;
		const accent =
			row.rank === 1 ? gold : row.rank === 2 ? mint : row.rank === 3 ? '#b9b5ff' : '#dce2f2';
		g.fillStyle = paper;
		g.beginPath();
		g.roundRect(52, y - 50, 1096, 100, 20);
		g.fill();
		g.fillStyle = accent;
		g.beginPath();
		g.roundRect(66, y - 36, 128, 72, 12);
		g.fill();
		cell(g, String(row.rank), 130, y, 116, 'center', ink);
		cell(g, row.alias, 236, y, 600, 'left', ink, true);
		cell(g, row.score, 1110, y, 248, 'right', '#263b78');
	}
}

export function drawScore(canvas: HTMLCanvasElement, points: number, total: number) {
	const g = background(canvas, 630);
	text(g, 'PRIVACY    /    MINI-CTF', 64, 75, 32, mint);
	text(g, 'Practice score', 600, 215, 66, paper, 'center');
	text(g, `${points} / ${total}`, 600, 405, 200, gold, 'center');
	g.fillStyle = mint;
	g.fillRect(514, 562, 172, 10);
}
