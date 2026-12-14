import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PDFDocument } from '@cantoo/pdf-lib';
import { pdfTextFonts } from '../../../packages/tools/src/lib/pdf-text';
import { assetUrl, fontFile, serveFonts } from '../../../packages/tools/test/assets';
import { downloaded, expect, makePdf, pdfFile, test } from './fixtures';
import { pdfjsText } from './formats';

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

/**
 * How alike pdf.js's rendering of each page and the browser's fillText of the same text are, where they
 * differ most: in each vertical strip half an em wide, the share of ink in either that has ink in the other
 * within a pixel; the lowest share (1 = the same). A misplaced vowel sign or a missing conjunct shows up
 * in its strip even when the rest of the line matches.
 */
async function similarity(
	page: import('@playwright/test').Page,
	pdf: Uint8Array,
	cases: Case[]
): Promise<number[]> {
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
	return page.evaluate(
		async ({ pdf, cases, size, x, baseline }) => {
			const pdfjs = (await import(
				new URL('pdf.mjs', location.href).href
			)) as typeof import('pdfjs-dist/legacy/build/pdf.mjs');
			pdfjs.GlobalWorkerOptions.workerSrc = new URL('pdf.worker.mjs', location.href).href;
			const task = pdfjs.getDocument({ data: Uint8Array.from(atob(pdf), (c) => c.charCodeAt(0)) });
			const doc = await task.promise;
			const scale = 2;
			const ink = (ctx: CanvasRenderingContext2D, w: number, h: number) => {
				const d = ctx.getImageData(0, 0, w, h).data;
				const m = new Uint8Array(w * h);
				for (let i = 0; i < w * h; i++)
					m[i] = d[i * 4]! + d[i * 4 + 1]! + d[i * 4 + 2]! < 384 ? 1 : 0;
				return m;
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
			const scores: number[] = [];
			for (const [i, c] of cases.entries()) {
				const face = new FontFace(`ref${i}`, `url(${new URL(`..${c.font}`, location.href).href})`);
				document.fonts.add(await face.load());
				const page = await doc.getPage(i + 1);
				const viewport = page.getViewport({ scale });
				const w = Math.ceil(viewport.width);
				const h = Math.ceil(viewport.height);
				const canvas = (): [HTMLCanvasElement, CanvasRenderingContext2D] => {
					const el = document.createElement('canvas');
					el.width = w;
					el.height = h;
					const ctx = el.getContext('2d', { willReadFrequently: true })!;
					ctx.fillStyle = '#fff';
					ctx.fillRect(0, 0, w, h);
					return [el, ctx];
				};
				const [pdfCanvas, pdfCtx] = canvas();
				await page.render({ canvas: pdfCanvas, viewport }).promise;
				const [, refCtx] = canvas();
				refCtx.fillStyle = '#000';
				refCtx.font = `${size * scale}px ref${i}`;
				refCtx.fillText(c.text, x * scale, h - baseline * scale);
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
				scores.push(worst);
			}
			await task.destroy();
			return scores;
		},
		{ pdf: Buffer.from(pdf).toString('base64'), cases, size: SIZE, x: X, baseline: BASELINE }
	);
}

test.describe('shaped text in PDFs', () => {
	test('renders India’s scripts as the browser shapes them', async ({ page }) => {
		test.setTimeout(120_000);
		const scores = await similarity(page, await goldenPdf(CASES), CASES);
		for (const [i, score] of scores.entries()) expect(score, CASES[i]!.text).toBeGreaterThan(0.95);
	});

	test('the comparison catches unshaped text', async ({ page }) => {
		const control = [CASES[0]!, CASES[5]!];
		const scores = await similarity(page, await goldenPdf(control, false), control);
		for (const [i, score] of scores.entries()) expect(score, control[i]!.text).toBeLessThan(0.85);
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
