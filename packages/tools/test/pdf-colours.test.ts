import { constants, deflateSync } from 'node:zlib';
import { PDFArray, PDFDict, PDFDocument, PDFHexString, PDFName, PDFRawStream, PDFStream, PDFString, type PDFPage } from '@cantoo/pdf-lib';
import { describe, expect, it } from 'vitest';
import { contrastRatio } from '../src/lib/color';
import { looksDrawn, pageTone, PrintRecolourer, recolourPixels, swapLight, toGrey, type PictureCodec, type PrintMode, type Rgb } from '../src/lib/pdf-colours';
import { decodeStream, joinContents } from '../src/lib/pdf-content';
import { pdfFunction } from '../src/lib/pdf-functions';
import { sampleSlides } from '../src/lib/pdf-samples';
import { pdfLines } from './helpers';

const n = PDFName.of;
const text = (page: PDFPage) => new TextDecoder().decode(joinContents(page.node.Contents()).bytes).replace(/\s+/g, ' ');
const stream = (doc: PDFDocument, content: string, dict: Record<string, unknown> = {}) => doc.context.register(doc.context.stream(content, dict as never));

/** One page drawn by the given operators. */
async function drawn(content: string, resources: (doc: PDFDocument) => Record<string, unknown> = () => ({})) {
	const doc = await PDFDocument.create({ updateMetadata: false });
	const page = doc.addPage([200, 200]);
	page.node.set(PDFName.Contents, stream(doc, content));
	page.node.set(PDFName.Resources, doc.context.obj(resources(doc) as never) as unknown as PDFDict);
	return { doc, page };
}

async function recolour(doc: PDFDocument, mode: PrintMode, { swap = mode === 'invert', base = 0, paper = false, keepPhotos = false } = {}, codec?: PictureCodec) {
	const work = new PrintRecolourer(doc, mode, keepPhotos);
	for (const [i, page] of doc.getPages().entries()) work.page(page, i, { swap, base, paper });
	await work.finish(codec);
	return work.report;
}

const picture = (doc: PDFDocument, page: PDFPage, name = 'Pic') => {
	const found = page.node.Resources()!.lookup(n('XObject'), PDFDict).lookup(n(name));
	if (!(found instanceof PDFRawStream)) throw new Error('No picture');
	return found;
};
const pixels = (doc: PDFDocument, page: PDFPage) => [...decodeStream(picture(doc, page))!.bytes];
const inside = (page: PDFPage, name: string) => new TextDecoder().decode(decodeStream(picture(page.doc, page, name))!.bytes);

/** A dark picture with too many colours to be anything but a photo. */
const photo = (made: PDFDocument) => {
	let data = '';
	for (let i = 0, seed = 7; i < 64 * 64 * 3; i++) {
		seed = (seed * 16807) % 2147483647;
		data += String.fromCharCode(seed % 61);
	}
	return stream(made, data, { Type: 'XObject', Subtype: 'Image', Width: 64, Height: 64, BitsPerComponent: 8, ColorSpace: 'DeviceRGB' });
};
const HELVETICA = { F: { Type: 'Font', Subtype: 'Type1', BaseFont: 'Helvetica' } };
/** From dark blue to purple. */
const fade = (more: Record<string, unknown> = {}) => ({ ShadingType: 2, ColorSpace: 'DeviceRGB', Coords: [0, 0, 200, 0], Function: { FunctionType: 2, Domain: [0, 1], C0: [0, 0, 0.3], C1: [0.3, 0, 0.3], N: 1 }, ...more });
const form = (made: PDFDocument, content: string, resources: Record<string, unknown> = {}) => stream(made, content, { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 200, 200], Resources: resources });

/** The shade that each piece of text on a page is drawn in. */
function shades(page: PDFPage): Record<string, number> {
	const found: Record<string, number> = {};
	const saved: number[] = [];
	let shade = 0;
	for (const [op, value, words] of text(page).matchAll(/([\d.]+) g\b|\bq\b|\bQ\b|\(([^)]*)\) Tj/g)) {
		if (op === 'q') saved.push(shade);
		else if (op === 'Q') shade = saved.pop() ?? shade;
		else if (value) shade = Number(value);
		else if (words) found[words] = shade;
	}
	return found;
}

describe('the colours themselves', () => {
	it('turns the background white and keeps every contrast with it', () => {
		const navy: Rgb = [0.05, 0.08, 0.2];
		const linear = pageTone([13, 20, 51, 255]).base;
		expect(swapLight(navy, linear).map((v) => Math.round(v * 255))).toEqual([255, 255, 255]);
		for (const colour of [[1, 1, 1], [1, 0.76, 0.3], [0.18, 0.78, 0.74], [0.5, 0.5, 0.9]] as Rgb[]) {
			const rgba = ([r, g, b]: Rgb) => ({ r, g, b, alpha: 1 });
			expect(contrastRatio(rgba(swapLight(colour, linear)), rgba([1, 1, 1]))).toBeCloseTo(contrastRatio(rgba(colour), rgba(navy)), 0);
		}
	});

	it('changes pixels exactly as it changes single colours', () => {
		for (const base of [null, 0, 0.01]) {
			for (const grey of [false, true]) {
				const data = new Uint8ClampedArray([255, 194, 77, 255, 13, 20, 51, 128, 127, 127, 127, 0]);
				const before = [...data];
				recolourPixels(data, base, grey);
				for (let i = 0; i < 12; i += 4) {
					const colour = before.slice(i, i + 3).map((v) => v / 255) as Rgb;
					const next = base === null ? colour : swapLight(colour, base);
					for (let k = 0; k < 3; k++) expect(Math.abs(data[i + k]! - (grey ? toGrey(next) : next[k]!) * 255)).toBeLessThan(1.6);
					expect(data[i + 3]).toBe(before[i + 3]);
				}
			}
		}
	});

	it('knows a dark page and a slide saved as a picture from a light page and a photo', () => {
		const fill = (pixel: (x: number, y: number) => number[]) => {
			const data = new Uint8ClampedArray(64 * 64 * 4);
			for (let i = 0; i < 64 * 64; i++) data.set([...pixel(i % 64, Math.floor(i / 64)), 255], i * 4);
			return data;
		};
		const slide = fill((x, y) => (y > 20 && y < 30 && x > 10 && x < 40 ? [255, 255, 255] : [13, 20, 51]));
		const noise = fill((x, y) => [(x * 7919 + y * 31) % 200, (x * 104729 + y * 17) % 180, (y * 7907 + x * 13) % 220]);
		expect(pageTone(slide).dark).toBeGreaterThan(0.9);
		expect(pageTone(fill(() => [250, 250, 250])).dark).toBe(0);
		expect(looksDrawn({ width: 64, height: 64, data: slide })).toBe(true);
		expect(looksDrawn({ width: 64, height: 64, data: noise })).toBe(false);
	});
});

describe('PDF functions', () => {
	const evaluate = async (make: (doc: PDFDocument) => unknown, input: number[]) => {
		const doc = await PDFDocument.create();
		return pdfFunction(doc.context.lookup(make(doc) as never) as never)(input).map((v) => Number(v.toFixed(3)));
	};

	it('works out exponential, joined, sampled and calculator functions', async () => {
		const fade = { FunctionType: 2, Domain: [0, 1], C0: [0, 1], C1: [1, 0], N: 2 };
		expect(await evaluate((doc) => doc.context.obj(fade), [0.5])).toEqual([0.25, 0.75]);
		expect(await evaluate((doc) => doc.context.obj({ FunctionType: 3, Domain: [0, 1], Functions: [fade, fade], Bounds: [0.5], Encode: [0, 1, 1, 0] }), [0.75])).toEqual([0.25, 0.75]);
		expect(await evaluate((doc) => stream(doc, '\u0000\u0040\u007f', { FunctionType: 0, Domain: [0, 1], Range: [0, 1], Size: [3], BitsPerSample: 8 }), [0.25])).toEqual([0.125]);
		expect(await evaluate((doc) => stream(doc, '{ dup 0.5 gt { 1 exch sub } { 2 mul } ifelse 360 mul sin abs dup 3 1 roll }', { FunctionType: 4, Domain: [0, 1], Range: [0, 1, 0, 1] }), [0.125])).toEqual([1, 1]);
	});

	it('refuses programs that are broken or never end', async () => {
		await expect(evaluate((doc) => stream(doc, '{ pop pop }', { FunctionType: 4, Domain: [0, 1], Range: [0, 1] }), [0.5])).rejects.toThrow(/underflow/);
		await expect(evaluate((doc) => stream(doc, '{ 1 ', { FunctionType: 4, Domain: [0, 1], Range: [0, 1] }), [0.5])).rejects.toThrow(/Unfinished/);
		// Each step doubles the stack, which would soon fill the memory.
		const growing = Array.from({ length: 40 }, (_, i) => `${2 ** i} copy`).join(' ');
		await expect(evaluate((doc) => stream(doc, `{ ${growing} }`, { FunctionType: 4, Domain: [0, 1], Range: [0, 1] }), [0.5])).rejects.toThrow(/overflow/);
	});
});

describe('reading compressed data', () => {
	it('takes data that was left open, as Acrobat writes it, but not data that was cut off', async () => {
		const text = Buffer.from(Array.from({ length: 200 }, (_, i) => `${i * 37} ${i * 91} l`).join('\n'));
		const { context } = await PDFDocument.create({ updateMetadata: false });
		const read = (data: Uint8Array) => decodeStream(context.stream(data, { Filter: 'FlateDecode' }), true);
		const open = deflateSync(text, { finishFlush: constants.Z_SYNC_FLUSH });
		expect(read(open)).toEqual({ bytes: new Uint8Array(text), whole: true });
		const closed = deflateSync(text);
		expect(read(closed)).toEqual({ bytes: new Uint8Array(text), whole: true, sound: true });
		expect(read(closed.subarray(0, closed.length - 40))!.whole).toBe(false);
	});

	it.each([1, 2, 4, 8, 16])('undoes TIFF differences of %i bits', async (bits) => {
		const [columns, colors, rows] = [5, 3, 4];
		const values = Array.from({ length: rows * columns * colors }, (_, i) => (i * 7919 + 13) % 2 ** bits);
		/** Values as rows of whole bytes. */
		const pack = (list: number[]) =>
			Array.from({ length: rows }, (_, row) =>
				list.slice(row * columns * colors, (row + 1) * columns * colors).map((v) => v.toString(2).padStart(bits, '0')).join('').replace(/(.{1,8})/g, '$1,').split(',').slice(0, -1).map((byte) => parseInt(byte.padEnd(8, '0'), 2))
			).flat();
		const stored = values.map((v, i) => (i % (columns * colors) < colors ? v : (v - values[i - colors]! + 2 ** bits) % 2 ** bits));
		const { context } = await PDFDocument.create({ updateMetadata: false });
		const read = (parms: object) => decodeStream(context.flateStream(Uint8Array.from(pack(stored)), { DecodeParms: { Predictor: 2, Columns: columns, Colors: colors, BitsPerComponent: bits, ...parms } }));
		expect([...read({})!.bytes]).toEqual(pack(values));
		expect(read({ BitsPerComponent: 5 })).toEqual({ bytes: new Uint8Array(), whole: false });
	});
});

describe('PDF print colours', () => {
	it('swaps a dark page, keeps its text as text and leaves the photo alone', async () => {
		const source = await sampleSlides();
		const doc = await PDFDocument.load(source);
		const photo = picture(doc, doc.getPage(1), 'Hills');
		const report = await recolour(doc, 'invert', { base: 0.009, keepPhotos: true });
		expect(report).toEqual({ photos: 1, pictures: 0, unchanged: 0 });
		expect(picture(doc, doc.getPage(1), 'Hills')).toBe(photo);
		// The navy background is white and the white title is almost black.
		expect(text(doc.getPage(1))).toMatch(/\b1 g\b/);
		expect(text(doc.getPage(1))).toMatch(/\b0\.0\d* g\b/);
		expect(await pdfLines(await doc.save())).toEqual(await pdfLines(source));
	}, 30_000);

	it('leaves no colour at all in greyscale: text, spot colours, gradients, pictures and notes', async () => {
		const { doc, page } = await drawn('1 0 0 rg 0 0 50 50 re f 0 1 1 0 K 0 0 m 9 9 l S /Spot cs 1 scn 0 60 9 9 re f /Fade sh /Pic Do /Pattern cs /Hatch scn 0 0 9 9 re f', (made) => ({
			ColorSpace: { Spot: ['Separation', 'Coral', 'DeviceCMYK', { FunctionType: 2, Domain: [0, 1], C0: [0, 0, 0, 0], C1: [0, 0.6, 0.5, 0], N: 1 }] },
			Shading: { Fade: { ShadingType: 2, ColorSpace: 'DeviceRGB', Coords: [0, 0, 200, 0], Function: { FunctionType: 2, Domain: [0, 1], C0: [1, 0, 0], C1: [0, 0, 1], N: 1 } } },
			Pattern: { Hatch: stream(made, '0 0 1 rg 0 0 1 1 re f', { PatternType: 1, PaintType: 1, TilingType: 1, BBox: [0, 0, 2, 2], XStep: 2, YStep: 2, Resources: {} }) },
			XObject: { Pic: stream(made, '\u00ff\u0000\u0000\u0000\u0000\u00ff', { Type: 'XObject', Subtype: 'Image', Width: 2, Height: 1, BitsPerComponent: 8, ColorSpace: 'DeviceRGB' }) }
		}));
		page.node.set(n('Annots'), doc.context.obj([{ Type: 'Annot', Subtype: 'Square', Rect: [0, 0, 9, 9], C: [1, 0, 0], IC: [0, 1, 0], DA: PDFString.of('/Helv 9 Tf 0 0 1 rg') } as never]));
		expect((await recolour(doc, 'grey')).unchanged).toBe(0);

		const content = text(page);
		expect(content).not.toMatch(/\b(?:rg|RG|k|K|scn?)\b(?<!Hatch scn)/);
		expect(content).toMatch(/0\.4984? g/);
		const resources = page.node.Resources()!;
		const pattern = resources.lookup(n('Pattern'), PDFDict).lookup(n('Hatch')) as PDFRawStream;
		expect(new TextDecoder().decode(decodeStream(pattern)!.bytes)).toMatch(/0\.2\d* g 0 0 1 1 re f/);
		const fade = resources.lookup(n('Shading'), PDFDict).lookup(n('Fade'), PDFDict);
		expect(fade.lookup(n('ColorSpace'))).toBe(n('DeviceGray'));
		expect(picture(doc, page).dict.lookup(n('ColorSpace'))).toBe(n('DeviceGray'));
		expect(pixels(doc, page)).toEqual([127, 76]);
		const note = page.node.Annots()!.lookup(0, PDFDict);
		expect([note.lookup(n('C'), PDFArray).size(), note.lookup(n('IC'), PDFArray).size()]).toEqual([1, 1]);
		expect(String(note.lookup(n('DA')))).toMatch(/0\.2\d* g/);
	});

	it('leaves nothing but outlines in black and white, and hidden text stays hidden', async () => {
		const { doc, page } = await drawn('0 0 0.4 rg 0 0 200 200 re f 1 1 1 rg BT /F 12 Tf 20 150 Td (Title) Tj ET 1 0.8 0 rg 20 20 60 80 re f 0 0 0.4 rg BT /F 12 Tf 20 120 Td (Secret) Tj ET', () => ({ Font: { F: { Type: 'Font', Subtype: 'Type1', BaseFont: 'Helvetica' } } }));
		await recolour(doc, 'bw');
		const content = text(page);
		expect(content).toMatch(/^0 g 0 G 1 g 0 0 200 200 re f 0 g/);
		expect(content).toMatch(/20 150 Td \(Title\) Tj/);
		expect(content).toMatch(/q 1 g 0\.5 w 20 20 60 80 re B Q 0 g/);
		expect(content).toMatch(/1 g \(Secret\) Tj 0 g/);

		// A ring with two shapes of its own colour inside it, where the paper shows.
		const ring = await drawn('0 0 0.4 rg 20 20 160 160 re 30 30 140 140 re f* 90 90 40 40 re f 50 50 9 9 re f', () => ({}));
		await recolour(ring.doc, 'bw');
		expect(text(ring.page)).toMatch(/w 90 90 40 40 re B Q 0 g +50 50 9 9 re f/);
	});

	it('draws one outline around thin strips that touch in black and white, and loses nothing that is drawn twice', async () => {
		const changed = async (content: string) => {
			const { doc, page } = await drawn(content, () => ({}));
			await recolour(doc, 'bw');
			return text(page);
		};
		const lines = (content: string) => [...content.matchAll(/\S+ \S+ m \S+ \S+ l/g)].map(([line]) => line);
		// Along the sides of each strip, but not where the next one goes on. The colour of the middle one repeats.
		const strips = await changed('0.1 0.3 0.7 rg 20 50 160 2 re f 20 52 160 2 re f 0.15 0.35 0.72 rg 20 54 160 2 re f');
		expect(lines(strips)).toEqual([
			'20.25 50 m 20.25 52 l', '179.75 50 m 179.75 52 l', '20 50.25 m 180 50.25 l',
			'20.25 52 m 20.25 54 l', '179.75 52 m 179.75 54 l',
			'20.25 54 m 20.25 56 l', '179.75 54 m 179.75 56 l', '20 55.75 m 180 55.75 l'
		]);
		expect(strips.match(/1 g \S+ \S+ 160 2 re f/g)).toHaveLength(3);
		// Cut off by a triangle, their outline is that of the triangle.
		expect(await changed('q 20 50 m 180 50 l 100 54 l h W n 0.1 0.3 0.7 rg 0 50 200 2 re f 0.15 0.35 0.72 rg 0 52 200 2 re f Q')).toMatch(/20 52 160 2 re W n 1 0 0 1 0 0 cm 1 w 20 50 m 180 50 l 100 54 l h W S Q/);
		// Cells of a table aren't strips, and a line that is drawn twice is still a line.
		for (const content of ['0.1 0.3 0.7 rg 20 50 14 14 re f 0.1 0.34 0.7 rg 34 50 14 14 re f', '0 g 20 50 160 1 re f 20 50 160 1 re f']) expect(await changed(content)).not.toContain('1 g');
	});

	it('keeps white text visible in black and white, whichever part of the page painted what is behind it', async () => {
		const font = { F: { Type: 'Font', Subtype: 'Type1', BaseFont: 'Helvetica' } };
		const form = (made: PDFDocument, content: string) => stream(made, content, { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 100, 40], Resources: { Font: font } });
		const title = '1 g BT /F 12 Tf 10 10 Td (Title) Tj ET';

		const banner = await drawn(`/Banner Do ${title}`, (made) => ({ Font: font, XObject: { Banner: form(made, '0 0 0.4 rg 0 0 100 40 re f') } }));
		await recolour(banner.doc, 'bw');
		expect(text(banner.page)).not.toContain('1 g (Title)');

		const picked = await drawn(`q 100 0 0 40 0 0 cm BI /W 1 /H 1 /BPC 8 /CS /G ID \u0020 EI Q ${title}`, () => ({ Font: font }));
		await recolour(picked.doc, 'bw');
		expect(text(picked.page)).not.toContain('1 g (Title)');

		// The same label on navy, where it can be seen, and on paper, where it can't.
		const label = await drawn('0 0 0.4 rg 0 0 100 40 re f /Label Do q 1 0 0 1 0 100 cm /Label Do Q', (made) => ({ XObject: { Label: form(made, title) } }));
		await recolour(label.doc, 'bw');
		const [, other] = text(label.page).match(/\/Label Do.*\/(TiForm\S*) Do/)!;
		expect(inside(label.page, 'Label')).not.toContain('1 g (Title)');
		expect(inside(label.page, other!)).toContain('1 g (Title)');
	});

	it('spells out what only an inline picture may shorten', async () => {
		const { doc, page } = await drawn('q 9 0 0 9 0 0 cm BI /W 2 /H 1 /BPC 8 /CS /Mine ID \u0000\u0001 EI Q BI /W 1 /H 1 /BPC 8 /CS /G ID \u0020 EI', () => ({ ColorSpace: { Mine: ['Indexed', 'DeviceRGB', 1, PDFHexString.of('ff00000000ff')] } }));
		expect((await recolour(doc, 'grey')).unchanged).toBe(0);
		const pictures = page.node.Resources()!.lookup(n('XObject'), PDFDict).values().map((ref) => (doc.context.lookup(ref) as PDFRawStream).dict.lookup(n('ColorSpace')));
		expect(String(pictures[0])).toMatch(/Indexed \/DeviceGray/);
		expect(pictures[1]).toBe(n('DeviceGray'));
	});

	it('changes a drawing that two letters of a font share only once', async () => {
		const { doc, page } = await drawn('BT /T 10 Tf (ab) Tj ET', (made) => {
			const dot = stream(made, '0 0 0.4 rg 0 0 9 9 re f', { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 9, 9] });
			const letter = () => stream(made, '10 0 d0 /Dot Do');
			return { Font: { T: { Type: 'Font', Subtype: 'Type3', FontBBox: [0, 0, 9, 9], FontMatrix: [0.1, 0, 0, 0.1, 0, 0], FirstChar: 97, LastChar: 98, Widths: [10, 10], Encoding: { Differences: [97, 'a', 'b'] }, CharProcs: { a: letter(), b: letter() }, Resources: { XObject: { Dot: dot } } } } };
		});
		await recolour(doc, 'invert');
		const font = page.node.Resources()!.lookup(n('Font'), PDFDict).lookup(n('T'), PDFDict);
		const dot = font.lookup(PDFName.Resources, PDFDict).lookup(n('XObject'), PDFDict).lookup(n('Dot')) as PDFRawStream;
		// Navy turns light once. Changed twice, it would be navy again.
		expect(Number(/([\d.]+)(?: [\d.]+){0,2} (?:rg|g)/.exec(new TextDecoder().decode(decodeStream(dot)!.bytes))![1])).toBeGreaterThan(0.5);
	});

	it('keeps text on a gradient or a picture visible in black and white', async () => {
		const { doc, page } = await drawn('/Fade sh 1 g BT /F 12 Tf 20 150 Td (Title) Tj ET', () => ({
			Font: { F: { Type: 'Font', Subtype: 'Type1', BaseFont: 'Helvetica' } },
			Shading: { Fade: { ShadingType: 2, ColorSpace: 'DeviceRGB', Coords: [0, 0, 200, 0], Function: { FunctionType: 2, Domain: [0, 1], C0: [0, 0, 0.3], C1: [0.3, 0, 0.3], N: 1 } } }
		}));
		await recolour(doc, 'bw');
		expect(text(page)).not.toMatch(/sh|1 g \(Title\)/);
	});

	it('changes a picture that text sits on, even when photos are kept, but not elsewhere', async () => {
		const font = HELVETICA;
		const lines = Array.from({ length: 4 }, (_, i) => `BT /F 12 Tf 20 ${150 - i * 20} Td (Line) Tj ET`).join(' ');
		const behind = await drawn(`q 200 0 0 200 0 0 cm /Pic Do Q 1 g ${lines}`, (made) => ({ Font: font, XObject: { Pic: photo(made) } }));
		expect(await recolour(behind.doc, 'invert', { keepPhotos: true })).toMatchObject({ photos: 0, pictures: 1 });
		expect(Math.min(...pixels(behind.doc, behind.page))).toBeGreaterThan(120);

		const beside = await drawn(`q 60 0 0 60 130 130 cm /Pic Do Q 1 g ${lines}`, (made) => ({ Font: font, XObject: { Pic: photo(made) } }));
		expect(await recolour(beside.doc, 'invert', { keepPhotos: true })).toMatchObject({ photos: 1, pictures: 0 });
		// In greyscale the same photo loses its colour but isn't turned into a negative.
		await recolour(beside.doc, 'grey', { swap: true });
		expect(Math.max(...pixels(beside.doc, beside.page))).toBeLessThan(70);
	});

	it('changes a photo for a single word on it, but not for blanks or for words beside what shows of it', async () => {
		const word = (x: number, y: number, show = '(Hi)') => `1 g BT /F 12 Tf ${x} ${y} Td ${show} Tj ET`;
		const place = 'q 90 0 0 90 50 50 cm /Pic Do Q ';
		const changed = async (content: string) => {
			const { doc } = await drawn(content, (made) => ({
				Font: { ...HELVETICA, G: { Type: 'Font', Subtype: 'Type0', Encoding: 'Identity-H', DescendantFonts: [{ Type: 'Font', Subtype: 'CIDFontType2', DW: 500 }] } }, XObject: { Pic: photo(made) },
				Pattern: { Tile: stream(made, 'q 90 0 0 90 0 0 cm /Pic Do Q', { PatternType: 1, PaintType: 1, TilingType: 1, BBox: [0, 0, 90, 90], XStep: 90, YStep: 90, Resources: { XObject: { Pic: photo(made) } } }) }
			}));
			return (await recolour(doc, 'invert', { keepPhotos: true })).pictures;
		};
		expect(await changed(place + word(60, 60))).toBe(1);
		expect(await changed(`/Pattern cs /Tile scn 20 20 90 90 re f ${word(60, 60)}`)).toBe(1);
		expect(await changed(place + word(60, 60, '( )'))).toBe(0);
		expect(await changed(place + '1 g BT /G 12 Tf 60 60 Td <00030003> Tj ET')).toBe(0);
		expect(await changed(`q 50 50 30 30 re W n ${place}Q ${word(100, 100)}`)).toBe(0);

		// The photo starts at 50. Where the words start isn't where they end.
		expect(await changed(place + word(20, 60, '(Harvest fair)'))).toBe(1);
		expect(await changed(`${place}1 g BT /F 12 Tf 10 60 Td (Fair) Tj [(on) -250 (the hill)] TJ ET`)).toBe(1);
		expect(await changed(`${place}1 g BT /G 12 Tf 20 60 Td <0024002500260027002800290030> Tj ET`)).toBe(1);
		expect(await changed(`${place}1 g BT 0 1 -1 0 60 20 Tm /F 12 Tf (Harvest fair) Tj ET`)).toBe(1);
		expect(await changed(place + word(20, 60, '(Fair     )'))).toBe(0);
		expect(await changed(`q 0.5 0 0 1 0 0 cm ${place}Q ${word(80, 60, '(Harvest fair)')}`)).toBe(0);
	});

	it('gives gradients an outline in black and white, and turns letters filled with one black', async () => {
		const resources = (made: PDFDocument) => ({
			Font: HELVETICA,
			Shading: { Fade: fade(), Ball: fade({ ShadingType: 3, Coords: [90, 90, 0, 100, 100, 40] }) },
			XObject: { Box: form(made, '/Fade sh', { Shading: { Fade: fade() } }) }
		});
		const changed = async (content: string) => {
			const { doc, page } = await drawn(content, resources);
			const { unchanged } = await recolour(doc, 'bw');
			return { unchanged, content: text(page) };
		};
		const edge = '60 50 40 60 re W S Q';
		// Its coordinates can change between the clip and the gradient.
		expect((await changed('q 60 50 40 60 re W n 1 0 0 -1 0 200 cm /Fade sh Q')).content).toContain(`re f Q q 1 0 0 -1 0 200 cm 1 w ${edge}`);
		expect((await changed('q 60 50 40 60 re W n /Box Do Q')).content).toContain(`/Box Do q 1 0 0 1 0 0 cm 1 w ${edge}`);
		expect((await changed('q 60 50 40 60 re W n 0 0 1 rg 0 0 200 200 re f Q')).content).toContain(edge);
		expect((await changed('q BT /F 36 Tf 7 Tr 40 150 Td (Harvest) Tj ET /Fade sh Q')).content).toMatch(/ET q 0 g 0 0 200 200 re f Q Q/);
		// A page that is nothing but a gradient doesn't come out empty.
		expect((await changed('/Fade sh')).content).toMatch(/0 G 0\.5 w \S+ \S+ \S+ \S+ re S Q/);
		// This one ends in the middle of the page, so it stays, in light grey.
		const ball = await changed('/Ball sh');
		expect(ball.unchanged).toBe(1);
		expect(ball.content).toContain('/Ball sh');
	});

	it('only hides text in black and white that surely can’t be seen', async () => {
		const navy = '0 0 0.4 rg 0 0 200 200 re f ';
		const words = (x: number, y: number) => `BT /F 12 Tf ${x} ${y} Td (Title) Tj ET`;
		const shade = async (content: string) => {
			const { doc, page } = await drawn(content, (made) => ({ Font: HELVETICA, ExtGState: { Faint: { ca: 0.2 } }, XObject: { Panel: form(made, '1 g 20 80 150 90 re f') } }));
			await recolour(doc, 'bw');
			return shades(page).Title;
		};
		expect(await shade(`${navy}1 g 20 80 150 90 re f ${words(40, 100)}`)).toBe(1);
		// White that lets navy through isn't white.
		expect(await shade(`${navy}q /Faint gs 1 g 20 80 150 90 re f Q 1 g ${words(40, 100)}`)).toBe(0);
		expect(await shade(`${navy}q /Faint gs /Panel Do Q 1 g ${words(40, 100)}`)).toBe(0);
		// A frame in the text's own colour, drawn as one path, has nothing in the middle.
		expect(await shade(`0.4 g 20 80 m 170 80 l 170 170 l 20 170 l h 21 81 m 21 169 l 169 169 l 169 81 l h f ${words(40, 100)}`)).toBe(0);
		expect(await shade(`1 1 0 rg ${words(40, 100)}`)).toBe(0);
		// It starts on paper but goes on over the banner.
		expect(await shade(`0 0 0.4 rg 50 90 150 40 re f 1 g ${words(40, 100)}`)).toBe(0);
		// In this mode, black on white paper would come out white.
		const { doc, page } = await drawn(`${navy}/Screen gs 1 g ${words(40, 100)}`, () => ({ Font: HELVETICA, ExtGState: { Screen: { BM: 'Screen' } } }));
		await recolour(doc, 'bw');
		expect(page.node.Resources()!.lookup(n('ExtGState'), PDFDict).lookup(n('Screen'), PDFDict).lookup(n('BM'))).toBe(n('Multiply'));
	});

	it('leaves nothing black behind text in black and white', async () => {
		const label = (words: string, x: number, y: number) => `BT /F 9 Tf ${x} ${y} Td (${words}) Tj ET `;
		const { doc, page } = await drawn(
			`0 0 0.4 rg 20 150 12 12 re f 20 120 12 12 re f 1 g ${label('1', 23, 153)}` +
			`1 1 0 RG 14 w 20 90 m 120 90 l S 0 g ${label('Marked', 30, 87)}` +
			`0.8 g BT /F 60 Tf 20 20 Td (DRAFT) Tj ET 0 g ${label('Body', 30, 30)}`,
			() => ({ Font: HELVETICA })
		);
		await recolour(doc, 'bw');
		const content = text(page);
		expect(content).toMatch(/1 g 0\.5 w 20 150 12 12 re B/);
		// Nothing is written on the second square.
		expect(content).toMatch(/(?<!w )20 120 12 12 re f/);
		expect(content).toMatch(/0\.7354 G 20 90 m 120 90 l S 0 G/);
		expect(shades(page)).toMatchObject({ 1: 0, Marked: 0, DRAFT: 0.7354, Body: 0 });
		// The same for a square that the page takes from somewhere else.
		const shared = await drawn(`/Dot Do 1 g ${label('2', 153, 153)}`, (made) => ({ Font: HELVETICA, XObject: { Dot: form(made, '0 0 0.4 rg 150 150 12 12 re f') } }));
		await recolour(shared.doc, 'bw');
		expect(inside(shared.page, 'Dot')).toMatch(/1 g .*150 150 12 12 re B/);
	});

	it('keeps a scan that has a stamp on it, with both of them readable', async () => {
		const scan = (made: PDFDocument) => stream(made, '\u00f0'.repeat(90) + '\u0010'.repeat(10), { Type: 'XObject', Subtype: 'Image', Width: 10, Height: 10, BitsPerComponent: 8, ColorSpace: 'DeviceGray' });
		const { doc, page } = await drawn('q 200 0 0 200 0 0 cm /Pic Do Q 0 g BT /F 9 Tf 150 190 Td (Page 1) Tj ET', (made) => ({ Font: HELVETICA, XObject: { Pic: scan(made) } }));
		await recolour(doc, 'bw');
		expect(text(page)).toContain('/Pic Do');
		const darkest = toGrey(Array(3).fill(Math.min(...pixels(doc, page)) / 255) as Rgb);
		const against = (shade: number) => contrastRatio({ r: darkest, g: darkest, b: darkest, alpha: 1 }, { r: shade, g: shade, b: shade, alpha: 1 });
		expect(against(0)).toBeGreaterThan(4.5);
		expect(against(1)).toBeGreaterThan(4.4);
	});

	it('keeps text readable on dark pages that also have bare paper or darker text', async () => {
		const words = (name: string, x: number) => `BT /F 9 Tf ${x} 100 Td (${name}) Tj ET `;
		const slide = async (content: string, base: number) => {
			const { doc, page } = await drawn(content, (made) => {
				const dot = (value: string, more = {}) => stream(made, value, { Type: 'XObject', Subtype: 'Image', Width: 1, Height: 1, BitsPerComponent: 8, ColorSpace: 'DeviceGray', ...more });
				return { Font: HELVETICA, XObject: { Plain: dot('\u0000'), Shape: dot('\u0000', { SMask: dot('\u00ff') }), Shadow: dot('\u0000', { SMask: dot('\u0080') }) } };
			});
			await recolour(doc, 'invert', { base });
			return { content: text(page), shades: shades(page) };
		};
		// White paper needs to turn dark for text that lies on it, which turns white.
		const half = await slide(`0 0 0.2 rg 0 0 120 200 re f 1 g ${words('Navy', 20)}0 g ${words('Paper', 150)}`, 0.002);
		expect(half.content).toMatch(/^q 0\.0\d* g 0 0 200 200 re f Q/);
		expect(half.shades).toMatchObject({ Navy: expect.closeTo(0, 1), Paper: 1 });
		expect((await slide(`0 0 0.2 rg 0 0 200 200 re f 1 g ${words('Navy', 20)}`, 0.002)).content).toMatch(/^1 g 1 G/);
		// So does a black picture that has its form from a mask or a clip, but not a shadow.
		expect((await slide('q 200 0 0 200 0 0 cm /Shape Do Q', 0)).content).toMatch(/^q 0 g 0 0 200 200 re f Q/);
		expect((await slide('q 9 9 150 150 re W n 200 0 0 200 0 0 cm /Plain Do Q', 0)).content).toMatch(/^q 0 g 0 0 200 200 re f Q/);
		expect((await slide('q 200 0 0 200 0 0 cm /Shadow Do Q', 0)).content).toMatch(/^1 g 1 G/);
		// Black on a middling blue: both are at least as dark as the page, but only the blue may turn white.
		const blue = await slide(`0.3 0.4 0.65 rg 0 0 200 200 re f 0 g ${words('Black', 20)}`, 0.13);
		expect(blue.shades.Black).toBe(0);
	});

	it('leaves a page as it is when it would take too long', async () => {
		/** Forms inside each other, each drawn five times by the next. */
		const nested = (made: PDFDocument) => {
			let inner = form(made, '0 0 0.4 rg 0 0 20 20 re f');
			for (let i = 1; i < 12; i++) inner = form(made, '/N Do '.repeat(5), { XObject: { N: inner } });
			return { XObject: { N: inner } };
		};
		const image = 'q 9 0 0 9 0 0 cm BI /W 8 /H 8 /BPC 8 /CS /RGB /F /LZW ID ';
		for (const [content, resources] of [['/N Do', nested], [image + 'EI('.repeat(31_000), undefined]] as const) {
			for (const mode of ['bw', 'invert'] as const) {
				const { doc, page } = await drawn(content, resources);
				const before = page.node.Contents();
				const started = performance.now();
				await expect(recolour(doc, mode)).rejects.toThrow();
				expect(performance.now() - started).toBeLessThan(15_000);
				expect(page.node.Contents()).toBe(before);
			}
		}
	}, 60_000);

	it('keeps a shared design’s photo on the page where nothing is written on it', async () => {
		const { doc, page } = await drawn('/Design Do', (made) => ({ Font: HELVETICA, XObject: { Design: stream(made, 'q 90 0 0 90 50 50 cm /Pic Do Q', { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 200, 200], Resources: { XObject: { Pic: photo(made) } } }) } }));
		const second = doc.addPage([200, 200]);
		second.node.set(PDFName.Resources, page.node.Resources()!);
		second.node.set(PDFName.Contents, stream(doc, '/Design Do 1 g BT /F 12 Tf 60 60 Td (Hi) Tj ET'));
		expect(await recolour(doc, 'invert', { keepPhotos: true })).toMatchObject({ photos: 1, pictures: 1 });
		expect(picture(doc, page, 'Design')).not.toBe(picture(doc, second, 'Design'));
	});

	it('lightens a picture behind words in black and white instead of leaving it out', async () => {
		const { doc, page } = await drawn('q 90 0 0 90 50 50 cm /Pic Do Q 1 g BT /F 12 Tf 60 60 Td (Hi) Tj ET', (made) => ({ Font: HELVETICA, XObject: { Pic: photo(made) } }));
		await recolour(doc, 'bw');
		expect(text(page)).toMatch(/\/Pic Do.*(?<!1 g )\(Hi\) Tj/);
		// Black text on its darkest spot still has a contrast of 10 to 1.
		expect(Math.min(...pixels(doc, page))).toBeGreaterThan(180);
	});

	it('changes a design at full size as such, though a thumbnail of it came first', async () => {
		const { doc, page } = await drawn('q 0.04 0 0 0.04 0 0 cm /Design Do Q /Design Do', (made) => ({ XObject: { Design: stream(made, '0 0 0.4 rg 20 20 100 60 re f', { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 200, 200] }) } }));
		await recolour(doc, 'bw');
		const [, large] = text(page).match(/\/(TiForm\S*) Do/)!;
		expect(inside(page, 'Design')).toMatch(/0 g 0 G|^ *20 20 100 60 re f/);
		expect(inside(page, large!)).toMatch(/1 g .*20 20 100 60 re B/);
	});

	it('shows letters that bring their own colours, whatever colour the text is set in', async () => {
		const { doc, page } = await drawn('1 g BT /T 10 Tf (a) Tj ET', (made) => ({ Font: { T: { Type: 'Font', Subtype: 'Type3', FontBBox: [0, 0, 9, 9], FontMatrix: [0.1, 0, 0, 0.1, 0, 0], FirstChar: 97, LastChar: 97, Widths: [10], Encoding: { Differences: [97, 'a'] }, CharProcs: { a: stream(made, '10 0 d0 1 0 0 rg 0 0 9 9 re f') }, Resources: {} } } }));
		await recolour(doc, 'bw');
		expect(text(page)).not.toContain('1 g (a)');
	});

	it('goes on after an inline picture whose data touches its end mark', async () => {
		const { doc, page } = await drawn('q 9 0 0 9 0 0 cm BI /W 2 /H 2 /BPC 8 /CS /G /F /AHx ID 00ff00ff>EI Q 0 0 1 rg BT /F 12 Tf 20 100 Td (Caf\u00e9 after it) Tj ET', () => ({ Font: HELVETICA }));
		await recolour(doc, 'grey');
		expect(text(page)).toMatch(/TiPicture\S* Do Q 0\.\d+ g BT/);
	});

	it('hands photo formats to the browser and says when one can’t be read', async () => {
		const jpeg = (made: PDFDocument) => ({ XObject: { Pic: stream(made, 'not really a photo', { Type: 'XObject', Subtype: 'Image', Width: 2, Height: 1, BitsPerComponent: 8, ColorSpace: 'DeviceRGB', Filter: 'DCTDecode' }) } });
		const codec = (data: number[] | null): PictureCodec => ({
			open: async () => ({ read: async () => data && { width: 2, height: 1, data: new Uint8ClampedArray(data) }, close: async () => {} }),
			jpeg: async (image, grey) => new Uint8Array([grey ? 1 : 3, ...image.data])
		});
		const readable = await drawn('q 40 0 0 40 0 0 cm /Pic Do Q', jpeg);
		expect(await recolour(readable.doc, 'grey', {}, codec([255, 0, 0, 255, 255, 255, 255, 255]))).toEqual({ photos: 0, pictures: 1, unchanged: 0 });
		const next = picture(readable.doc, readable.page);
		expect([next.dict.lookup(n('ColorSpace')), next.dict.lookup(n('Filter'))]).toEqual([n('DeviceGray'), n('DCTDecode')]);
		expect([...next.contents]).toEqual([1, 127, 127, 127, 255, 255, 255, 255, 255]);

		const broken = await drawn('q 40 0 0 40 0 0 cm /Pic Do Q', jpeg);
		expect(await recolour(broken.doc, 'grey', {}, codec(null))).toEqual({ photos: 0, pictures: 0, unchanged: 1 });
	});

	it('gives light pages dark paper when they are swapped on purpose, and copes with an empty page', async () => {
		const { doc, page } = await drawn('');
		doc.addPage().node.delete(PDFName.Contents);
		await recolour(doc, 'invert', { paper: true });
		expect(text(page)).toMatch(/^q 0 g 0 0 200 200 re f Q 1 g 1 G/);
		expect((await PDFDocument.load(await doc.save())).getPageCount()).toBe(2);
	});

	it('leaves a colour it can’t work out exactly as it was, and changes everything around it', async () => {
		const spot = (doc: PDFDocument, program: string) => ['Separation', 'Brass', 'DeviceRGB', stream(doc, program, { FunctionType: 4, Domain: [0, 1], Range: [0, 1, 0, 1, 0, 1] })];
		const content = '/Bad cs 0.5 scn 0 0 50 50 re f 1 0 0 rg 60 0 50 50 re f /Some cs 0.9 scn 0 60 50 50 re f 0.2 scn 60 60 50 50 re f';
		const resources = (doc: PDFDocument) => ({
			ColorSpace: {
				// Too little on its stack: it fails only once it is used.
				Bad: spot(doc, '{ add mul }'),
				// Works for some values and not for others.
				Some: spot(doc, '{ dup 0.5 lt { pop add } { dup dup } ifelse }')
			}
		});
		const grey = await drawn(content, resources);
		expect((await recolour(grey.doc, 'grey')).unchanged).toBeGreaterThan(0);
		expect(text(grey.page)).toMatch(/^\/Bad cs 0\.5 scn 0 0 50 50 re f 0\.\d+ g 60 0 50 50 re f \S+ g 0\.\d+ g 0 60 50 50 re f \/Some cs 0\.2 scn 60 60 50 50 re f/);
		const plain = await drawn(content, resources);
		await recolour(plain.doc, 'bw');
		expect(text(plain.page)).not.toMatch(/ cs | scn /);
	});

	it('changes nothing on a page it can’t read, and only skips a note or picture that is damaged', async () => {
		const broken = await drawn('1 0 0 rg 0 0 50 50 re f');
		broken.page.node.set(PDFName.Resources, broken.doc.context.obj([1, 2]) as never);
		const before = broken.page.node.Contents();
		await expect(recolour(broken.doc, 'grey')).rejects.toThrow();
		expect(broken.page.node.Contents()).toBe(before);

		// One of its two parts can't be unpacked, so it would be left out of the copy.
		const partly = await drawn('1 0 0 rg 0 0 50 50 re f');
		const { context } = partly.doc;
		partly.page.node.set(PDFName.Contents, context.obj([partly.page.node.get(PDFName.Contents)!, context.register(context.stream('BT (More) Tj ET', { Filter: 'BrotliDecode' }))]));
		await expect(recolour(partly.doc, 'grey')).rejects.toThrow();

		const { doc, page } = await drawn('/Photo Do 1 0 0 rg 0 0 50 50 re f', (d) => ({
			XObject: { Photo: d.context.register(d.context.stream(new Uint8Array(20), { Type: 'XObject', Subtype: 'Image', Width: 4, Height: 4, ColorSpace: 'DeviceRGB', BitsPerComponent: 8, Filter: 'DCTDecode' } as never)) }
		}));
		page.node.set(PDFName.Annots, doc.context.obj([{ Type: 'Annot', Subtype: 'Square', Rect: [0, 0, 9, 9], AP: { N: { On: [1] } } }, null, 3] as never));
		const report = await recolour(doc, 'grey', {}, {
			open: async () => ({ read: () => Promise.reject(new RangeError('Out of memory')), close: async () => {} }),
			jpeg: async () => new Uint8Array()
		});
		expect(report).toMatchObject({ pictures: 0, unchanged: 1 });
		expect(text(page)).toMatch(/0\.\d+ g 0 0 50 50 re f/);
		expect((await PDFDocument.load(await doc.save())).getPageCount()).toBe(1);
	});

	it('shares changed parts between pages instead of copying them for each one', async () => {
		const doc = await PDFDocument.create();
		const logo = stream(doc, '1 0 0 rg 0 0 5 5 re f', { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 5, 5] });
		for (let i = 0; i < 3; i++) {
			const page = doc.addPage([100, 100]);
			page.node.set(PDFName.Contents, stream(doc, '/Logo Do'));
			page.node.set(PDFName.Resources, doc.context.obj({ XObject: { Logo: logo } }));
		}
		await recolour(doc, 'grey');
		const refs = doc.getPages().map((page) => String(page.node.Resources()!.lookup(n('XObject'), PDFDict).get(n('Logo'))));
		expect(new Set(refs).size).toBe(1);
		expect(refs[0]).not.toBe(String(logo));
	});

	it('shows each page its own picture and font in a design without resources that they share', async () => {
		const doc = await PDFDocument.create();
		const plain = (content: string) => stream(doc, content, { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 100, 100] });
		const outer = plain('/Inner Do');
		const inner = plain('/Pic Do BT /F 9 Tf (Hi) Tj ET');
		const own = ['a', 'b'].map((shade) => ({
			Pic: stream(doc, shade, { Type: 'XObject', Subtype: 'Image', Width: 1, Height: 1, BitsPerComponent: 8, ColorSpace: 'DeviceGray' }),
			F: doc.context.register(doc.context.obj({ Type: 'Font', Subtype: 'Type1', BaseFont: 'Helvetica' }))
		}));
		for (const { Pic, F } of [own[0]!, own[1]!, own[0]!]) {
			const page = doc.addPage([100, 100]);
			page.node.set(PDFName.Contents, stream(doc, '/Outer Do'));
			page.node.set(PDFName.Resources, doc.context.obj({ Font: { F }, XObject: { Outer: outer, Inner: inner, Pic } }));
		}
		await recolour(doc, 'grey');
		const design = (dict: PDFDict, name: string) => dict.lookup(n('XObject'), PDFDict).lookup(n(name), PDFStream).dict.lookup(PDFName.Resources, PDFDict);
		const shown = doc.getPages().map((page) => {
			const used = design(design(page.node.Resources()!, 'Outer'), 'Inner');
			return { Pic: used.lookup(n('XObject'), PDFDict).get(n('Pic')), F: used.lookup(n('Font'), PDFDict).get(n('F')) };
		});
		expect(shown).toEqual([own[0], own[1], own[0]]);
		// The first and the last page still share one version.
		const refs = doc.getPages().map((page) => String(page.node.Resources()!.lookup(n('XObject'), PDFDict).get(n('Outer'))));
		expect([refs[0] === refs[1], refs[0] === refs[2]]).toEqual([false, true]);
	});
});

