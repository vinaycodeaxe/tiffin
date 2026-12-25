import { PDFDocument, PDFName, rgb, setTextRenderingMode, StandardFonts, TextRenderingMode, type PDFFont } from '@cantoo/pdf-lib';
import { getDocument, OPS } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { beforeAll, describe, expect, it } from 'vitest';
import type { Pixels } from '../src/lib/pdf-blank';
import { drawings, type Drawing } from '../src/lib/pdf-ops';
import { boxOf, differs, lift, loosePictures, officeFont, pageRuns, SKETCH, textBoxes, type Measure, type PageFont, type PageRun, type Sketch, type TextItem } from '../src/lib/pdf-slides';
import type { SlideText } from '../src/lib/pptx';

const PAGE = { width: 600, height: 400 };
const arial: PageFont = { name: 'Arial', fallback: 'sans-serif' };
let helvetica: PDFFont;
/** Helvetica's widths are Arial's. */
const measure: Measure = (text, { family }) => (family === 'Arial' ? helvetica.widthOfTextAtSize(text.replace(/[^ -~]/g, 'n'), 1) : null);
beforeAll(async () => void (helvetica = await (await PDFDocument.create()).embedFont(StandardFonts.Helvetica)));

/** What PDF.js reports about a page drawn with pdf-lib. */
async function read(draw: (page: import('@cantoo/pdf-lib').PDFPage, doc: PDFDocument) => Promise<void> | void) {
	const doc = await PDFDocument.create();
	await draw(doc.addPage([PAGE.width, PAGE.height]), doc);
	const task = getDocument({ data: await doc.save(), useSystemFonts: false, fontExtraProperties: true });
	const page = await (await task.promise).getPage(1);
	const list = await page.getOperatorList();
	const view = page.getViewport({ scale: 1 });
	const drawn = drawings(list, OPS as unknown as Record<string, number>, view.transform, view);
	const items = (await page.getTextContent({ disableNormalization: true })).items as TextItem[];
	const names = new Map(items.map((i) => [i.fontName!, page.commonObjs.has(i.fontName!) ? (page.commonObjs.get(i.fontName!) as { name: string }).name : '']));
	await task.destroy();
	return { drawn, letters: pageRuns(items, drawn, view.transform, (id) => ({ name: names.get(id) ?? '' }), measure) };
}

const words = (box: SlideText) => box.paragraphs.map((p) => p.runs.map((r) => r.text).join(''));

/** Text on the page without a PDF: one drawing and one piece of text content each. */
function page(pieces: { text: string; x?: number; y?: number; font?: string; w?: number; drawing?: Partial<Drawing>; dir?: string }[]) {
	const items: TextItem[] = [];
	const drawn: Drawing[] = [];
	pieces.forEach(({ text, x = 50, y = 50 + drawn.length * 20, font = 'f', w = text.length * 6, drawing, dir }, i) => {
		items.push({ str: text, transform: [12, 0, 0, 12, x, y], width: w, fontName: font, dir });
		drawn.push({ kind: 'text', index: i * 10, area: { x, y: y - 6, w, h: 6 }, annotation: false, text: text.replace(/\s/g, ''), color: '#000000', opacity: 1, at: { x, y }, chain: i, advance: text.length * 0.5, letters: text.length, tracking: 0, ...drawing });
	});
	return { items, drawn };
}
const VIEW = [1, 0, 0, 1, 0, 0];
const runs = (p: ReturnType<typeof page>, font: (id: string) => PageFont = () => arial) => pageRuns(p.items, p.drawn, VIEW, font, measure);

describe('PDF text as slide text', () => {
	it('joins lines into paragraphs and lists, and finds the title', async () => {
		const { letters } = await read(async (page, doc) => {
			const [font, bold] = [await doc.embedFont(StandardFonts.Helvetica), await doc.embedFont(StandardFonts.HelveticaBold)];
			page.drawText('Rain in the city', { x: 50, y: 340, size: 32, font: bold });
			['Every roof can collect the rain that falls on it, which', 'would otherwise run straight down into the', 'neighbouring street and its drains.'].forEach((t, i) => page.drawText(t, { x: 50, y: 290 - i * 20, size: 14, font }));
			['Clean the gutters', 'Fit a filter that keeps leaves and insects out of the', 'tank'].forEach((t, i) => page.drawText(t, { x: 70, y: 200 - i * 20, size: 14, font }));
			for (const y of [200, 180]) page.drawText('•', { x: 52, y, size: 14, font });
			page.drawText('Signed', { x: 502.6, y: 90, size: 14, font });
			page.drawText('Meera Iyer', { x: 480, y: 70, size: 14, font });
		});
		const [title, text, list, name] = textBoxes(letters.shown, PAGE, measure);
		expect(title).toMatchObject({ title: true, paragraphs: [{ runs: [{ text: 'Rain in the city', bold: true, size: 32, font: 'Arial' }] }] });
		expect(words(text!)).toEqual(['Every roof can collect the rain that falls on it, which would otherwise run straight down into the neighbouring street and its drains.']);
		expect(text!.paragraphs[0]).toMatchObject({ lineHeight: 20, align: 'left' });
		expect(words(list!)).toEqual(['Clean the gutters', 'Fit a filter that keeps leaves and insects out of the tank']);
		expect(list!.paragraphs[1]).toMatchObject({ bullet: { char: '•' }, firstLine: 0, indent: 18 });
		expect(name!.paragraphs.map((p) => p.align)).toEqual(['right', 'right']);
		expect(letters.unread).toBe(0);
	});

	it('gives lines that break room to break at the same words', async () => {
		const lines = ['A water tank under the stairs keeps', 'the first rain for the garden, and it', 'overflows into the well behind it.'];
		const { letters } = await read(async (page, doc) => {
			const font = await doc.embedFont(StandardFonts.Helvetica);
			lines.forEach((t, i) => page.drawText(t, { x: 50, y: 300 - i * 18, size: 13, font }));
		});
		const [box] = textBoxes(letters.shown, PAGE, measure);
		const width = (t: string) => helvetica.widthOfTextAtSize(t, 13);
		expect(box!.w).toBeGreaterThan(Math.max(...lines.map(width)));
		expect(box!.w).toBeLessThan(Math.min(width(`${lines[0]} the`), width(`${lines[1]} overflows`)));
	});

	it('leaves out hidden text, and what the picture has to keep', async () => {
		const { letters } = await read(async (page, doc) => {
			const font = await doc.embedFont(StandardFonts.Helvetica);
			page.drawText('Shown', { x: 50, y: 300, size: 14, font, color: rgb(1, 0, 0) });
			page.drawText('Price', { x: 50, y: 250, size: 14, font });
			page.drawRectangle({ x: 45, y: 245, width: 80, height: 20, color: rgb(0, 0, 0) });
			page.pushOperators(setTextRenderingMode(TextRenderingMode.Invisible));
			page.drawText('Searchable', { x: 50, y: 200, size: 14, font });
			page.pushOperators(setTextRenderingMode(TextRenderingMode.FillAndClip));
			page.drawText('Stencil', { x: 50, y: 150, size: 14, font });
		});
		expect(letters.shown.map((r) => [r.text, !!r.doubtful, r.color])).toEqual([['Shown', false, '#ff0000'], ['Price', true, '#000000']]);
		expect(letters.within.map((r) => [r.text, !!r.recognised])).toEqual([['Searchable', true], ['Stencil', false]]);
		expect(letters.skip.size).toBe(2);
	});

	it('turns a line drawn under text into an underline, but not a rule across the page', async () => {
		const { letters, drawn } = await read(async (page, doc) => {
			const font = await doc.embedFont(StandardFonts.Helvetica);
			page.drawText('example.org', { x: 50, y: 300, size: 14, font });
			page.drawLine({ start: { x: 50, y: 298 }, end: { x: 50 + font.widthOfTextAtSize('example.org', 14), y: 298 }, thickness: 0.7 });
			page.drawText('Heading', { x: 50, y: 250, size: 14, font });
			page.drawLine({ start: { x: 50, y: 247 }, end: { x: 550, y: 247 }, thickness: 0.7 });
		});
		expect(letters.shown.map((r) => !!r.underline)).toEqual([true, false]);
		expect(drawn.filter((d) => d.kind === 'shape' && !letters.skip.has(d.index))).toHaveLength(1);
	});

	it('keeps text that later text depends on in the picture', () => {
		const p = page([{ text: 'Call' }, { text: '\ue0a1', drawing: { chain: 0, at: undefined } }, { text: 'us today' }]);
		p.items[1]!.transform = [12, 0, 0, 12, 80, 50];
		const { shown, within, skip, unread } = runs(p);
		expect(shown.map((r) => r.text)).toEqual(['us today']);
		expect(within.map((r) => r.text)).toEqual(['Call']);
		expect([...skip]).toEqual([20]);
		expect(unread).toBe(1);
	});

	it.each([
		['letters without a character', ['व\u0000', 'जल']],
		['vowel signs before their letters', ['िकताब', 'जल']],
		['a hook after its letter', ['वषार् जल', 'जल']]
	])('keeps scrambled Hindi in the picture: %s', (_, texts) => {
		const { shown, within, unread } = runs(page([...texts.map((text) => ({ text, font: 'hindi' })), { text: 'English' }]));
		expect([...shown, ...within].map((r) => r.text)).toEqual(['English']);
		expect(unread).toBeGreaterThan(0);
	});

	it('takes Hindi that reads correctly, in a font Windows has', () => {
		const { shown } = runs(page([{ text: 'वर्षा जल की किताब' }]), () => ({ name: 'ABCDEF+Mangal' }));
		const [box] = textBoxes(shown, PAGE, measure);
		expect(box!.paragraphs[0]!.runs[0]).toMatchObject({ text: 'वर्षा जल की किताब', font: 'Mangal' });
		expect(textBoxes(shown.map((r) => ({ ...r, font: arial })), PAGE, measure)[0]!.paragraphs[0]!.runs[0]!.complexFont).toBe('Nirmala UI');
	});

	it.each([['KrutiDev010', 'fgUnh'], ['Wingdings-Regular', 'J'], ['FontAwesome', 'a']])('doesn’t read %s as letters', (name, text) => {
		expect(runs(page([{ text }]), () => ({ name })).shown).toEqual([]);
	});

	it('puts spaced-out words back together and keeps the space', () => {
		const { shown } = runs(page([{ text: 'T I F F I N', y: 50, w: 90 }, { text: 'B O X', x: 160, y: 50, w: 40 }]));
		expect(shown.map((r) => r.text)).toEqual(['TIFFIN', 'BOX']);
		expect(shown[0]!.spacing).toBeGreaterThan(2);
	});

	it('matches right-to-left text, which comes in the other order', () => {
		const { shown } = runs(page([{ text: 'שלום', dir: 'rtl', drawing: { text: 'םולש' } }, { text: 'abc' }]));
		expect(shown.map((r) => [r.text, !!r.rtl])).toEqual([['שלום', true], ['abc', false]]);
	});

	it('leaves out text beyond the page and in layers that are off', () => {
		const p = page([{ text: 'visible' }, { text: 'layer', drawing: { opacity: 0, off: true } }, { text: 'next' }]);
		p.drawn.splice(1, 0, { ...p.drawn[0]!, index: 5, text: 'next', at: { x: -500, y: 90 }, chain: 9 });
		const { shown, within, skip } = runs(p);
		expect(shown.map((r) => r.text)).toEqual(['visible', 'next']);
		expect(within).toEqual([]);
		expect([...skip].sort((a, b) => a - b)).toEqual([0, 20]);
	});

	it.each([
		['ABCDEF+TimesNewRomanPS-BoldMT', 'Times New Roman'], ['OpenSans-SemiBold', 'Open Sans'], ['Helvetica-Bold', 'Arial'], ['PTSans-Caption', 'PT Sans Caption'],
		['CMR10', 'Times New Roman'], ['Calibri-Light', 'Calibri'], ['MyriadPro-Regular', 'Myriad Pro'], ['DejaVuSans', 'DejaVu Sans'], ['g_d0_f1', 'Arial'], ['', 'Arial'], ['F12', 'Arial']
	])('names %s for Office', (name, family) => expect(officeFont({ name })).toBe(family));
});

describe('text on a picture', () => {
	/** Letters as blobs that differ for every word: enough to tell words apart. */
	const sketch: Sketch = (text, _serif, columns, rows) => {
		let seed = [...text].reduce((n, c) => (n * 31 + c.charCodeAt(0)) % 9973, 7);
		return Float32Array.from({ length: columns * rows }, (_, i) => (Math.floor(i / columns) > 1 && Math.floor(i / columns) < rows - 3 && (seed = (seed * 48271) % 2147483647) % 3 === 0 ? 1 : 0));
	};
	const SCALE = 3;
	function scan() {
		const [width, height] = [PAGE.width * SCALE, 200 * SCALE];
		const data = new Uint8ClampedArray(width * height * 4);
		for (let i = 0; i < width * height; i++) data.set([244, 239 - ((i % width) / width) * 10, 227, 255], i * 4);
		const at = (x: number, y: number) => (Math.floor(y) * width + Math.floor(x)) * 4;
		return {
			data, width, height,
			ink: (x: number, y: number) => data[at(x * SCALE, y * SCALE)]! < 150,
			word(text: string, x: number, base: number, w: number, size: number) {
				const columns = Math.round((w / size) * 9);
				const grid = sketch(text, false, columns, SKETCH.rows)!;
				const [cw, ch] = [(w * SCALE) / columns, ((SKETCH.up + SKETCH.down) * size * SCALE) / SKETCH.rows];
				for (let y = 0; y < SKETCH.rows * ch; y++) for (let px = 0; px < w * SCALE; px++) if (grid[Math.floor(y / ch) * columns + Math.floor(px / cw)]) data.set([20, 60, 140], at(x * SCALE + px, (base - SKETCH.up * size) * SCALE + y));
			}
		};
	}
	const layer = (text: string, x: number, y: number, w: number, size: number): PageRun => ({ text, x, y, w, size, angle: 0, font: { name: 'GlyphLessFont' }, color: null, opacity: 1, recognised: [{ text, x, w }] });

	it('takes recognised words off a scan, at their real size and place', () => {
		const s = scan();
		const w = helvetica.widthOfTextAtSize('Rainwater harvesting', 20);
		s.word('Rainwater harvesting', 60, 100, w, 20);
		const [run] = lift([layer('Rainwater harvesting', 60, 104, w, 13)], s, SCALE, measure, sketch);
		expect(run!.size).toBeCloseTo(20, 0);
		expect(run!.y).toBeGreaterThan(98.5);
		expect(run!.y).toBeLessThan(101.5);
		expect(run!.color).toBe('#143c8c');
		for (let x = 55; x < 65 + w; x += 0.5) for (let y = 82; y < 106; y += 0.5) if (s.ink(x, y)) throw new Error(`ink left at ${x}, ${y}`);
	});

	it('leaves words alone that aren’t what the scan says, and text on a photo', () => {
		const s = scan();
		s.word('something else entirely', 60, 100, 200, 20);
		expect(lift([layer('nonsense from another alphabet', 60, 100, 200, 20)], s, SCALE, measure, sketch)).toEqual([]);
		expect(s.ink(60 + 200 * 0.3, 95) || s.ink(100, 92) || s.ink(140, 94)).toBe(true);
		for (let i = 0; i < s.data.length; i += 4) s.data.set([(i * 7) % 256, (i * 13) % 256, (i * 29) % 256], i);
		const before = s.data.slice(0, 4000);
		expect(lift([{ ...layer('Caption', 60, 100, 70, 20), recognised: undefined }], s, SCALE, measure, sketch)).toEqual([]);
		expect(s.data.slice(0, 4000)).toEqual(before);
	});

	it('says nothing about text with nothing to see', () => {
		expect(lift([{ ...layer('covered', 60, 100, 70, 20), recognised: undefined }], scan(), SCALE, measure, sketch)).toEqual([]);
	});

	it('sees whether text shows', () => {
		const [a, b] = [scan(), scan()];
		b.word('word', 60, 100, 60, 20);
		expect(differs(a as Pixels, b as Pixels, SCALE, boxOf(layer('word', 60, 100, 60, 20)))).toBe(true);
		expect(differs(a as Pixels, b as Pixels, SCALE, boxOf(layer('word', 260, 100, 60, 20)))).toBe(false);
	});
});

describe('pictures', () => {
	const picture = (index: number, x: number, y: number, w: number, h: number): Drawing => ({ kind: 'picture', index, area: { x, y, w, h }, annotation: false, upright: true, solid: true });
	const path = (index: number, points: [number, number][], filled = false): Drawing => {
		const [xs, ys] = [points.map((p) => p[0]), points.map((p) => p[1])];
		return {
			kind: 'shape', index, annotation: false, solid: filled,
			area: { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) },
			path: { data: points.flatMap(([x, y], i) => [i ? 1 : 0, x, y]), matrix: VIEW, filled }
		};
	};
	const frame: [number, number][] = [[100, 100], [300, 100], [300, 250], [100, 250], [100, 100]];

	it('separates pictures nothing is drawn across', () => {
		expect(loosePictures([picture(1, 100, 100, 200, 150)], PAGE)).toEqual([{ x: 100, y: 100, w: 200, h: 150, parts: [1] }]);
		expect(loosePictures([picture(1, 100, 100, 200, 150), path(2, frame)], PAGE)).toHaveLength(1);
		expect(loosePictures([path(1, [[0, 0], [600, 400]]), picture(2, 100, 100, 200, 150)], PAGE)).toHaveLength(1);
	});

	it.each([
		['an arrow over it', [picture(1, 100, 100, 200, 150), path(2, [[120, 220], [240, 140]])]],
		['a level line over it', [picture(1, 100, 100, 200, 150), path(2, [[50, 170], [400, 170]])]],
		['a caption box over it', [picture(1, 100, 100, 200, 150), path(2, [[100, 220], [300, 220], [300, 250], [100, 250]], true)]],
		['another picture over it', [picture(1, 100, 100, 200, 150), { ...picture(2, 250, 200, 100, 100), upright: false }]],
		['most of the page', [picture(1, 5, 5, 590, 390)]],
		['a slant', [{ ...picture(1, 100, 100, 200, 150), upright: false }]]
	] as [string, Drawing[]][])('keeps a picture with %s in the background', (_, drawn) => expect(loosePictures(drawn, PAGE)).toEqual([]));

	it('puts strips back together', () => {
		const strips = [0, 1, 2, 3].map((i) => picture(i, 100, 100 + i * 30, 200, 30));
		expect(loosePictures(strips, PAGE)).toEqual([{ x: 100, y: 100, w: 200, h: 120, parts: [0, 1, 2, 3] }]);
	});

	it('doesn’t take pictures from a mask', async () => {
		const { drawn } = await read(async (page, doc) => {
			const png = await doc.embedPng('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==');
			const group = doc.context.register(doc.context.flateStream(`q 200 0 0 150 100 100 cm /Im Do Q`, {
				Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 600, 400], Resources: { XObject: { Im: png.ref } }, Group: { S: 'Transparency', CS: 'DeviceGray' }
			}));
			page.node.setExtGState(PDFName.of('GM'), doc.context.obj({ Type: 'ExtGState', SMask: { S: 'Luminosity', G: group } }));
			const content = doc.context.register(doc.context.flateStream('q /GM gs 0 0 1 rg 100 100 200 150 re f Q'));
			page.node.addContentStream(content);
		});
		expect(drawn.filter((d) => d.kind === 'picture')).toEqual([]);
		expect(loosePictures(drawn, PAGE)).toEqual([]);
	});
});
