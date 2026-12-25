import { crc32, deflateSync } from 'node:zlib';
import { decodePDFRawStream, PDFArray, PDFDocument, PDFName, PDFRawStream, PrintScaling, StandardFonts, degrees } from '@cantoo/pdf-lib';
import { describe, expect, it, vi } from 'vitest';
import { sheetPapers } from '../src/lib/page-art';
import { embedPage } from '../src/lib/pdf-print';
import { embedPicture, jpegProfile, openPicture, pngData, type PictureData } from '../src/lib/picture';
import { posterPdf } from '../src/lib/poster-pdf';
import { guideArt, posterPlan, rowName, sharpness, sharpnessNote, sizeOnSheets, type PosterPaper } from '../src/lib/poster';
import { device, file, pdfPlaces, pdfStrokes } from './helpers';

const [a4, a3, a5, letter] = sheetPapers;
const paper = (more: Partial<PosterPaper> = {}): PosterPaper => ({ paper: a4!, turn: 'auto', margin: 10, overlap: 10, marks: false, ...more });
const quiet = new AbortController().signal;

function chunk(type: string, data: Uint8Array) {
	const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
	const out = Buffer.alloc(body.length + 8);
	out.writeUInt32BE(data.length, 0);
	body.copy(out, 4);
	out.writeUInt32BE(crc32(body), body.length + 4);
	return out;
}

/** 8 bits a channel, unfiltered rows. */
function png(width: number, height: number, pixel: (x: number, y: number) => number[], colour = 2, interlace = 0, profile?: Uint8Array, exif?: Uint8Array): Uint8Array {
	const channels = pixel(0, 0).length;
	const raw = new Uint8Array((width * channels + 1) * height);
	for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) raw.set(pixel(x, y), y * (width * channels + 1) + 1 + x * channels);
	const head = Buffer.alloc(13);
	head.writeUInt32BE(width, 0);
	head.writeUInt32BE(height, 4);
	head.set([8, colour, 0, 0, interlace], 8);
	const data = deflateSync(raw);
	// Two data chunks, as larger files have.
	return Buffer.concat([
		Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head),
		...(profile ? [chunk('iCCP', Buffer.concat([Buffer.from('own\0\0', 'latin1'), deflateSync(profile)]))] : []),
		...(exif ? [chunk('eXIf', exif)] : []),
		...(colour === 3 ? [chunk('PLTE', new Uint8Array([200, 10, 20, 10, 200, 30, 20, 30, 200]))] : []),
		chunk('IDAT', data.subarray(0, 7)), chunk('IDAT', data.subarray(7)), chunk('IEND', new Uint8Array())
	]);
}
const photo = png(4, 2, (x, y) => [x * 60, y * 200, 90]);
const embed = (data: PictureData) => (doc: PDFDocument) => embedPicture(doc, data);

/** Where the poster's top left corner is on each page, in millimetres, from the matrix that places the picture. */
async function placements(bytes: Uint8Array) {
	const doc = await PDFDocument.load(bytes);
	const mm = (n: number) => (n * 25.4) / 72;
	return doc.getPages().map((page) => {
		const contents = page.node.Contents() as PDFArray;
		const text = contents.asArray().map((ref) => new TextDecoder().decode(decodePDFRawStream(doc.context.lookup(ref) as PDFRawStream).decode())).join('\n');
		const [a, b, c, d, e, f] = /([-\d. ]+) cm\n\/Picture/.exec(text)![1]!.trim().split(/\s+/).map(Number) as [number, number, number, number, number, number];
		const clip = /([-\d. ]+) re\nW\nn/.exec(text)?.[1]!.trim().split(/\s+/).map(Number);
		const tall = page.getHeight();
		return {
			matrix: [a, b, c, d, e, f] as const,
			picture: { x: mm(e), y: mm(tall - f - d), width: mm(a), height: mm(d) },
			clip: clip && { x: mm(clip[0]!), y: mm(tall - clip[1]! - clip[3]!), width: mm(clip[2]!), height: mm(clip[3]!) },
			width: mm(page.getWidth()), height: mm(tall)
		};
	});
}

describe('poster plans', () => {
	it('covers the whole poster with the fewest sheets, each overlapping the next by the set amount', () => {
		// A1 on A4: 4 × 4 upright sheets or 3 × 5 on their side.
		const plan = posterPlan(594, 841, paper());
		expect([plan.columns, plan.rows, plan.landscape]).toEqual([3, 5, true]);
		expect(posterPlan(594, 841, paper({ turn: 'portrait' })).sheets).toHaveLength(16);
		for (const s of plan.sheets) {
			const right = plan.sheets.find((n) => n.row === s.row && n.column === s.column + 1);
			const below = plan.sheets.find((n) => n.column === s.column && n.row === s.row + 1);
			if (right) expect(s.x + s.width - right.x).toBeCloseTo(10, 6);
			else expect(s.x + s.width).toBeCloseTo(594, 6);
			if (below) expect(s.y + s.height - below.y).toBeCloseTo(10, 6);
			else expect(s.y + s.height).toBeCloseTo(841, 6);
			// No sheet is left blank or repeats only what its neighbour already has.
			expect(s.width).toBeGreaterThan(10);
			expect(s.height).toBeGreaterThan(10);
		}
		expect(plan.sheets.map((s) => s.name).slice(0, 4)).toEqual(['A1', 'A2', 'A3', 'B1']);
	});

	it('uses one sheet for a poster that fits it, and no extra sheet for a rounding error', () => {
		expect(posterPlan(190, 277, paper()).sheets).toHaveLength(1);
		expect(posterPlan(190.0001, 277, paper({ turn: 'portrait' })).columns).toBe(1);
		expect(posterPlan(191, 277, paper({ turn: 'portrait' })).columns).toBe(2);
	});

	it('fills a chosen number of sheets without going over', () => {
		for (const o of [paper(), paper({ turn: 'portrait', overlap: 0 }), paper({ paper: letter!, margin: 12.7, overlap: 6 }), paper({ paper: a5!, turn: 'landscape' })])
			for (const [columns, rows] of [[1, 1], [2, 2], [3, 1], [2, 5]] as const) for (const aspect of [0.4, 1, 1.5, 4]) {
				const size = sizeOnSheets(columns, rows, aspect, o);
				expect(size.width / size.height).toBeCloseTo(aspect, 9);
				// Other sheets might need fewer, but not so many across and down as were asked for.
				const plan = posterPlan(size.width, size.height, { ...o, turn: size.turn });
				expect(plan.columns).toBeLessThanOrEqual(columns);
				expect(plan.rows).toBeLessThanOrEqual(rows);
				expect(plan.columns === columns || plan.rows === rows).toBe(true);
			}
	});

	it('handles very tall and very large posters', () => {
		const banner = posterPlan(180, 10_000, paper({ turn: 'landscape' }));
		expect([banner.columns, banner.rows]).toEqual([1, 56]);
		expect(banner.sheets.at(-1)!.name).toBe('BD1');
		expect([0, 25, 26, 51, 52, 701, 702].map(rowName)).toEqual(['A', 'Z', 'AA', 'AZ', 'BA', 'ZZ', 'AAA']);
		expect(() => posterPlan(10_000, 10_000, paper())).toThrow(/needs \d+ sheets/);
		expect(posterPlan(4_000, 5_000, paper({ paper: a3! })).sheets.length).toBeLessThanOrEqual(200);
		expect(() => posterPlan(20_000, 300, paper())).toThrow('2 cm to 10 m');
		expect(() => posterPlan(NaN, 300, paper())).toThrow('2 cm to 10 m');
		expect(() => posterPlan(600, 800, paper({ margin: 40, overlap: 50, paper: a5! }))).toThrow('too little');
	});

	it('works out how sharp a picture looks, and warns only when it is too small', () => {
		expect(sharpness(3000, 508).ppi).toBeCloseTo(150, 6);
		expect(sharpness(3000, 508).metres).toBeCloseTo(0.58, 2);
		const note = (width: number, mm: number) => sharpnessNote({ width, height: width }, { width: mm });
		expect(note(6000, 508).warn).toBe(false);
		expect(note(2000, 508).warn).toBe(false);
		const small = note(1000, 1000);
		expect(small.warn).toBe(true);
		expect(small.text).toMatchObject({ values: { ppi: 25, metres: '3.4', width: 25, height: 25 } });
	});
});

describe('poster PDFs', { timeout: 60_000 }, () => {
	it('puts each part of the picture in its place, so the sheets join up', async () => {
		const plan = posterPlan(594, 420, paper({ turn: 'landscape', margin: 5, marks: true }));
		const bytes = await posterPdf(plan, false, 'cm', embed(pngData(photo)!), quiet, () => {});
		const pages = await placements(bytes);
		expect(pages).toHaveLength(plan.sheets.length);
		for (const [i, page] of pages.entries()) {
			const s = plan.sheets[i]!;
			expect([page.width, page.height]).toEqual([expect.closeTo(297, 2), expect.closeTo(210, 2)]);
			expect(page.picture.x).toBeCloseTo(10 - s.x, 2);
			expect(page.picture.y).toBeCloseTo(10 - s.y, 2);
			expect(page.picture.width).toBeCloseTo(594, 2);
			expect(page.picture.height).toBeCloseTo(420, 2);
			expect(page.clip).toEqual({ x: expect.closeTo(10, 2), y: expect.closeTo(10, 2), width: expect.closeTo(s.width, 2), height: expect.closeTo(s.height, 2) });
		}
		// The next sheet's trimmed edge goes on the dashed marks, where this sheet has the same part of the picture.
		const [first, second] = pages;
		const marks = await pdfStrokes(bytes, 0);
		const dashes = marks.filter((m) => Math.abs(m.x1 - m.x2) < 1e-6 && Math.abs(m.width - 0.35) < 0.01);
		expect(dashes).toHaveLength(2);
		expect(dashes[0]!.x1 - first!.picture.x).toBeCloseTo(second!.clip!.x - second!.picture.x, 1);
		// Marks stay off the picture.
		for (const m of marks) expect(Math.min(m.x1, m.x2) < 10 || Math.max(m.x1, m.x2) > 287 || Math.max(m.y1, m.y2) < 10 || Math.min(m.y1, m.y2) > 200).toBe(true);
	});

	it('keeps every mark and name clear of the edge that the printer leaves blank', async () => {
		for (const margin of [5, 6, 12.7]) {
			const bytes = await posterPdf(posterPlan(400, 300, paper({ margin, marks: true })), false, 'cm', embed(pngData(photo)!), quiet, () => {});
			for (const [i, { width, height, text }] of (await pdfPlaces(bytes)).entries()) {
				const marks = await pdfStrokes(bytes, i);
				expect(marks.length, `${margin} mm`).toBeGreaterThanOrEqual(8);
				const places = [...marks.flatMap((m) => [[m.x1, m.y1], [m.x2, m.y2]]), ...text.flatMap((t) => [[t.x, t.y], [t.x + t.width, t.y]])];
				for (const [x, y] of places) expect(Math.min(x!, y!, width - x!, height - y!), `${margin} mm, page ${i + 1}`).toBeGreaterThanOrEqual(margin - 0.01);
			}
		}
	});

	it('explains only the marks that are on the sheets', () => {
		const says = (o: Partial<PosterPaper>) => guideArt(posterPlan(500, 400, paper(o)), 'cm').art.labels.map((l) => l.text).join(' ');
		expect(says({ marks: true })).toMatch(/Cut along the solid marks\..*the edge meets the dashed marks\./);
		// Without an overlap no dashed marks are drawn, and without marks nothing is.
		expect(says({ marks: true, overlap: 0 })).toMatch(/Cut along the solid marks\..*the picture lines up\./);
		for (const overlap of [0, 10]) expect(says({ marks: false, overlap })).not.toMatch(/solid|dashed/);
	});

	it('stores the picture once however many sheets use it, and names every sheet', async () => {
		const big = png(400, 300, (x, y) => [(x * 7919 + y * 104729) % 251, (x * y) % 241, (x ^ y) % 256]);
		const small = await posterPdf(posterPlan(200, 150, paper({ margin: 5, marks: true })), false, 'cm', embed(pngData(big)!), quiet, () => {});
		const plan = posterPlan(2000, 1500, paper({ margin: 5, marks: true }));
		const large = await posterPdf(plan, true, 'cm', embed(pngData(big)!), quiet, () => {});
		expect(plan.sheets.length).toBeGreaterThan(60);
		expect(large.length - small.length).toBeLessThan(plan.sheets.length * 1000 + 8000);
		const pages = await pdfPlaces(large);
		expect(pages).toHaveLength(plan.sheets.length + 1);
		expect(pages[0]!.text[0]!.str).toBe('Poster guide: 200 × 150 cm');
		pages.slice(1).forEach((page, i) => expect(page.text.map((t) => t.str).join(' ')).toContain(`${plan.sheets[i]!.name} `));
		expect(pages.at(-1)!.text.map((t) => t.str).join('')).toContain(`${plan.sheets.length}/${plan.sheets.length}`);
		expect((await PDFDocument.load(large)).catalog.getViewerPreferences()?.getPrintScaling()).toBe(PrintScaling.None);
	});

	it('keeps the guide’s text and names on the page, for one sheet and for many', async () => {
		for (const [width, height, o] of [[190, 277, paper()], [4000, 3000, paper({ paper: a3! })], [300, 2000, paper({ paper: a5! })]] as const) {
			const plan = posterPlan(width, height, o);
			const [guide] = await pdfPlaces(await posterPdf(plan, true, 'in', embed(pngData(photo)!), quiet, () => {}));
			for (const t of guide!.text) {
				expect(t.x, t.str).toBeGreaterThan(8);
				expect(t.x + t.width, t.str).toBeLessThan(guide!.width - 8);
				expect(t.y, t.str).toBeLessThan(guide!.height - 8);
			}
			expect(guide!.text.filter((t) => /^[A-Z]+\d+$/.test(t.str))).toHaveLength(plan.sheets.length);
		}
	});

	it('spreads a turned PDF page as vectors, the way it is read', async () => {
		const source = await PDFDocument.create();
		source.addPage([300, 400]);
		const page = source.addPage([200, 400]);
		page.setRotation(degrees(90));
		page.drawText('Up', { x: 20, y: 30, size: 20, font: await source.embedFont(StandardFonts.Helvetica) });
		const plan = posterPlan(800, 400, paper());
		const pdf = await source.save();
		const bytes = await posterPdf(plan, false, 'cm', (doc) => embedPage(pdf, 'page.pdf', 1, doc), quiet, () => {});
		// At 90° the text's corner (20, 30) is 30 from the left and 20 from the top of a 400 × 200 page.
		const places = await pdfPlaces(bytes);
		const hit = places.flatMap((p, i) => p.text.map((t) => ({ ...t, sheet: plan.sheets[i]! }))).find((t) => t.str === 'Up')!;
		expect(hit.sheet.x + hit.x - 10).toBeCloseTo(60, 1);
		expect(hit.sheet.y + hit.y - 10).toBeCloseTo(40, 1);
	});

	it('stops when cancelled', async () => {
		const stop = new AbortController();
		stop.abort();
		await expect(posterPdf(posterPlan(400, 400, paper()), true, 'cm', embed(pngData(photo)!), stop.signal, () => {})).rejects.toThrow('Cancelled');
	});
});

describe('pictures in PDFs', { timeout: 60_000 }, () => {
	async function decoded(data: PictureData) {
		const doc = await PDFDocument.create();
		const page = doc.addPage([100, 100]);
		(await embedPicture(doc, data))(page, { x: 0, y: 0, width: 100, height: 100 });
		const { getDocument, OPS } = await import('pdfjs-dist/legacy/build/pdf.mjs');
		const task = getDocument({ data: await doc.save(), isOffscreenCanvasSupported: false, useSystemFonts: false });
		const opened = await (await task.promise).getPage(1);
		const ops = await opened.getOperatorList();
		const at = ops.fnArray.findIndex((fn) => fn === OPS.paintImageXObject);
		const name = (ops.argsArray as unknown[][])[at]![0] as string;
		const image = await new Promise<{ width: number; height: number; kind: number; data: Uint8Array }>((resolve) => opened.objs.get(name, resolve as never));
		await task.destroy();
		const step = image.data.length / (image.width * image.height);
		return { width: image.width, height: image.height, pixel: (x: number, y: number) => [...image.data.subarray((y * image.width + x) * step, (y * image.width + x) * step + 3)] };
	}

	it('passes an ordinary PNG’s data straight through with every pixel intact', async () => {
		const image = await decoded(pngData(photo)!);
		expect([image.width, image.height]).toEqual([4, 2]);
		for (let y = 0; y < 2; y++) for (let x = 0; x < 4; x++) expect(image.pixel(x, y)).toEqual([x * 60, y * 200, 90]);
		const palette = await decoded(pngData(png(3, 1, (x) => [x], 3))!);
		expect([0, 1, 2].map((x) => palette.pixel(x, 0))).toEqual([[200, 10, 20], [10, 200, 30], [20, 30, 200]]);
	});

	it('states a picture’s own colour profile, but never one that doesn’t fit it', async () => {
		const profile = (space: string) => {
			const b = Buffer.alloc(200, 7);
			b.writeUInt32BE(200, 0);
			b[8] = 4;
			b.write(`${space}XYZ `, 16, 'latin1');
			b.write('acsp', 36, 'latin1');
			return b;
		};
		const [rgb, gray] = [profile('RGB '), profile('GRAY')];
		async function stated(data: PictureData | null) {
			const doc = await PDFDocument.create();
			(await embedPicture(doc, data!))(doc.addPage([100, 100]), { x: 0, y: 0, width: 100, height: 100 });
			const saved = await PDFDocument.load(await doc.save());
			const name = (text: string) => PDFName.of(text);
			const [image] = saved.context.enumerateIndirectObjects().flatMap(([, o]) => (o instanceof PDFRawStream && o.dict.get(name('Subtype')) === name('Image') ? [o] : []));
			let space = image!.dict.lookup(name('ColorSpace'));
			if (space instanceof PDFArray && space.get(0) === name('Indexed')) space = space.lookup(1);
			if (!(space instanceof PDFArray)) return String(space);
			const own = space.lookup(1) as PDFRawStream;
			return [String(space.get(0)), String(own.dict.get(name('N'))), Buffer.from(decodePDFRawStream(own).decode())];
		}
		const colour = (x: number) => [x, 9, 9];
		expect(await stated(pngData(png(2, 2, colour, 2, 0, rgb)))).toEqual(['/ICCBased', '3', rgb]);
		expect(await stated(pngData(png(2, 2, (x) => [x], 3, 0, rgb)))).toEqual(['/ICCBased', '3', rgb]);
		expect(await stated(pngData(png(2, 2, (x) => [x], 0, 0, gray)))).toEqual(['/ICCBased', '1', gray]);
		// Common in practice, and a PDF that says so doesn't open everywhere.
		expect(await stated(pngData(png(2, 2, (x) => [x], 0, 0, rgb)))).toBe('/DeviceGray');
		expect(await stated(pngData(png(2, 2, colour, 2, 0, Buffer.from('not a profile'))))).toBe('/DeviceRGB');
		expect(await stated(pngData(png(2, 2, colour)))).toBe('/DeviceRGB');

		const segment = (marker: number, data: Uint8Array) => Buffer.concat([Buffer.from([0xff, marker, 0, data.length + 2]), data]);
		const part = (n: number, data: Uint8Array) => segment(0xe2, Buffer.concat([Buffer.from(`ICC_PROFILE\0${String.fromCharCode(n, 2)}`, 'latin1'), data]));
		const jpeg = (channels: number) => new Uint8Array(Buffer.concat([
			Buffer.from([0xff, 0xd8]), part(2, rgb.subarray(120)), part(1, rgb.subarray(0, 120)),
			segment(0xc0, new Uint8Array([8, 0, 8, 0, 8, channels, ...Array.from({ length: channels }, (_, i) => [i + 1, 0x11, 0]).flat()])),
			Buffer.from([0xff, 0xda, 0, 2, 1, 2, 0xff, 0xd9])
		]));
		const photo = (channels: number): PictureData => ({ type: 'jpeg', bytes: jpeg(channels), orientation: 1, profile: jpegProfile(jpeg(channels)) });
		expect(await stated(photo(3))).toEqual(['/ICCBased', '3', rgb]);
		expect(await stated(photo(1))).toBe('/DeviceGray');
		expect(await stated(photo(4))).toBe('/DeviceCMYK');
	});

	it('knows how many pixels of a large photo a phone keeps, which decides how sharp it prints', async () => {
		// Enough of a browser to redraw a picture. What it draws doesn't matter here.
		vi.stubGlobal('createImageBitmap', async () => ({ width: 5712, height: 4284, close() {} }));
		vi.stubGlobal('OffscreenCanvas', class {
			constructor(public width: number, public height: number) {}
			getContext = () => ({ fillRect() {}, drawImage() {} });
			convertToBlob = async () => new Blob(['jpeg']);
		});
		try {
			const heic = file('IMG_1.heic', 'image/heic', new Uint8Array([0, 0, 0, 24, ...Buffer.from('ftypheic'), ...new Uint8Array(12)]));
			const phone = await openPicture(heic, { ...device, platform: 'ios' }, quiet);
			expect(phone).toMatchObject({ width: 5712, height: 4284, stored: { width: 4619, height: 3464 } });
			expect(sharpnessNote(phone.stored, { width: 900 }).text).toMatchObject({ values: { ppi: 130 } });
			expect((await openPicture(heic, device, quiet)).stored).toEqual({ width: 5712, height: 4284 });
		} finally {
			vi.unstubAllGlobals();
		}
	});

	it('leaves transparent, interlaced and turned PNG files to be redrawn', () => {
		expect(pngData(png(2, 2, () => [1, 2, 3, 128], 6))).toBeNull();
		expect(pngData(png(2, 2, () => [1, 2, 3], 2, 1))).toBeNull();
		expect(pngData(photo.subarray(0, photo.length - 30))).toBeNull();
		// The browser stands these upright, and their size with it. Their data still lies on its side.
		const facing = (orientation: number) => pngData(png(4, 2, () => [1, 2, 3], 2, 0, undefined, new Uint8Array([0x49, 0x49, 42, 0, 8, 0, 0, 0, 1, 0, 0x12, 1, 3, 0, 1, 0, 0, 0, orientation, 0, 0, 0, 0, 0, 0, 0])));
		expect([facing(6), facing(3), facing(1)]).toEqual([null, null, expect.objectContaining({ width: 4, height: 2 })]);
	});

	it('stands a photo upright for each way a camera records it', async () => {
		// Only the header matters here: pdf-lib reads the size and stores the rest as it is.
		const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xc0, 0, 11, 8, 0, 8, 0, 8, 1, 1, 0x11, 0, 0xff, 0xda, 0, 2, 1, 2, 0xff, 0xd9]);
		// From the EXIF standard: the corner of the first stored pixel, and which way the first row runs from it.
		const expected: Record<number, [corner: string, along: string]> = {
			1: ['top left', 'right'], 2: ['top right', 'left'], 3: ['bottom right', 'left'], 4: ['bottom left', 'right'],
			5: ['top left', 'down'], 6: ['top right', 'down'], 7: ['bottom right', 'up'], 8: ['bottom left', 'up']
		};
		for (const [orientation, [corner, along]] of Object.entries(expected)) {
			const doc = await PDFDocument.create();
			const page = doc.addPage([400, 200]);
			(await embedPicture(doc, { type: 'jpeg', bytes: jpeg, orientation: Number(orientation) }))(page, { x: 50, y: 20, width: 300, height: 150 });
			const [a, b, c, d, e, f] = (await placements(await doc.save()))[0]!.matrix;
			const at = (u: number, v: number) => [a * u + c * v + e, b * u + d * v + f] as const;
			// A stored picture's first pixel is at (0, 1) in the PDF's unit square.
			const [x, y] = at(0, 1);
			expect(`${y > 95 ? 'top' : 'bottom'} ${x < 200 ? 'left' : 'right'}`, orientation).toBe(corner);
			const [nx, ny] = at(1, 1);
			expect(Math.abs(nx - x) > 1 ? (nx > x ? 'right' : 'left') : ny > y ? 'up' : 'down', orientation).toBe(along);
			const xs = [at(0, 0), at(1, 0), at(0, 1), at(1, 1)];
			expect([Math.min(...xs.map((p) => p[0])), Math.max(...xs.map((p) => p[0])), Math.min(...xs.map((p) => p[1])), Math.max(...xs.map((p) => p[1]))]).toEqual([50, 350, 20, 170]);
			expect(page.node.Resources()?.has(PDFName.of('XObject'))).toBe(true);
		}
	});
});
