import { degrees, PDFDict, PDFDocument, PDFName, PDFStream, type PDFPage } from '@cantoo/pdf-lib';
import { getDocument, OPS, Util, VerbosityLevel } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { describe, expect, it } from 'vitest';
import { dropUnused } from '../src/lib/pdf';
import { isolateContent, joinContents } from '../src/lib/pdf-content';
import { letterheadPdf, type LetterheadOptions } from '../src/lib/pdf-letterhead';
import { reviewPdf } from '../src/lib/pdf-review';
import { sampleLetter, sampleLetterhead } from '../src/lib/pdf-samples';
import { u8Part } from '../src/lib/util';
import { bytes, file, pdfLines } from './helpers';

const n = PDFName.of;
const signal = new AbortController().signal;
const latin = (page: PDFPage) => new TextDecoder().decode(joinContents(page.node.Contents()).bytes);

async function put(doc: PDFDocument | Uint8Array, options: Partial<LetterheadOptions> & Pick<LetterheadOptions, 'first' | 'next'>) {
	const data = doc instanceof Uint8Array ? doc : await doc.save();
	const made = await letterheadPdf(await reviewPdf(file('letter.pdf', 'application/pdf', u8Part(data)), signal), { pages: 'all', place: 'behind', ...options }, 'out.pdf', signal);
	const out = await bytes(made.file);
	// Page contents that were replaced don't stay in the file. Its own index and containers aren't part of the document.
	const lean = await PDFDocument.load(out);
	const parts = lean.context.enumerateIndirectObjects().filter(([, object]) => !(object instanceof PDFStream && [n('ObjStm'), n('XRef')].includes(object.dict.get(n('Type')) as PDFName)));
	await dropUnused(lean);
	expect(parts.filter(([ref]) => !lean.context.lookup(ref))).toEqual([]);
	return { ...made, data: out, doc: await PDFDocument.load(out) };
}

/** A letterhead with its name at the top left, and a letter with one line. */
async function pair(size: [number, number] = [400, 600]) {
	const letterhead = await PDFDocument.create();
	letterhead.addPage([400, 600]).drawText('HEAD', { x: 20, y: 570, size: 20 });
	const letter = await PDFDocument.create();
	letter.addPage(size).drawText('Dear all', { x: 60, y: 300, size: 12 });
	return { letterhead, letter };
}

/** Where a word starts on the page as it is shown, from the top left, and which way it runs. */
async function word(data: Uint8Array, wanted: string, index = 0) {
	const task = getDocument({ data: data.slice(), verbosity: VerbosityLevel.ERRORS });
	const page = await (await task.promise).getPage(index + 1);
	const view = page.getViewport({ scale: 1 });
	const item = (await page.getTextContent({ includeMarkedContent: false })).items.find((i) => 'str' in i && i.str === wanted);
	const order = (await page.getOperatorList()).fnArray;
	await task.destroy();
	if (!item || !('transform' in item)) return undefined;
	const m = Util.transform(view.transform, item.transform);
	// Adding 0 turns -0 into 0.
	return { x: Math.round(m[4]), y: Math.round(m[5]), along: [Math.round(m[0]) + 0, Math.round(m[1]) + 0], order };
}

describe('PDF letterhead', () => {
	it('puts a full first page and a plainer one after it behind a letter, and keeps every word', async () => {
		const letter = await sampleLetter();
		const letterhead = await PDFDocument.load(await sampleLetterhead());
		const { data, report } = await put(letter, { first: { source: { pdf: letterhead, page: 0 }, spot: 'page' }, next: { source: { pdf: letterhead, page: 1 }, spot: 'page' } });
		expect(report).toEqual({ stamped: 2, cleared: 0 });
		const [before, after] = [await pdfLines(letter), await pdfLines(data)];
		for (const [i, page] of before.entries()) for (const line of page) expect(after[i]!.join('\n')).toContain(line);
		expect(after[0]!.join()).toMatch(/First Fridays/);
		expect(after[1]!.join()).not.toMatch(/First Fridays/);
		expect(after[1]!.join()).toMatch(/Canal Street Night Market/);
	});

	it.each([0, 90, 180, 270])('stands upright at the top of a cropped page turned by %s°', async (angle) => {
		const { letterhead, letter } = await pair([500, 700]);
		const page = letter.getPage(0);
		page.setMediaBox(0, 0, 700, 700);
		// The visible part is 400 × 600 the way it is read.
		page.setCropBox(50, 60, angle % 180 ? 600 : 400, angle % 180 ? 400 : 600);
		page.setRotation(degrees(angle));
		const { data } = await put(letter, { first: { source: { pdf: letterhead, page: 0 }, spot: 'page' }, next: null });
		expect(await word(data, 'HEAD')).toMatchObject({ x: 20, y: 30, along: [20, 0] });
	});

	it('undoes the turn and crop of the letterhead’s own page', async () => {
		const { letterhead, letter } = await pair();
		const sheet = letterhead.getPage(0);
		sheet.setSize(700, 700);
		sheet.setCropBox(0, 200, 600, 400);
		sheet.setRotation(degrees(90));
		const { data } = await put(letter, { first: { source: { pdf: letterhead, page: 0 }, spot: 'page' }, next: null });
		// Turned clockwise by a quarter, the word runs down the page.
		expect(await word(data, 'HEAD')).toMatchObject({ along: [0, 20] });
	});

	it('fits, fills or lines up with an edge without stretching', async () => {
		const { letterhead, letter } = await pair([800, 600]);
		const at = async (spot: 'page' | 'cover' | 'top' | 'bottom') => word((await put(letter, { first: { source: { pdf: letterhead, page: 0 }, spot }, next: null })).data, 'HEAD');
		expect(await at('page')).toMatchObject({ x: 220, y: 30, along: [20, 0] });
		letter.getPage(0).setSize(440, 600);
		expect(await at('page')).toMatchObject({ x: 40, y: 30, along: [20, 0] });
		expect(await at('cover')).toMatchObject({ x: 22, y: 3, along: [22, 0] });
		letter.getPage(0).setSize(800, 600);
		const strip = await PDFDocument.create();
		strip.addPage([400, 50]).drawText('STRIP', { x: 20, y: 10, size: 20 });
		const strips = async (spot: 'top' | 'bottom') => word((await put(letter, { first: { source: { pdf: strip, page: 0 }, spot }, next: null })).data, 'STRIP');
		expect(await strips('top')).toMatchObject({ x: 40, y: 80, along: [40, 0] });
		expect(await strips('bottom')).toMatchObject({ x: 40, y: 580 });
	});

	it('takes out a white sheet that would hide the letterhead, wherever it is nested, but nothing else', async () => {
		const { letterhead, letter } = await pair();
		const stationery = { source: { pdf: letterhead, page: 0 }, spot: 'page' } as const;
		const draw = (content: string, resources = {}) => {
			const { node, doc } = letter.getPage(0);
			node.set(PDFName.Contents, doc.context.register(doc.context.stream(content)));
			node.set(PDFName.Resources, doc.context.obj(resources) as PDFDict);
		};
		draw('1 1 1 RG 1 1 1 rg 0 0 400 600 re f 0 g 10 10 50 50 re f');
		let made = await put(letter, { first: stationery, next: null });
		expect(made.report.cleared).toBe(1);
		expect(latin(made.doc.getPage(0))).not.toMatch(/400 600 re/);
		expect(latin(made.doc.getPage(0))).toMatch(/10 10 50 50 re f/);

		const inner = letter.context.register(letter.context.stream('0 0 0 0 k 0 0 400 600 re f 0 g 5 5 5 5 re f', { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 400, 600] }));
		draw('q /Inner Do Q', { XObject: { Inner: inner } });
		made = await put(letter, { first: stationery, next: null });
		expect(made.report.cleared).toBe(1);

		for (const content of ['1 0.9 0.8 rg 0 0 400 600 re f', '0 g 5 5 9 9 re f 1 g 0 0 400 600 re f', '1 g 0 0 200 300 re f', '/Spot cs 1 scn 0 0 400 600 re f']) {
			draw(content, { ColorSpace: { Spot: ['Separation', 'Blue', 'DeviceRGB', { FunctionType: 2, Domain: [0, 1], C0: [1, 1, 1], C1: [0, 0, 1], N: 1 }] } });
			made = await put(letter, { first: stationery, next: null });
			expect(made.report.cleared, content).toBe(0);
		}
	});

	it('draws in front or blends after the page’s own content, even when that leaves its state open', async () => {
		const { letterhead, letter } = await pair();
		const { node, doc } = letter.getPage(0);
		node.set(PDFName.Contents, doc.context.register(doc.context.stream('Q 2 0 0 2 0 0 cm q 0.5 0 0 0.5 0 0 cm 0 g 10 10 50 50 re f')));
		const stationery = { source: { pdf: letterhead, page: 0 }, spot: 'page' } as const;
		for (const place of ['front', 'blend'] as const) {
			const { data, doc: made } = await put(letter, { first: stationery, next: null, place });
			const found = await word(data, 'HEAD');
			expect(found).toMatchObject({ x: 20, y: 30, along: [20, 0] });
			expect(found!.order.indexOf(OPS.showText)).toBeGreaterThan(found!.order.indexOf(OPS.constructPath));
			expect(/TiBlend\S* gs/.test(latin(made.getPage(0)))).toBe(place === 'blend');
		}
	});

	it('keeps what follows an inline picture whose data touches its end mark', async () => {
		const { letterhead, letter } = await pair();
		const { context } = letter;
		const page = letter.getPage(0);
		const stamp = context.register(context.stream('q 9 0 0 9 0 0 cm BI /W 2 /H 2 /BPC 8 /CS /G /F /AHx ID 00ff00ff>EI Q', {}));
		page.node.set(PDFName.Contents, context.obj([stamp, ...page.node.normalizedEntries().Contents!.asArray()]));
		for (const place of ['front', 'blend', 'behind'] as const) {
			const { data } = await put(letter, { place, first: { source: { pdf: letterhead, page: 0 }, spot: 'page' }, next: null });
			const words = (await pdfLines(data)).flat().join();
			expect([/Dear all/.test(words), /HEAD/.test(words)], place).toEqual([true, true]);
		}
	});

	it.each([true, false])('changes a white sheet that all pages share only once (with resources of its own: %s)', async (own) => {
		const { letterhead } = await pair();
		const letter = await PDFDocument.create();
		const { context } = letter;
		// Hard to compress, so that a copy for each page would show.
		const lines = Array.from({ length: 400 }, (_, i) => `${(i * 7919) % 397} ${(i * 104729) % 593} m ${(i * 31) % 389} ${(i * 1299709) % 587} l S`).join('\n');
		const sheet = context.register(context.flateStream(`1 g 0 0 400 600 re f 0 g BT /F1 12 Tf 60 300 Td (Shared) Tj ET ${lines}`, { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 400, 600], ...(own ? { Resources: { Font: { F1: { Type: 'Font', Subtype: 'Type1', BaseFont: 'Helvetica' } } } } : {}) }));
		for (let i = 0; i < 20; i++) {
			const page = letter.addPage([400, 600]);
			page.node.setXObject(PDFName.of('Sheet'), sheet);
			page.node.set(PDFName.Contents, context.register(context.stream('/Sheet Do', {})));
			// Without its own, the sheet takes its font from the page.
			page.node.setFontDictionary(PDFName.of('F1'), context.register(context.obj({ Type: 'Font', Subtype: 'Type1', BaseFont: 'Helvetica' })));
		}
		const size = (await letter.save()).length;
		const { data, report } = await put(letter, { first: { source: { pdf: letterhead, page: 0 }, spot: 'page' }, next: { source: { pdf: letterhead, page: 0 }, spot: 'page' } });
		expect(report).toEqual({ stamped: 20, cleared: 20 });
		expect(data.length).toBeLessThan(size * 3);
		expect((await pdfLines(data)).every((page) => page.join().includes('Shared'))).toBe(true);
	});

	it('shows each page its own picture in a design that they share', async () => {
		const { letterhead } = await pair();
		const letter = await PDFDocument.create();
		const { context } = letter;
		const design = (content: string) => context.register(context.stream(content, { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 400, 600] }));
		const outer = design('/Inner Do');
		// The picture comes after the white sheet, and one more design draws it.
		const inner = design('1 g 0 0 400 600 re f 0 g 10 10 5 5 re f /Last Do');
		const last = design('q 90 0 0 90 50 50 cm /Pic Do Q');
		for (const shade of ['a', 'b']) {
			const page = letter.addPage([400, 600]);
			for (const [name, ref] of Object.entries({ Outer: outer, Inner: inner, Last: last })) page.node.setXObject(n(name), ref);
			page.node.setXObject(n('Pic'), context.register(context.stream(shade, { Type: 'XObject', Subtype: 'Image', Width: 1, Height: 1, BitsPerComponent: 8, ColorSpace: 'DeviceGray' })));
			page.node.set(PDFName.Contents, context.register(context.stream('/Outer Do', {})));
		}
		const { doc, report } = await put(letter, { first: { source: { pdf: letterhead, page: 0 }, spot: 'page' }, next: { source: { pdf: letterhead, page: 0 }, spot: 'page' } });
		expect(report).toEqual({ stamped: 2, cleared: 2 });
		const inside = (dict: PDFDict, name: string) => dict.lookup(n('XObject'), PDFDict).lookup(n(name), PDFStream);
		expect(doc.getPages().map((page) => new TextDecoder().decode(inside(inside(page.node.Resources()!, 'Outer').dict.lookup(PDFName.Resources, PDFDict), 'Pic').getContents()))).toEqual(['a', 'b']);
	});

	it('keeps links, fields and shared resources, and only touches the chosen pages', async () => {
		const { letterhead, letter } = await pair();
		for (let i = 0; i < 3; i++) letter.addPage([400, 600]);
		const shared = letter.context.register(letter.context.obj({ ProcSet: ['PDF'] }));
		for (const page of letter.getPages().slice(1)) page.node.set(PDFName.Resources, shared);
		letter.getPage(1).drawText('Two', { x: 10, y: 10 });
		letter.getPage(1).node.set(PDFName.Annots, letter.context.obj([{ Type: 'Annot', Subtype: 'Link', Rect: [0, 0, 9, 9], Dest: [letter.getPage(3).ref, 'Fit'] } as never]));
		letter.getForm().createTextField('Name').addToPage(letter.getPage(1));
		const { doc, report } = await put(letter, { first: { source: { pdf: letterhead, page: 0 }, spot: 'page' }, next: null, pages: '2-3' });
		expect(report.stamped).toBe(1);
		const used = doc.getPages().map((page) => latin(page).includes('/TiLetterhead'));
		expect(used).toEqual([false, true, false, false]);
		expect(doc.getForm().getFields().map((f) => f.getName())).toEqual(['Name']);
		expect(doc.getPage(1).node.Annots()!.size()).toBe(2);
	});

	it('takes pictures too', async () => {
		const { letter } = await pair([400, 400]);
		const png = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAIAAAB7QOjdAAAADUlEQVR4nGP4zwAE/wEHAAH/4iOeWQAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0));
		const { doc } = await put(letter, { first: { source: { png }, spot: 'top' }, next: null });
		// Two pixels by one, across a page 400 wide: 200 high, against the top edge.
		expect(latin(doc.getPage(0))).toMatch(/400 0 0 200 0 200 cm/);
	});

	it('explains empty choices, bad ranges, signed files and missing pages', async () => {
		const { letterhead, letter } = await pair();
		const stationery = { source: { pdf: letterhead, page: 0 }, spot: 'page' } as const;
		await expect(put(letter, { first: null, next: null })).rejects.toThrow(/Choose a letterhead/);
		await expect(put(letter, { first: null, next: stationery })).rejects.toThrow(/None of these pages/);
		await expect(put(letter, { first: stationery, next: null, pages: '9' })).rejects.toThrow();
		await expect(put(letter, { first: { source: { pdf: letterhead, page: 4 }, spot: 'page' }, next: null })).rejects.toThrow(/doesn’t have that page/);
		letter.context.register(letter.context.obj({ Type: 'Sig', ByteRange: [0, 1, 3, 8] }));
		await expect(put(letter, { first: stationery, next: null })).rejects.toThrow(/signed/);
	});
});

describe('isolating content', () => {
	it('balances what it wraps', () => {
		const balance = (content: string) => {
			let depth = 0;
			let lowest = 0;
			for (const op of new TextDecoder().decode(isolateContent(new TextEncoder().encode(content))!).split(/\s+/)) {
				if (op === 'q') depth++;
				if (op === 'Q') lowest = Math.min(lowest, --depth);
			}
			return [depth, lowest];
		};
		for (const content of ['', 'q', 'Q', 'Q Q q', 'q q Q', 'BT', 'q Q Q q q']) expect(balance(content), content).toEqual([0, 0]);
	});
});

