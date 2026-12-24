import { degrees, PDFDocument, PDFName, rgb, setTextRenderingMode, StandardFonts, TextRenderingMode } from '@cantoo/pdf-lib';
import { getDocument, OPS } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { describe, expect, it } from 'vitest';
import { isEmptySheet, isEven } from '../src/lib/pdf-blank';
import { drawings } from '../src/lib/pdf-ops';

/** An A4 sheet at 72 dpi that marks can be put on: one pixel is a point. */
function sheet(paper = 246, unit = 1) {
	const width = Math.round(595 * unit);
	const height = Math.round(842 * unit);
	const data = new Uint8ClampedArray(width * height * 4).fill(paper);
	let seed = 7;
	const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
	const dot = (x: number, y: number, v: number) => {
		if (x < 0 || y < 0 || x >= width || y >= height) return;
		const i = (Math.floor(y) * width + Math.floor(x)) * 4;
		data[i] = data[i + 1] = data[i + 2] = v;
	};
	const each = (paint: (x: number, y: number, v: number) => number) => {
		for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) dot(x, y, paint(x, y, data[(y * width + x) * 4]!));
	};
	const box = (x: number, y: number, w: number, h: number, v: number) => {
		for (let dy = 0; dy < h; dy++) for (let dx = 0; dx < w; dx++) dot(x + dx, y + dy, v);
	};
	const disc = (cx: number, cy: number, r: number, v: number) => each((x, y, old) => (Math.hypot(x - cx, y - cy) <= r ? v : old));
	return { data, width, height, random, each, box, disc, dot };
}

const blank: [string, (s: ReturnType<typeof sheet>) => void][] = [
	['clean paper', () => {}],
	['sensor noise', (s) => s.each((_x, _y, v) => v + (s.random() - 0.5) * 14)],
	['a shadow along the spine', (s) => s.each((x, _y, v) => (x < 70 ? v - (70 - x) * 1.6 : v))],
	['uneven light', (s) => s.each((x, y, v) => v - (x + y) / 40)],
	['the scanner lid around the sheet', (s) => s.each((x, y, v) => (x < 14 || y < 10 || x > s.width - 9 || y > s.height - 16 ? 12 : v))],
	['two punch holes', (s) => (s.disc(34, 308, 8.5, 20), s.disc(34, 534, 8.5, 20))],
	['dust', (s) => {
		for (let i = 0; i < 30; i++) s.box(40 + s.random() * 500, 40 + s.random() * 760, 1 + s.random() * 3, 1 + s.random() * 3, 90);
	}],
	['a streak from dirty glass', (s) => s.box(410, 0, 1, s.height, 120)],
	['print showing through from the back', (s) => {
		for (let y = 80; y < 760; y += 14) for (let x = 60; x < 520; x += 5) s.box(x, y, 3, 6, 228);
	}]
];

const marked: [string, (s: ReturnType<typeof sheet>) => void][] = [
	['only a page number', (s) => s.box(296, 800, 4, 7, 60)],
	['a page number at the very edge', (s) => s.box(296, 826, 5, 7, 60)],
	['a page number whose digits run together', (s) => s.box(290, 790, 11, 9, 60)],
	['a bold page number about as large as a punch hole', (s) => (s.box(560, 400, 6, 14, 60), s.box(566, 403, 8, 11, 60))],
	['a faint pencil line', (s) => s.box(200, 400, 60, 1, 205)],
	['one line of very small print', (s) => {
		for (let i = 0; i < 12; i++) s.box(100 + i * 4, 700, 2, 3, 80);
	}],
	['a pale filled box', (s) => s.box(150, 300, 200, 100, 195)],
	['a photo to the edges', (s) => s.each((x, y) => 60 + ((x * y) % 160))],
	['a dark page', (s) => s.each(() => 30)],
	['ruled lines', (s) => {
		for (let y = 120; y < 760; y += 24) s.box(0, y, s.width, 1, 170);
	}],
	['a signature', (s) => {
		for (let t = 0; t < 400; t++) s.dot(200 + t / 3, 600 + 14 * Math.sin(t / 18), 70);
	}],
	['a stamp by the edge', (s) => s.box(20, 300, 60, 30, 90)]
];

describe('blank pages', () => {
	it.each(blank)('counts a scan with %s as empty', (_, mark) => {
		const s = sheet();
		mark(s);
		expect(isEmptySheet(s)).toBe(true);
	});

	it.each(marked)('keeps a scan with %s', (_, mark) => {
		const s = sheet();
		mark(s);
		expect(isEmptySheet(s)).toBe(false);
	});

	it('works on yellowed paper and on pages drawn smaller to fit', () => {
		const old = sheet(205);
		expect(isEmptySheet(old)).toBe(true);
		old.box(300, 400, 6, 8, 90);
		expect(isEmptySheet(old)).toBe(false);
		const small = sheet(246, 0.5);
		small.disc(17, 154, 4.3, 20);
		expect(isEmptySheet(small, 0.5)).toBe(true);
		small.box(148, 400, 2, 4, 60);
		expect(isEmptySheet(small, 0.5)).toBe(false);
	});

	it('takes one even light colour as an empty page, not a coloured or lightly marked one', () => {
		expect(isEven(sheet(255))).toBe(true);
		expect(isEven(sheet(230))).toBe(true);
		expect(isEven(sheet(180))).toBe(false);
		const s = sheet(255);
		// A 5% grey watermark.
		s.box(200, 300, 100, 20, 243);
		expect(isEven(s)).toBe(false);
	});
});

describe('what a page draws', () => {
	it('lists visible and hidden text, colours, pictures and shapes with their places', async () => {
		const doc = await PDFDocument.create();
		const font = await doc.embedFont(StandardFonts.Helvetica);
		const page = doc.addPage([400, 300]);
		page.drawRectangle({ x: 10, y: 20, width: 100, height: 50, color: rgb(1, 0, 0) });
		page.drawText('Red words', { x: 40, y: 200, size: 20, font, color: rgb(1, 0, 0) });
		page.drawText('Faded', { x: 40, y: 150, size: 20, font, opacity: 0.25 });
		page.pushOperators(setTextRenderingMode(TextRenderingMode.Invisible));
		page.drawText('Searchable only', { x: 40, y: 100, size: 20, font });
		page.pushOperators(setTextRenderingMode(TextRenderingMode.Fill));
		const png = await doc.embedPng('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==');
		page.drawImage(png, { x: 200, y: 100, width: 80, height: 60 });
		page.drawImage(png, { x: 300, y: 50, width: 40, height: 40, rotate: degrees(30) });
		page.setRotation(degrees(90));
		page.node.set(PDFName.of('Annots'), doc.context.obj([]));

		const task = getDocument({ data: await doc.save(), useSystemFonts: false });
		const proxy = await (await task.promise).getPage(1);
		const list = await proxy.getOperatorList();
		const view = proxy.getViewport({ scale: 1 });
		const drawn = drawings(list, OPS as unknown as Record<string, number>, view.transform, view);
		await task.destroy();

		expect(drawn.filter((d) => d.kind === 'text').map((d) => [d.text, d.color, d.opacity])).toEqual([
			['Redwords', '#ff0000', 1], ['Faded', '#000000', 0.25], ['Searchableonly', '#000000', 0]
		]);
		const [straight, turned] = drawn.filter((d) => d.kind === 'picture');
		expect(turned!.upright).toBe(false);
		// The page is shown turned: 300 wide and 400 tall, its left edge along the top.
		expect(straight).toMatchObject({ upright: true, area: { x: 100, y: 200, w: 60, h: 80 } });
		const shape = drawn.find((d) => d.kind === 'shape')!;
		expect(shape.area).toEqual({ x: 20, y: 10, w: 50, h: 100 });
	});
});
