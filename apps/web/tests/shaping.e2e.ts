import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PDFDocument } from '@cantoo/pdf-lib';
import { pdfTextFonts } from '../../../packages/tools/src/lib/pdf-text';
import { assetUrl, fontFile, serveFonts } from '../../../packages/tools/test/assets';
import { downloaded, expect, makePdf, pdfFile, test } from './fixtures';
import { pdfjsText } from './formats';
import { vendorFile } from './hosting';

// Text in the PDFs Tiffin makes is shaped by HarfBuzz (packages/tools/src/lib/shaped-text.ts). Here pdf.js
// renders such PDFs in the browser, next to the browser's own shaping of the same text in the same font.

const fromTools = createRequire(
	join(dirname(fileURLToPath(import.meta.url)), '../../../packages/tools/package.json')
);
const PDFJS = dirname(fromTools.resolve('pdfjs-dist/package.json'));

interface Case {
	text: string;
	/** Site path of the font that draws it. */
	font: string;
}

const CASES: Case[] = [
	{ text: 'क्षत्रिय हिन्दी श्री प्रार्थना', font: '/vendor/fonts/NotoSansDevanagari-Regular.ttf' },
	{ text: 'বাংলা কোথায় যৌথ', font: '/vendor/fonts/NotoSansBengali-Regular.ttf' },
	{ text: 'ਪੰਜਾਬੀ ਗੁਰਮੁਖੀ', font: '/vendor/fonts/NotoSansGurmukhi-Regular.ttf' },
	{ text: 'ગુજરાતી ક્ષ', font: '/vendor/fonts/NotoSansGujarati-Regular.ttf' },
	{ text: 'ଓଡ଼ିଆ କୋଣ', font: '/vendor/fonts/NotoSansOriya-Regular.ttf' },
	{ text: 'தமிழ் கொடு கௌரவம்', font: '/vendor/fonts/NotoSansTamil-Regular.ttf' },
	{ text: 'తెలుగు క్ష్మ', font: '/vendor/fonts/NotoSansTelugu-Regular.ttf' },
	{ text: 'ಕನ್ನಡ ಕ್ಷೇತ್ರ', font: '/vendor/fonts/NotoSansKannada-Regular.ttf' },
	{ text: 'മലയാളം കൊണ്ട്', font: '/vendor/fonts/NotoSansMalayalam-Regular.ttf' }
];
const SIZE = 40;
const X = 20;
const BASELINE = 40;
const HEIGHT = 110;
/** Pixels per PDF point in the comparison. */
const SCALE = 2;
/** The score a page needs to count as drawn the way the browser draws it. */
const PASS = 0.95;

/**
 * Text the browser only draws right if it paints HarfBuzz's vertical glyph offsets: GPOS lifts this nukta
 * 108 units onto its letter. WebKit's Linux port draws it unlifted (in HTML as in canvas), so a browser that
 * does that is no reference for text with such offsets; Chromium and macOS's WebKit check those.
 */
const LIFT_PROBE: Case = { text: 'য়', font: '/vendor/fonts/NotoSansBengali-Regular.ttf' };

/** What HarfBuzz makes of a case, in pixels at the comparison's scale. */
interface Layout {
	width: number;
	/** The largest vertical offset of a glyph. */
	lift: number;
	/** How far the ink reaches below the baseline, and how far it would without the vertical offsets. */
	depth: number;
	unliftedDepth: number;
}

interface HarfBuzz {
	Blob: new (data: Uint8Array) => object;
	Face: new (blob: object, index: number) => { upem: number };
	Font: new (face: object) => {
		glyphExtents(glyph: number): { yBearing: number; height: number } | undefined;
	};
	Buffer: new () => {
		addText(text: string): void;
		guessSegmentProperties(): void;
		getGlyphInfos(): { codepoint: number }[];
		getGlyphPositions(): { xAdvance: number; yOffset: number }[];
	};
	shape(font: object, buffer: object): void;
}

async function layout(c: Case): Promise<Layout> {
	const hb = (await import(assetUrl('/vendor/harfbuzz/index.mjs'))) as HarfBuzz;
	const face = new hb.Face(new hb.Blob(readFileSync(fontFile(c.font))), 0);
	const font = new hb.Font(face);
	const buffer = new hb.Buffer();
	buffer.addText(c.text);
	buffer.guessSegmentProperties();
	hb.shape(font, buffer);
	const px = (SIZE * SCALE) / face.upem;
	const positions = buffer.getGlyphPositions();
	const glyphs = buffer.getGlyphInfos().map((g, i) => {
		const extents = font.glyphExtents(g.codepoint);
		return {
			advance: positions[i]!.xAdvance * px,
			lift: positions[i]!.yOffset * px,
			bottom: extents ? (extents.yBearing + extents.height) * px : 0
		};
	});
	return {
		width: glyphs.reduce((w, g) => w + g.advance, 0),
		lift: Math.max(0, ...glyphs.map((g) => Math.abs(g.lift))),
		depth: -Math.min(0, ...glyphs.map((g) => g.bottom + g.lift)),
		unliftedDepth: -Math.min(0, ...glyphs.map((g) => g.bottom))
	};
}

/** One page per case, drawn by Tiffin (or, as a control, by pdf-lib without shaping). */
async function goldenPdf(cases: Case[], shaped = true): Promise<Uint8Array> {
	const doc = await PDFDocument.create();
	if (shaped) {
		serveFonts();
		const fonts = await pdfTextFonts(
			doc,
			{ assetUrl },
			cases.map((c) => c.text),
			{ mode: 'shaped' }
		);
		for (const c of cases) {
			const page = doc.addPage([fonts.measure(c.text, SIZE) + X * 2, HEIGHT]);
			fonts.draw(page, c.text, { x: X, y: BASELINE, size: SIZE });
		}
	} else {
		doc.registerFontkit(
			fromTools('@cantoo/fontkit') as Parameters<PDFDocument['registerFontkit']>[0]
		);
		for (const c of cases) {
			const font = await doc.embedFont(readFileSync(fontFile(c.font)), { subset: true });
			doc
				.addPage([font.widthOfTextAtSize(c.text, SIZE) + X * 2, HEIGHT])
				.drawText(c.text, { x: X, y: BASELINE, size: SIZE, font });
		}
	}
	return doc.save();
}

interface Comparison {
	/** null where this browser can't draw the case itself (see LIFT_PROBE). */
	score: number | null;
	/** The browser's width for the text, and whether its font face was ready. */
	width: number;
	fontReady: boolean;
	/** Where wanted and the score is below PASS: a PNG of pdf.js's ink (red) over the browser's (blue). */
	overlay?: string;
}

/**
 * How alike pdf.js's rendering of each page and the browser's fillText of the same text are, where they
 * differ most: in each vertical strip half an em wide, the share of ink in either that has ink in the other
 * within a pixel; the lowest share (1 = the same). A misplaced vowel sign or a missing conjunct shows up
 * in its strip even when the rest of the line matches. Checks that the browser drew with the bundled font,
 * at HarfBuzz's widths.
 */
async function similarity(
	page: import('@playwright/test').Page,
	pdf: Uint8Array,
	cases: Case[],
	overlays = true
): Promise<(number | null)[]> {
	await page.route('**/__shaping/', (r) =>
		r.fulfill({
			contentType: 'text/html',
			body: '<!doctype html><html data-ready><meta charset="utf-8"><title>Shaping</title></html>'
		})
	);
	await page.route('**/__shaping/pdf.mjs', (r) =>
		r.fulfill({
			contentType: 'text/javascript',
			body: readFileSync(join(PDFJS, 'build/pdf.min.mjs'))
		})
	);
	await page.route('**/__shaping/pdf.worker.mjs', (r) =>
		r.fulfill({
			contentType: 'text/javascript',
			body: readFileSync(join(PDFJS, 'build/pdf.worker.min.mjs'))
		})
	);
	await page.goto('__shaping/');
	const layouts = await Promise.all(cases.map(layout));
	const results: Comparison[] = await page.evaluate(
		async ({ pdf, cases, layouts, probe, size, scale, x, baseline, pass, overlays }) => {
			const pdfjs = (await import(
				new URL('pdf.mjs', location.href).href
			)) as typeof import('pdfjs-dist/legacy/build/pdf.mjs');
			pdfjs.GlobalWorkerOptions.workerSrc = new URL('pdf.worker.mjs', location.href).href;
			const task = pdfjs.getDocument({ data: Uint8Array.from(atob(pdf), (c) => c.charCodeAt(0)) });
			const doc = await task.promise;
			const fontFace = async (name: string, c: { font: string }) => {
				const face = new FontFace(name, `url(${new URL(`..${c.font}`, location.href).href})`);
				document.fonts.add(await face.load());
				return `${size * scale}px ${name}`;
			};
			const canvas = (w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] => {
				const el = document.createElement('canvas');
				el.width = w;
				el.height = h;
				const ctx = el.getContext('2d', { willReadFrequently: true })!;
				ctx.fillStyle = '#fff';
				ctx.fillRect(0, 0, w, h);
				return [el, ctx];
			};
			const ink = (ctx: CanvasRenderingContext2D, w: number, h: number) => {
				const d = ctx.getImageData(0, 0, w, h).data;
				const m = new Uint8Array(w * h);
				for (let i = 0; i < w * h; i++)
					m[i] = d[i * 4]! + d[i * 4 + 1]! + d[i * 4 + 2]! < 384 ? 1 : 0;
				return m;
			};
			// The browser's own text, at exact glyph advances: headless Chromium on Linux hints fully and
			// rounds every advance to a whole pixel otherwise, which drifts a line by pixels.
			const draw = (
				ctx: CanvasRenderingContext2D,
				font: string,
				text: string,
				left: number,
				y: number
			) => {
				ctx.textRendering = 'geometricPrecision';
				ctx.fillStyle = '#000';
				ctx.font = font;
				ctx.fillText(text, left, y);
				return ctx.measureText(text).width;
			};
			const near = (m: Uint8Array, w: number, h: number, px: number, py: number) => {
				for (let dy = -1; dy <= 1; dy++)
					for (let dx = -1; dx <= 1; dx++) {
						const xx = px + dx;
						const yy = py + dy;
						if (xx >= 0 && yy >= 0 && xx < w && yy < h && m[yy * w + xx]) return true;
					}
				return false;
			};

			// Does this browser paint vertical glyph offsets? Its ink reaches as deep as HarfBuzz's if so.
			const probeWidth = Math.ceil(probe.layout.width) + 40;
			const [, probeCtx] = canvas(probeWidth, 200);
			draw(probeCtx, await fontFace('probe', probe), probe.text, 20, 100);
			let lowest = 0;
			ink(probeCtx, probeWidth, 200).forEach((v, k) => {
				if (v) lowest = Math.floor(k / probeWidth);
			});
			const depth = lowest + 1 - 100;
			const paintsLifts =
				Math.abs(depth - probe.layout.depth) < Math.abs(depth - probe.layout.unliftedDepth);

			const results: Comparison[] = [];
			for (const [i, c] of cases.entries()) {
				const font = await fontFace(`ref${i}`, c);
				await document.fonts.load(font, c.text);
				const fontReady = document.fonts.check(font, c.text);
				const page = await doc.getPage(i + 1);
				const viewport = page.getViewport({ scale });
				const w = Math.ceil(viewport.width);
				const h = Math.ceil(viewport.height);
				const [pdfCanvas, pdfCtx] = canvas(w, h);
				await page.render({ canvas: pdfCanvas, viewport }).promise;
				const [, refCtx] = canvas(w, h);
				const width = draw(refCtx, font, c.text, x * scale, h - baseline * scale);
				if (layouts[i]!.lift >= 1 && !paintsLifts) {
					results.push({ score: null, width, fontReady });
					continue;
				}
				const a = ink(pdfCtx, w, h);
				const b = ink(refCtx, w, h);
				const strip = (size * scale) / 2;
				let worst = 1;
				for (let left = 0; left < w; left += strip) {
					let hit = 0;
					let total = 0;
					for (let py = 0; py < h; py++)
						for (let px = Math.floor(left); px < Math.min(w, Math.floor(left + strip)); px++) {
							const k = py * w + px;
							if (a[k]) {
								total++;
								if (near(b, w, h, px, py)) hit++;
							}
							if (b[k]) {
								total++;
								if (near(a, w, h, px, py)) hit++;
							}
						}
					// Strips with hardly any ink (spaces, margins) say nothing.
					if (total > strip * 4) worst = Math.min(worst, hit / total);
				}
				let overlay: string | undefined;
				if (overlays && worst < pass) {
					const [el, ctx] = canvas(w, h);
					const image = ctx.getImageData(0, 0, w, h);
					for (let k = 0; k < w * h; k++)
						if (a[k] || b[k])
							image.data.set(a[k] && b[k] ? [0, 0, 0] : a[k] ? [230, 0, 0] : [0, 90, 255], k * 4);
					ctx.putImageData(image, 0, 0);
					overlay = el.toDataURL('image/png');
				}
				results.push({ score: worst, width, fontReady, overlay });
			}
			await task.destroy();
			return results;
		},
		{
			pdf: Buffer.from(pdf).toString('base64'),
			// The page loads the fonts from the build, where vendored files carry their folder's hash.
			cases: cases.map((c) => ({ ...c, font: vendorFile(c.font) })),
			layouts,
			probe: { ...LIFT_PROBE, font: vendorFile(LIFT_PROBE.font), layout: await layout(LIFT_PROBE) },
			size: SIZE,
			scale: SCALE,
			x: X,
			baseline: BASELINE,
			pass: PASS,
			overlays
		}
	);
	const info = test.info();
	for (const [i, r] of results.entries()) {
		const c = cases[i]!;
		expect(r.fontReady, `${c.font} is ready`).toBe(true);
		// A fallback font, or advances rounded to whole pixels, would show here first.
		expect(
			Math.abs(r.width - layouts[i]!.width),
			`${c.text} is as wide as HarfBuzz lays it out`
		).toBeLessThan(layouts[i]!.width * 0.002);
		if (r.overlay)
			await info.attach(`case ${i}: pdf.js red, browser blue`, {
				body: Buffer.from(r.overlay.split(',')[1]!, 'base64'),
				contentType: 'image/png'
			});
		if (r.score === null)
			info.annotations.push({
				type: 'not compared',
				description: `${c.text}: this browser doesn't paint vertical glyph offsets`
			});
	}
	return results.map((r) => r.score);
}

test.describe('shaped text in PDFs', () => {
	test('renders India’s scripts as the browser shapes them', async ({ page }) => {
		test.setTimeout(120_000);
		const scores = await similarity(page, await goldenPdf(CASES), CASES);
		for (const [i, score] of scores.entries())
			if (score !== null) expect(score, CASES[i]!.text).toBeGreaterThan(PASS);
	});

	test('the comparison catches unshaped text', async ({ page }) => {
		// pdf-lib draws without GPOS: lines drift after a kerned conjunct or vowel sign (Devanagari, Tamil),
		// and a nukta stays where it starts (Bengali). Each fails the comparison, the drift by far.
		const control = [
			{ ...CASES[0]!, below: 0.85 },
			{ ...CASES[5]!, below: 0.85 },
			{ ...CASES[1]!, below: PASS }
		];
		const scores = await similarity(page, await goldenPdf(control, false), control, false);
		for (const [i, score] of scores.entries())
			if (score !== null) expect(score, control[i]!.text).toBeLessThan(control[i]!.below);
	});

	test('CSV to PDF shapes text in the tool worker', async ({ page }) => {
		const rows = [
			['नाम', 'शहर'],
			['प्रिया क्षत्रिय', 'पुणे'],
			['தமிழ்ச்செல்வி', 'சென்னை']
		];
		await page.goto('tools/csv-to-pdf');
		const csv = Buffer.from(rows.map((r) => r.join(',')).join('\n'));
		await page
			.locator('input[type=file]')
			.first()
			.setInputFiles([{ name: 'people.csv', mimeType: 'text/csv', buffer: csv }]);
		await page.getByRole('button', { name: 'CSV to PDF', exact: true }).click();
		const [download] = await Promise.all([
			page.waitForEvent('download'),
			page.getByRole('button', { name: 'Download', exact: true }).click()
		]);
		const text = await pdfjsText(await downloaded(download));
		for (const r of rows) expect(text).toContain(r.join(' '));
	});

	test('Fill & sign writes Hindi in a form and as typed text', async ({ page }) => {
		await page.goto('tools/fill-sign-pdf');
		await page
			.locator('input[type=file]')
			.first()
			.setInputFiles([pdfFile('form.pdf', await makePdf(['Application'], { form: true }))]);
		await page.getByLabel('full_name', { exact: true }).fill('प्रिया क्षत्रिय');
		await page
			.getByRole('toolbar', { name: 'Editing tools' })
			.getByRole('button', { name: 'Text', exact: true })
			.click();
		await page.getByRole('region', { name: 'Page 1' }).click({ position: { x: 40, y: 30 } });
		await page.getByRole('textbox', { name: 'Text on page 1' }).fill('हस्ताक्षर: தமிழ்ச்செல்வி');
		const [download] = await Promise.all([
			page.waitForEvent('download'),
			page.getByRole('button', { name: 'Save PDF' }).click()
		]);
		const text = await pdfjsText(await downloaded(download));
		expect(text).toContain('प्रिया क्षत्रिय');
		expect(text).toContain('हस्ताक्षर: தமிழ்ச்செல்வி');
	});
});
