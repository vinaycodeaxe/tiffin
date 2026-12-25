import { PDFDocument, PrintScaling, StandardFonts } from '@cantoo/pdf-lib';
import { describe, expect, it } from 'vitest';
import { capsule, fitText, sheetPapers, svgPath } from '../src/lib/page-art';
import { applyPreset, paperKinds, paperLayout, paperName, paperPresets, type PaperDesign, type PaperKind } from '../src/lib/paper-maker';
import { paperPdf } from '../src/lib/paper-pdf';
import { StandardTextFonts, pdfTextFonts } from '../src/lib/pdf-text';
import { ctx, pdfPlaces, pdfStrokes } from './helpers';

const [a4, a3, a5, letter] = sheetPapers;
const design = (kind: PaperKind, more: Partial<PaperDesign> = {}): PaperDesign => ({
	...applyPreset(kind, paperPresets[kind][0], { paper: a4!, landscape: false }), ...more
});
const distinct = (list: number[]) => [...new Set(list.map((n) => n.toFixed(2)))].map(Number).sort((a, b) => a - b);
const gaps = (list: number[]) => distinct(list).slice(1).map((n, i) => n - distinct(list)[i]!);

describe('paper measured in the finished PDF', { timeout: 60_000 }, () => {
	it('draws whole graph squares of the exact size, centred between the margins', async () => {
		const bytes = await paperPdf(design('graph', { spacing: 5 }), 1, ctx());
		const [page] = await pdfPlaces(bytes);
		expect(page!.width).toBeCloseTo(210, 2);
		expect(page!.height).toBeCloseTo(297, 2);
		const strokes = await pdfStrokes(bytes);
		const upright = strokes.filter((s) => Math.abs(s.x1 - s.x2) < 1e-6);
		const level = strokes.filter((s) => Math.abs(s.y1 - s.y2) < 1e-6);
		// 186 × 273 mm between 12 mm margins holds 37 × 54 squares.
		expect([upright.length, level.length]).toEqual([38, 55]);
		for (const gap of [...gaps(upright.map((s) => s.x1)), ...gaps(level.map((s) => s.y1))]) expect(gap).toBeCloseTo(5, 1);
		const xs = upright.map((s) => s.x1);
		expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(185, 2);
		expect(Math.min(...xs)).toBeCloseTo(210 - Math.max(...xs), 2);
		for (const s of upright) expect([s.y1, s.y2].sort((a, b) => a - b)[1]! - Math.min(s.y1, s.y2)).toBeCloseTo(270, 2);
	});

	it('ends millimetre paper on heavy lines and draws them wider', async () => {
		const strokes = await pdfStrokes(await paperPdf(design('graph', { ...paperPresets.graph[2] }), 1, ctx()));
		const upright = strokes.filter((s) => Math.abs(s.x1 - s.x2) < 1e-6);
		expect(upright).toHaveLength(181);
		const widths = distinct(upright.map((s) => s.width * 100));
		expect(widths).toHaveLength(3);
		const heavy = upright.filter((s) => s.width * 100 > widths[1]! + 1).map((s) => s.x1);
		for (const gap of gaps(heavy)) expect(gap).toBeCloseTo(10, 1);
		expect(Math.min(...heavy)).toBeCloseTo(Math.min(...upright.map((s) => s.x1)), 3);
		expect(Math.max(...heavy)).toBeCloseTo(Math.max(...upright.map((s) => s.x1)), 3);
	});

	it('keeps every side of an isometric triangle the same length', () => {
		const layout = paperLayout(design('isometric', { spacing: 10, dotted: true }));
		const dots = layout.shapes[0]!.path.filter((p) => p[0] === 'M').map((p) => [p[1]!, p[2]!] as [number, number]);
		const [x, y] = dots[30]!;
		const near = dots.map(([a, b]) => Math.hypot(a - x, b - y)).filter((n) => n > 0.1 && n < 10.5);
		expect(near.length).toBeGreaterThanOrEqual(4);
		for (const n of near) expect(n).toBeCloseTo(10, 6);
		// Lines meet at those corners, and none leaves the frame.
		const lines = paperLayout(design('isometric', { spacing: 10 })).shapes[0]!.path;
		const inside = (n: number, low: number, high: number) => n >= low - 1e-6 && n <= high + 1e-6;
		expect(lines.filter((p) => p[0] !== 'Z' && !(inside(p[1], 12, 198) && inside(p[2], 12, 285)))).toEqual([]);
	});

	it('spaces staves, piano pairs and tab lines as set', () => {
		const rows = (d: PaperDesign) => distinct(paperLayout(d).shapes[0]!.path.filter((p) => p[0] === 'M').map((p) => p[2]!));
		const single = rows(design('music', { spacing: 2, gap: 10 }));
		expect(single.length % 5).toBe(0);
		expect(single[4]! - single[0]!).toBeCloseTo(8, 2);
		expect(single[5]! - single[4]!).toBeCloseTo(10, 2);
		const tab = rows(design('music', { spacing: 3, gap: 12, staff: 'tab' }));
		expect(tab[5]! - tab[0]!).toBeCloseTo(15, 2);
		const piano = rows(design('music', { spacing: 2, gap: 10, staff: 'piano' }));
		expect(piano[5]! - piano[4]!).toBeCloseTo(10, 2);
		expect(piano[10]! - piano[9]!).toBeCloseTo(16, 2);
	});

	it('gives handwriting rows their letter height and room for tails and vowel signs', () => {
		const [outer, mid, base] = paperLayout(design('latin', { spacing: 8, gap: 6 })).shapes;
		const y = (shape: typeof outer) => shape!.path.filter((p) => p[0] === 'M').map((p) => p[2]!);
		expect(y(base)[0]! - y(mid)[0]!).toBeCloseTo(8, 6);
		expect(mid!.dash).toBeTruthy();
		expect(y(outer)[1]! - y(outer)[0]!).toBeCloseTo(24, 6);
		expect(y(outer)[2]! - y(outer)[1]!).toBeCloseTo(6, 6);
		const [signs, stand, head] = paperLayout(design('devanagari', { spacing: 10, gap: 3 })).shapes;
		expect(y(stand)[0]! - y(head)[0]!).toBeCloseTo(10, 6);
		expect(y(head)[0]! - y(signs)[0]!).toBeCloseTo(5, 6);
		expect(head!.width!).toBeGreaterThan(stand!.width!);
	});

	it('leans slant lines at the chosen angle and keeps them inside their row', () => {
		const layout = paperLayout(design('latin', { spacing: 5, gap: 5, slant: 55 }));
		const path = layout.shapes[0]!.path;
		const full: number[] = [];
		for (let i = 0; i < path.length; i += 2) {
			const [, x1, y1] = path[i] as [string, number, number];
			const [, x2, y2] = path[i + 1] as [string, number, number];
			full.push((Math.atan2(y1 - y2, x2 - x1) * 180) / Math.PI);
			expect(Math.min(x1, x2)).toBeGreaterThanOrEqual(12 - 1e-6);
			expect(Math.max(x1, x2)).toBeLessThanOrEqual(198 + 1e-6);
		}
		for (const angle of full) expect(angle).toBeCloseTo(55, 6);
	});

	it('repeats one drawing on every page and asks for actual size', async () => {
		const one = await paperPdf(design('dots'), 1, ctx());
		const many = await paperPdf(design('dots', { heading: 'नाम: ________' }), 40, ctx());
		const doc = await PDFDocument.load(many);
		expect(doc.getPageCount()).toBe(40);
		expect(many.length).toBeLessThan(one.length + 60_000);
		expect(doc.catalog.getViewerPreferences()?.getPrintScaling()).toBe(PrintScaling.None);
		const pages = await pdfPlaces(many);
		expect(pages.map((p) => p.text.map((t) => t.str).join(''))).toEqual(Array(40).fill('नाम: ________'));
	});

	it('measures 5 cm for the check line, above the bottom margin and clear of the pattern', async () => {
		const strokes = await pdfStrokes(await paperPdf(design('ruled', { check: true }), 1, ctx()));
		const check = strokes[0]!;
		expect(check.x2 - check.x1).toBeCloseTo(50, 2);
		expect(check.y1).toBeLessThan(285);
		expect(Math.max(...strokes.slice(3).map((s) => s.y1))).toBeLessThan(check.y1 - 2);
	});
});

describe('paper settings', { timeout: 60_000 }, () => {
	it('lays out every preset on every sheet, both ways round', () => {
		for (const { id } of paperKinds) for (const preset of paperPresets[id]) for (const paper of sheetPapers) for (const landscape of [false, true]) {
			const layout = paperLayout(applyPreset(id, preset, { paper, landscape }));
			expect(layout.shapes.length, `${id} ${preset.label} ${paper.label}`).toBeGreaterThan(0);
			const outside = layout.shapes.flatMap((s) => s.path).filter((step) => step[0] !== 'Z' && (step[1] < 0 || step[1] > layout.width || step[2] < 0 || step[2] > layout.height));
			expect(outside, `${id} ${preset.label} ${paper.label}`).toEqual([]);
		}
	});

	it('says what to change when nothing fits or a value is out of range', () => {
		expect(() => paperLayout(design('graph', { left: 100, right: 100, spacing: 20 }))).toThrow('Nothing fits');
		expect(() => paperLayout(design('devanagari', { spacing: 40, top: 100, bottom: 100, paper: a5! }))).toThrow('Nothing fits');
		expect(() => paperLayout(design('graph', { spacing: 0.5 }))).toThrow('from 1 to 50 mm');
		expect(() => paperLayout(design('graph', { spacing: NaN }))).toThrow('from 1 to 50 mm');
		expect(() => paperLayout(design('ruled', { rule: 5 }))).toThrow('margin line');
		expect(() => paperLayout(design('graph', { colour: '#12' }))).toThrow('six digits');
	});

	it('shrinks a long heading, and refuses one that would run off the page', async () => {
		const fonts = new StandardTextFonts(await PDFDocument.create());
		const at = (heading: string) => paperLayout(design('ruled', { heading, paper: a5! }), fonts).labels[0]!;
		expect(at('Name: ______').size).toBe(12);
		const long = at('Name: ____________________   Class: __________   Date: ____________________');
		expect(long.size).toBeLessThan(12);
		expect(long.width!).toBeLessThanOrEqual(124 + 1e-6);
		expect(() => at('W'.repeat(120))).toThrow('too long');
		await expect(paperPdf(design('ruled', { heading: 'שם: ____ 2026' }), 1, ctx())).rejects.toThrow('right to left');
	});

	it('names files after the paper', () => {
		expect(paperName(design('graph', { spacing: 6.35, paper: letter! }))).toBe('graph-paper-6-35mm-us-letter.pdf');
		expect(paperName(design('devanagari', { spacing: 10, paper: a3! }))).toBe('devanagari-handwriting-paper-10mm-a3.pdf');
	});
});

describe('page art', { timeout: 60_000 }, () => {
	it('outlines a thick round-ended line at the given distance all the way round', () => {
		const r = 2;
		const [ax, ay, bx, by] = [10, 10, 16, 18];
		const length = Math.hypot(bx - ax, by - ay);
		for (const [step, ...at] of capsule(ax, ay, bx, by, r)) {
			if (step === 'Z') continue;
			const [x, y] = at.slice(-2) as [number, number];
			const t = Math.min(1, Math.max(0, ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / length ** 2));
			expect(Math.hypot(x - ax - t * (bx - ax), y - ay - t * (by - ay))).toBeCloseTo(r, 6);
		}
		expect(svgPath(capsule(1, 1, 1, 1, 1))).toMatch(/^M1 2L1 2C.*Z$/);
	});

	it('fits text to its box without splitting a word unless there is no other way', async () => {
		const doc = await PDFDocument.create();
		const fonts = new StandardTextFonts(doc);
		const helvetica = doc.embedStandardFont(StandardFonts.Helvetica);
		const name = 'Venkatanarasimharajuvaripeta Subrahmanyeswara Rao';
		const one = fitText(fonts, name, { width: 100, lines: 1, size: 36, min: 10 });
		expect(one).toMatchObject({ fits: true, lines: [name] });
		// Half a point more would be too wide.
		expect(helvetica.widthOfTextAtSize(name, one.size)).toBeLessThanOrEqual((100 * 72) / 25.4);
		expect(helvetica.widthOfTextAtSize(name, one.size + 0.5)).toBeGreaterThan((100 * 72) / 25.4);
		const two = fitText(fonts, name, { width: 100, lines: 2, size: 36, min: 10 });
		expect(two.size).toBeGreaterThan(one.size);
		expect(two.lines.join(' ')).toBe(name);
		expect(fitText(fonts, 'x'.repeat(200), { width: 50, lines: 2, size: 20, min: 12 }).fits).toBe(false);
		expect(fitText(fonts, 'Short', { width: 100, size: 20, min: 8 })).toEqual({ size: 20, lines: ['Short'], fits: true });
	});

	it('measures Indian scripts as shaped, not letter by letter', async () => {
		const fonts = await pdfTextFonts(await PDFDocument.create(), ctx(), ['क्षत्रिय']);
		const fitted = fitText(fonts, 'क्षत्रिय', { width: 20, lines: 1, size: 60, min: 6 });
		expect(fitted.fits).toBe(true);
		expect((fonts.measure('क्षत्रिय', fitted.size) * 25.4) / 72).toBeLessThanOrEqual(20);
		expect((fonts.measure('क्षत्रिय', fitted.size + 0.5) * 25.4) / 72).toBeGreaterThan(20);
	});
});
