import { degrees, PDFDict, PDFDocument, PDFInvalidObject, PDFName, PDFRawStream, PDFRef, PDFString, StandardFonts } from '@cantoo/pdf-lib';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadCodecs } from './codecs';
import { bytes, ctx, file, insidePdf, pdfLines } from './helpers';
import { dropUnused, loadPdf, savePdf } from '../src/lib/pdf';
import { stripPdfMetadata } from '../src/lib/pdf-metadata';
import { run as merge } from '../src/pdf/merge.run';
import { run as pages } from '../src/pdf/pages.run';
import { booklet, pagesPerSheet } from '../src/pdf/print.run';
import { run as protect } from '../src/pdf/protect.run';
import { run as unlock } from '../src/pdf/unlock.run';
import { run as stamp } from '../src/pdf/stamp.run';
import { run as compress } from '../src/pdf/compress.run';

async function makePdf(labels: string[]): Promise<Uint8Array> {
	const doc = await PDFDocument.create();
	const font = await doc.embedFont(StandardFonts.Helvetica);
	for (const l of labels) doc.addPage([300, 400]).drawText(l, { x: 20, y: 200, size: 18, font });
	doc.setAuthor('Secret Author');
	return doc.save();
}

const pdfFile = async (name: string, labels: string[]) => file(name, 'application/pdf', (await makePdf(labels)) as BlobPart);
const pageCount = async (b: Uint8Array, password?: string) => (await PDFDocument.load(b, password ? { password } : {})).getPageCount();

afterEach(() => vi.unstubAllGlobals());

describe('unused objects', () => {
	const n = PDFName.of;

	it('drops what nothing refers to, even in a ring, and keeps fonts and properties', async () => {
		const doc = await PDFDocument.create();
		const { context } = doc;
		doc.setAuthor('Ines Varga');
		doc.addPage([300, 400]).drawText('Kept', { x: 20, y: 200, font: await doc.embedFont(StandardFonts.Helvetica) });
		const [picture, ring] = [context.register(context.stream('an old picture')), context.nextRef()];
		context.assign(ring, context.obj({ Other: context.register(context.obj({ Other: ring })) }));
		await dropUnused(doc);
		expect([picture, ring].map((ref) => context.lookup(ref))).toEqual([undefined, undefined]);
		const data = await savePdf(doc);
		expect(await pdfLines(data)).toEqual([['Kept']]);
		expect((await PDFDocument.load(data)).getAuthor()).toBe('Ines Varga');
	});

	/** A page whose text is object 5 with one generation number, and a reference to it with another. */
	const misnumbered = (generation: number, wanted: number, more = '') => {
		const text = 'BT /F 20 Tf 20 200 Td (Still here) Tj ET';
		return new TextEncoder().encode(`%PDF-1.4
1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj
2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj
3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 300] /Resources << /Font << /F 4 0 R >> >> /Contents 5 ${wanted} R >>\nendobj
4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj
5 ${generation} obj\n<< /Length ${text.length} >>\nstream\n${text}\nendstream\nendobj
${more}trailer\n<< /Size 7 /Root 1 0 R >>\n%%EOF`);
	};

	it.each([[1, 0], [0, 1]])('keeps text that is numbered %s but referred to as %s, as most readers show it', async (generation, wanted) => {
		const bytes = misnumbered(generation, wanted);
		const doc = await PDFDocument.load(bytes);
		await dropUnused(doc);
		expect(doc.context.lookup(PDFRef.of(5, generation))).toBeDefined();
		expect(await pdfLines(await savePdf(await loadPdf(bytes, 'a.pdf')))).toEqual([['Still here']]);
	});

	it('leaves a file alone when a container in it can’t be opened, and follows references in objects that can’t be read', async () => {
		const doc = await PDFDocument.create();
		doc.addPage([300, 400]).drawText('Kept', { x: 20, y: 200 });
		const packed = new TextDecoder('latin1').decode(await doc.save()).replace(/(\/Type \/ObjStm[^>]*\/Filter )\/FlateDecode|\/Filter \/FlateDecode(?=[^>]*\/Type \/ObjStm)/, (all) => all.replace('FlateDecode', 'OtherDecode'));
		expect(packed).toContain('OtherDecode');
		const locked = await PDFDocument.load(Uint8Array.from(packed, (c) => c.charCodeAt(0)));
		const { length } = locked.context.enumerateIndirectObjects();
		expect(await dropUnused(locked)).toBe(false);
		expect(locked.context.enumerateIndirectObjects()).toHaveLength(length);
		await expect(stripPdfMetadata(locked)).rejects.toThrow('can’t be removed');

		const broken = await PDFDocument.load(misnumbered(0, 0, '6 0 obj\n<< /Odd (open /Next 7 0 R >>\nendobj\n7 0 obj\n<< /Kept true >>\nendobj\n'));
		broken.catalog.set(n('Extra'), PDFRef.of(6));
		expect(broken.context.lookup(PDFRef.of(6))).toBeInstanceOf(PDFInvalidObject);
		expect(await dropUnused(broken)).toBe(true);
		expect(broken.context.lookup(PDFRef.of(7))).toBeDefined();
	});

	it('doesn’t take an object for a deleted one that had its number before', async () => {
		const doc = await loadPdf(misnumbered(1, 1, '6 0 obj\n<< /Deleted 5 0 R >>\nendobj\n'), 'a.pdf');
		expect(doc.context.lookup(PDFRef.of(6), PDFDict).get(n('Deleted'))).toBe(PDFRef.of(5, 0));
		expect(doc.getPage(0).node.get(n('Contents'))).toBe(PDFRef.of(5, 1));
	});

	it('keeps what an object that pdf-lib can’t parse refers to, except metadata', async () => {
		const packet = '7 0 obj\n<< /Type /Metadata /Subtype /XML /Length 13 >>\nstream\nSecret packet\nendstream\nendobj\n';
		const source = new TextDecoder()
			.decode(misnumbered(0, 0, `6 0 obj\n<< /Font << /F 4 0 R >> /Metadata 7 0 R /Odd --5 >>\nendobj\n${packet}`))
			.replace('<< /Font << /F 4 0 R >> >> /Contents', '6 0 R /Contents');
		const doc = await loadPdf(new TextEncoder().encode(source), 'a.pdf');
		const left = async () => {
			await dropUnused(doc);
			return [4, 7].filter((number) => doc.context.lookup(PDFRef.of(number)));
		};
		expect(doc.context.lookup(PDFRef.of(6))).toBeInstanceOf(PDFInvalidObject);
		// It counts also when it's reached through an object that is only a reference to it.
		doc.context.assign(PDFRef.of(8), PDFRef.of(6));
		doc.getPage(0).node.set(n('Resources'), PDFRef.of(8));
		expect(await left()).toEqual([4, 7]);
		await stripPdfMetadata(doc);
		expect(await left()).toEqual([4]);
	});

	it('leaves nothing of removed metadata in the file, nor of an earlier save', async () => {
		const doc = await PDFDocument.create({ updateMetadata: false });
		const { context } = doc;
		doc.addPage([200, 200]).node.set(n('Metadata'), context.register(context.stream('Secret page packet')));
		doc.setAuthor('Ines Varga');
		context.lookup(context.trailerInfo.Info, PDFDict).set(n('Department'), PDFString.of('Secret department'));
		doc.catalog.set(n('Metadata'), context.register(context.stream('Secret packet', { Type: 'Metadata', Subtype: 'XML' })));
		context.register(context.obj({ Draft: PDFString.of('Secret draft') }));
		const text = async (pdf: PDFDocument) => new TextDecoder().decode(await pdf.save({ useObjectStreams: false }));
		const source = await text(doc);
		expect(source.match(/Secret [a-z ]+/g)).toHaveLength(4);
		const loaded = await loadPdf(new TextEncoder().encode(source), 'a.pdf');
		await stripPdfMetadata(loaded);
		expect(await text(loaded)).not.toMatch(/Secret|Author|Department/);
	});
});

describe('PDF print layouts', () => {
	const sides = async (data: Uint8Array) => (await pdfLines(data)).map((lines) => lines.join('').replace(/\s/g, ''));

	it.each([
		['2', ['AB', 'CD', 'EF', 'GH', 'IJ']],
		['4', ['ABCD', 'EFGH', 'IJ']],
		['6', ['ABCDEF', 'GHIJ']],
		['9', ['ABCDEFGHI', 'J']]
	] as const)('fits %s pages per side including a partial last sheet', async (perSheet, expected) => {
		const [result] = await pagesPerSheet([await pdfFile('notes.pdf', [...'ABCDEFGHIJ'])], { perSheet }, ctx());
		const data = await bytes(result!);
		expect(await sides(data)).toEqual(expected);
		const page = (await PDFDocument.load(data)).getPage(0);
		expect(page.getWidth()).toBeCloseTo(perSheet === '2' || perSheet === '6' ? 841.89 : 595.28);
	});

	it.each([
		['ABCDEFGH', ['HA', 'BG', 'FC', 'DE']],
		['ABCDE', ['A', 'B', 'C', 'DE']],
		['A', ['A', '']]
	] as const)('pairs booklet fronts and backs, padding only at the end: %s', async (letters, expected) => {
		const [result] = await booklet([await pdfFile('zine.pdf', [...letters])], { paper: 'letter' }, ctx());
		const data = await bytes(result!);
		expect(await sides(data)).toEqual(expected);
		expect((await PDFDocument.load(data)).getPage(0).getSize()).toEqual({ width: 792, height: 612 });
	});

	it('keeps a real blank page in place and prints filled form appearances', async () => {
		const doc = await PDFDocument.create();
		doc.addPage();
		const field = doc.getForm().createTextField('subject');
		field.setText('Music');
		field.addToPage(doc.addPage());
		doc.addPage().drawText('C');
		doc.addPage().drawText('D');
		const source = file('form.pdf', 'application/pdf', (await doc.save()) as BlobPart);
		const [result] = await booklet([source], {}, ctx());
		expect(await sides(await bytes(result!))).toEqual(['D', 'MusicC']);
	});

	it('centres the visible crop inside each cell at all four page rotations', async () => {
		const doc = await PDFDocument.create();
		for (const angle of [0, 90, 180, -90]) {
			const page = doc.addPage();
			page.setMediaBox(50, 100, 120, 300);
			page.setCropBox(70, 140, 150, 200); // visible intersection: 100 × 200, origin (70, 140)
			page.setRotation(degrees(angle));
			page.drawText('A', { x: 80, y: 160, size: 10 });
		}
		const source = file('slides.pdf', 'application/pdf', (await doc.save()) as BlobPart);
		const [result] = await pagesPerSheet([source], { paper: 'letter', perSheet: '4', orientation: 'portrait', margin: 0 }, ctx());
		const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
		const task = getDocument({ data: await bytes(result!), useSystemFonts: false });
		const page = await (await task.promise).getPage(1);
		const text = await page.getTextContent();
		const marks = text.items.flatMap((t) => 'str' in t && t.str === 'A' ? [t.transform.slice(4).map((x: number) => Math.round(x * 10) / 10)] : []);
		await task.destroy();
		expect(marks).toEqual([[73.8, 435.6], [336.6, 655.2], [232.2, 356.4], [581.4, 136.8]]);
	});

	it('refuses invalid grids, margins and empty documents', async () => {
		const doc = await PDFDocument.create();
		const source = file('empty.pdf', 'application/pdf', (await doc.save({ addDefaultPage: false })) as BlobPart);
		await expect(pagesPerSheet([source], { perSheet: '3' }, ctx())).rejects.toThrow(/pages per sheet/);
		await expect(booklet([source], { margin: -2 }, ctx())).rejects.toThrow(/margin/);
		await expect(booklet([source], {}, ctx())).rejects.toThrow(/no pages/);
	});
});

describe('PDF tools', () => {
	it('duplicates only on request, ignoring repeated range mentions and keeping independent pages', async () => {
		const src = await pdfFile('doc.pdf', ['one', 'two', 'three']);
		const [one] = await pages([src], { operation: 'extract', pages: '2,2' }, ctx());
		expect(await pdfLines(await bytes(one!))).toEqual([['two']]);
		const [all] = await pages([src], { operation: 'duplicate', pages: '2,2', copies: 2 }, ctx());
		const result = await bytes(all!);
		expect((await pdfLines(result)).flat()).toEqual(['one', 'two', 'two', 'two', 'three']);
		expect(new Set((await PDFDocument.load(result)).getPages().map((p) => p.ref.toString())).size).toBe(5);
		await expect(pages([src], { operation: 'duplicate', pages: '8' }, ctx())).rejects.toThrow(/No pages/);
		await expect(pages([src], { operation: 'duplicate', copies: 1.5 }, ctx())).rejects.toThrow(/copies/);
	});

	it('places dated, numbered lines inside rotated crop boxes and keeps the original numbers independent', async () => {
		const doc = await PDFDocument.create();
		for (const angle of [0, 90, 180, 270]) {
			const page = doc.addPage([500, 600]);
			page.setCropBox(70, 80, 300, 400);
			page.setRotation(degrees(angle));
		}
		const source = file('record.pdf', 'application/pdf', (await doc.save()) as BlobPart);
		const [copy] = await stamp([source], {
			header: 'Record {page}/{pages} {date}', footer: 'FILE-{bates} / {seq}', start: 98, digits: 4,
			date: '2024-02-29', numbers: true, numberFormat: 'page-n'
		}, ctx());
		const lines = await pdfLines(await bytes(copy!));
		for (const [i, page] of lines.entries()) {
			expect(page.join(' ')).toContain(`Record ${i + 1}/4 2024-02-29`);
			expect(page.join(' ')).toContain(`FILE-${String(98 + i).padStart(4, '0')} / ${98 + i}`);
			expect(page.join(' ')).toContain(`Page ${98 + i}`);
		}
		await expect(stamp([source], { footer: '{date}', date: '2023-02-29' }, ctx())).rejects.toThrow(/valid date/);
		await expect(stamp([source], { header: '{unknown}' }, ctx())).rejects.toThrow(/Unknown field/);
		await expect(stamp([source], { header: 'Wide'.repeat(30) }, ctx())).rejects.toThrow(/does not fit/);
	});

	const PARTS = '<pdfaid:part>1</pdfaid:part><pdfaid:conformance>B</pdfaid:conformance>';
	/** A PDF that says it follows the rules for archives. */
	async function archivePdf(labels: string[], attributes = '', parts = PARTS): Promise<PDFDocument> {
		const doc = await PDFDocument.load(await makePdf(labels));
		const claim = `<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description xmlns:pdfaid="http://www.aiim.org/pdfa/ns/id/" rdf:about=""${attributes}><dc:title>Año</dc:title>${parts}</rdf:Description></rdf:RDF></x:xmpmeta>`;
		doc.catalog.set(PDFName.of('Metadata'), doc.context.register(doc.context.flateStream(new TextEncoder().encode(claim), { Type: 'Metadata', Subtype: 'XML' })));
		return doc;
	}

	it('changes archive PDFs, which may not be packed the usual way', async () => {
		const doc = await archivePdf(['Archived', 'Too']);
		await expect(doc.save({ useObjectStreams: true })).rejects.toThrow(/PDF\/A-1/);
		const archived = file('archive.pdf', 'application/pdf', (await doc.save()) as BlobPart);
		const [turned] = await pages([archived], { action: 'rotate', pages: 'all', angle: '90' }, ctx());
		const saved = await PDFDocument.load(await bytes(turned!));
		expect(saved.getPages().map((page) => page.getRotation().angle)).toEqual([90, 90]);
		expect(await pdfLines(await bytes(turned!))).toEqual([['Archived'], ['Too']]);
	});

	it('locks archive PDFs, which then no longer say that they are one', async () => {
		for (const [attributes, parts] of [['', PARTS], [' pdfaid:part="3" pdfaid:conformance=\'U\'', '']] as const) {
			const doc = await archivePdf(['Archived'], attributes, parts);
			expect(() => doc.encrypt({ userPassword: 'test-only' })).toThrow(/PDF\/A/);
			const archived = file('archive.pdf', 'application/pdf', (await doc.save({ useObjectStreams: false })) as BlobPart);
			for (const strip of [true, false]) {
				const logs: string[] = [];
				const [locked] = await protect([archived], { password: 'test-only', strip }, ctx(logs));
				expect(logs[0]).toContain('can’t have a password');
				const text = await insidePdf(await bytes(locked!), 'test-only');
				expect(text).not.toMatch(/pdfaid:(?:part|conformance)/);
				// Everything else in there stays as it was. The text is read byte by byte.
				expect(text.includes(String.fromCharCode(...new TextEncoder().encode('<dc:title>Año</dc:title>')))).toBe(!strip);
			}
		}
	});

	it('refuses locked documents for added page edits', async () => {
		const [locked] = await protect([await pdfFile('file.pdf', ['text'])], { password: 'test-only' }, ctx());
		await expect(stamp([locked!], { header: 'Check' }, ctx())).rejects.toThrow(/locked/);
		await expect(pages([locked!], { operation: 'duplicate' }, ctx())).rejects.toThrow(/locked/);
	});

	it('merges PDFs in order', async () => {
		const [out] = await merge([await pdfFile('a.pdf', ['A1', 'A2']), await pdfFile('b.pdf', ['B1'])], { name: 'all' }, ctx());
		expect(out!.name).toBe('all.pdf');
		expect(await pageCount(await bytes(out!))).toBe(3);
	});

	it('deletes, extracts, reorders and splits pages', async () => {
		const src = await pdfFile('doc.pdf', ['1', '2', '3', '4', '5']);
		const del = await pages([src], { operation: 'delete', pages: '2-3' }, ctx());
		expect(await pageCount(await bytes(del[0]!))).toBe(3);
		const ext = await pages([src], { operation: 'extract', pages: '5,1' }, ctx());
		expect(await pageCount(await bytes(ext[0]!))).toBe(2);
		const split = await pages([src], { operation: 'split', splitMode: 'every', every: 2 }, ctx());
		expect(split.map((f) => f.name)).toEqual(['doc-p1-2.pdf', 'doc-p3-4.pdf', 'doc-p5.pdf']);
		const rot = await pages([src], { operation: 'rotate', pages: '1', angle: '90' }, ctx());
		const doc = await PDFDocument.load(await bytes(rot[0]!));
		expect(doc.getPage(0).getRotation().angle).toBe(90);
		expect(doc.getPage(1).getRotation().angle).toBe(0);
		await expect(pages([src], { operation: 'delete', pages: 'all' }, ctx())).rejects.toThrow(/every page/);
	});

	it('protects with AES-256 and unlocks with the password', async () => {
		const src = await pdfFile('p.pdf', ['hello']);
		const [locked] = await protect([src], { password: 'correct horse', strip: true, printing: true, copying: true }, ctx());
		const lockedBytes = await bytes(locked!);
		const probe = await PDFDocument.load(lockedBytes, { ignoreEncryption: true });
		expect(probe.isEncrypted).toBe(true);
		await expect(unlock([locked!], { password: 'wrong' }, ctx())).rejects.toThrow(/password/);
		const [open] = await unlock([locked!], { password: 'correct horse' }, ctx());
		const plain = await PDFDocument.load(await bytes(open!));
		expect(plain.isEncrypted).toBe(false);
		expect(plain.getPageCount()).toBe(1);
		await expect(protect([src], { password: 'abc' }, ctx())).rejects.toThrow(/at least 4/);
	});

	it('merges a password-protected PDF when given the password', async () => {
		const [locked] = await protect([await pdfFile('l.pdf', ['x', 'y'])], { password: 'pw-1234' }, ctx());
		await expect(merge([locked!], {}, ctx())).rejects.toThrow(/password-protected/);
		const [out] = await merge([locked!, await pdfFile('o.pdf', ['z'])], { password: 'pw-1234' }, ctx());
		expect(await pageCount(await bytes(out!))).toBe(3);
	});

	it('stamps page numbers and a watermark', async () => {
		const [out] = await stamp([await pdfFile('s.pdf', ['a', 'b'])], { numbers: true, numberFormat: 'n-of-total', watermark: 'DRAFT', opacity: 20, color: '#ff0000', fontSize: 10, start: 1, numberPosition: 'bottom-center' }, ctx());
		expect(out!.name).toBe('s-stamped.pdf');
		expect(await pageCount(await bytes(out!))).toBe(2);
		await expect(stamp([await pdfFile('s.pdf', ['a'])], { numbers: false, watermark: '' }, ctx())).rejects.toThrow(/Nothing to add/);
		await expect(stamp([await pdfFile('s.pdf', ['a'])], { numbers: false, watermark: 'OK 👍' }, ctx())).rejects.toThrow(/can’t draw: “👍”/);
	});

	it('watermarks in India’s scripts, searchable on every page', { timeout: 60_000 }, async () => {
		const [out] = await stamp([await pdfFile('s.pdf', ['a', 'b', 'c'])], { numbers: true, numberFormat: 'n', watermark: 'गोपनीय — தமிழ்', opacity: 15 }, ctx());
		const pages = await pdfLines(await bytes(out!));
		for (const [i, lines] of pages.entries()) expect(lines).toEqual([['a', 'b', 'c'][i], 'गोपनीय — தமிழ்', String(i + 1)]);
	});

	it('compresses losslessly and strips metadata', async () => {
		const logs: string[] = [];
		const [out] = await compress([await pdfFile('c.pdf', ['a', 'b', 'c'])], { mode: 'balanced', strip: true }, ctx(logs));
		const doc = await PDFDocument.load(await bytes(out!));
		expect(doc.getAuthor()).toBeFalsy();
		expect(doc.getPageCount()).toBe(3);
		expect(logs.at(-1)).toMatch(/→/);
	});

	it('makes pictures and their transparency smaller if a Decode array changes nothing', { timeout: 60_000 }, async () => {
		await loadCodecs();
		// As much of a canvas as it takes to pass pixels on.
		vi.stubGlobal('createImageBitmap', async (pixels: ImageData) => ({ pixels, close() {} }));
		vi.stubGlobal('OffscreenCanvas', class {
			pixels?: ImageData;
			getContext = () => ({ drawImage: (from: { pixels: ImageData }) => void (this.pixels = from.pixels), getImageData: () => this.pixels });
		});
		const [Width, Height] = [400, 300];
		let seed = 7;
		/** Round with a soft edge, and grainy like a scan. */
		const spot = (comps: number) =>
			Uint8Array.from({ length: Width * Height * comps }, (_, i) => {
				const [x, y] = [Math.floor(i / comps) % Width, Math.floor(i / comps / Width)];
				seed = (seed * 48271) % 2147483647;
				return Math.max(0, Math.min(255, 330 - 2 * Math.hypot(x - 200, y - 150) - (i % comps) * 30 + (seed % 9)));
			});
		const [colour, soft] = [spot(3), spot(1)];
		const doc = await PDFDocument.create();
		const { context } = doc;
		const picture = (data: Uint8Array, more: object) => context.register(context.flateStream(data, { Type: 'XObject', Subtype: 'Image', Width, Height, BitsPerComponent: 8, ...more }));
		const masks = [{ Decode: [0, 1], Matte: [0, 0, 0] }, { Decode: context.register(context.obj([0, 1])) }, { Decode: [1, 0] }];
		const page = doc.addPage([400, 300]);
		for (const [i, mask] of masks.entries())
			page.node.setXObject(PDFName.of(`P${i}`), picture(colour, { ColorSpace: 'DeviceRGB', Decode: [0, 1, 0, 1, 0, 1], SMask: picture(soft, { ColorSpace: 'DeviceGray', ...mask }) }));
		const source = Buffer.from(Buffer.from(await doc.save({ useObjectStreams: false })).toString('latin1').replaceAll('[ 0 1 ]', '[0. 1.]'), 'latin1');

		const [out] = await compress([file('scan.pdf', 'application/pdf', source)], { mode: 'balanced' }, ctx());
		const resources = (await PDFDocument.load(await bytes(out!))).getPage(0).node.Resources()!.lookup(PDFName.of('XObject'), PDFDict);
		const pictures = masks.map((_, i) => resources.lookup(PDFName.of(`P${i}`)) as PDFRawStream);
		const [matted, plain, reversed] = pictures.map(({ dict }) => dict.lookup(PDFName.of('SMask')) as PDFRawStream);
		const { decode } = await import('@jsquash/jpeg');
		for (const [stream, comps, before] of [[pictures[0]!, 3, colour], [matted!, 1, soft], [plain!, 1, soft]] as const) {
			expect(stream.dict.has(PDFName.of('Decode'))).toBe(false);
			expect(stream.contents.length).toBeLessThan(context.flateStream(before).contents.length / 3);
			const { data } = await decode(stream.contents.slice().buffer);
			const off = before.reduce((sum, v, i) => sum + Math.abs(v - data[Math.floor(i / comps) * 4 + (i % comps)]!), 0) / before.length;
			expect(off).toBeLessThan(3);
		}
		expect(String(matted!.dict.get(PDFName.of('Matte')))).toBe('[ 0 0 0 ]');
		expect(String(reversed!.dict.get(PDFName.of('Decode')))).toBe('[ 1 0 ]');
		expect(reversed!.contents).toEqual(context.flateStream(soft).contents);
	});

	it('explains unreadable files', async () => {
		await expect(merge([file('x.pdf', 'application/pdf', 'not a pdf')], {}, ctx())).rejects.toThrow(/Couldn't read/);
	});
});
