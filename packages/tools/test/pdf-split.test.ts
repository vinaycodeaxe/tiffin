import { PDFBool, PDFDict, PDFDocument, PDFHexString, PDFName, PDFStream, PDFString, StandardFonts, type PDFPage, type PDFRef } from '@cantoo/pdf-lib';
import { describe, expect, it } from 'vitest';
import { bytes, ctx, file, pdfLines } from './helpers';
import { run as organize } from '../src/pdf/pages.run';
import { run as split } from '../src/pdf/split.run';
import { sizeTarget } from '../src/lib/byte-limits';
import { fileTitle } from '../src/lib/names';
import { blankParts, bookmarkParts, everyParts, leftOut, packPages, partName, rangeParts } from '../src/lib/pdf-parts';
import { PageCopier, removePages, topBookmarks } from '../src/lib/pdf-split';

const n = PDFName.of;
const pages = (parts: { pages: number[] }[]) => parts.map((p) => p.pages.map((i) => i + 1).join(','));

async function letters(text: string) {
	const doc = await PDFDocument.create();
	const font = await doc.embedFont(StandardFonts.Helvetica);
	for (const letter of text) doc.addPage([300, 400]).drawText(letter, { x: 20, y: 200, size: 18, font });
	return doc;
}

/** Random bytes don't compress, so sizes are easy to predict. */
function picture(doc: PDFDocument, bytes: number): PDFRef {
	const data = new Uint8Array(bytes);
	let seed = bytes;
	for (let i = 0; i < bytes; i++) data[i] = (seed = (seed * 1103515245 + 12345) & 0x7fffffff) >> 16;
	return doc.context.register(doc.context.stream(data, { Type: 'XObject', Subtype: 'Image', Width: bytes / 100, Height: 100, ColorSpace: 'DeviceGray', BitsPerComponent: 8 }));
}

type Item = { title: string; page?: PDFPage; dest?: unknown; action?: unknown; below?: Item[] };

function outline(doc: PDFDocument, items: Item[]) {
	const { context } = doc;
	const level = (list: Item[], parent: PDFRef) => {
		const refs = list.map(() => context.nextRef());
		list.forEach((item, i) => {
			const below = item.below?.length ? level(item.below, refs[i]!) : undefined;
			const dest = item.page ? [item.page.ref, 'Fit'] : item.dest;
			context.assign(refs[i]!, context.obj({
				Title: PDFHexString.fromText(item.title), Parent: parent,
				...(dest === undefined ? {} : { Dest: dest }), ...(item.action ? { A: item.action } : {}),
				...(i > 0 ? { Prev: refs[i - 1] } : {}), ...(i < refs.length - 1 ? { Next: refs[i + 1] } : {}),
				...(below ? { First: below[0], Last: below.at(-1), Count: below.length } : {})
			} as never));
		});
		return refs;
	};
	const root = context.nextRef();
	const refs = level(items, root);
	context.assign(root, context.obj({ Type: 'Outlines', First: refs[0], Last: refs.at(-1), Count: refs.length } as never));
	doc.catalog.set(n('Outlines'), root);
}

const reopen = async (doc: PDFDocument) => PDFDocument.load(await doc.save(), { updateMetadata: false });

describe('choosing the pages of each part', () => {
	it('makes a part per range and names the pages no range holds', () => {
		const parts = rangeParts('1-2, 4, 9-, 40', 10);
		expect(pages(parts)).toEqual(['1,2', '4', '9,10']);
		expect(leftOut(parts, 10)).toEqual([2, 4, 5, 6, 7]);
		expect(pages(rangeParts('3-1', 5))).toEqual(['3,2,1']);
		expect(() => rangeParts('one', 5)).toThrow(/page range/);
		expect(pages(everyParts(2, 5))).toEqual(['1,2', '3,4', '5']);
		expect(pages(everyParts(0, 2))).toEqual(['1', '2']);
	});

	it('starts a part after each separator, and keeps shorter runs of blanks in place', () => {
		expect(pages(blankParts([2, 5], 8).parts)).toEqual(['1,2', '4,5', '7,8']);
		// Leading, trailing and doubled separators make no empty parts.
		const messy = blankParts([0, 3, 4, 7], 8);
		expect(pages(messy.parts)).toEqual(['2,3', '6,7']);
		expect(messy.separators).toEqual([0, 3, 4, 7]);
		// Sheets scanned on both sides: a single empty back (2) isn't a separator, an empty sheet (5 and 6) is.
		const duplex = blankParts([1, 4, 5, 7], 8, 2);
		expect(pages(duplex.parts)).toEqual(['1,2,3,4', '7,8']);
		expect(duplex.separators).toEqual([4, 5]);
		expect(blankParts([0, 1], 2).parts).toEqual([]);
		expect(pages(blankParts([], 3).parts)).toEqual(['1,2,3']);
	});

	it('packs pages into as few files as fit, whatever the estimate says, and flags one that never fits', async () => {
		const sizes = [40, 40, 40, 250, 30, 30, 30, 30];
		let made = 0;
		const pack = (guess: number) =>
			packPages(sizes.length, 100, () => {
				let sum = 0;
				return (i) => (sum += sizes[i]! * guess);
			}, async (from, to) => {
				made++;
				return { length: sizes.slice(from, to).reduce((a, b) => a + b, 0) };
			});
		for (const guess of [1, 0.2, 5]) {
			const parts = await pack(guess);
			expect(parts.map((p) => [p.from, p.to, p.over]), `estimate × ${guess}`).toEqual([[0, 2, false], [2, 3, false], [3, 4, true], [4, 7, false], [7, 8, false]]);
		}
		// A good estimate needs about two files written per part: the part, and proof that no more fits.
		made = 0;
		await pack(1);
		expect(made).toBeLessThanOrEqual(10);
	});

	it('finds the most pages that fit in a few tries when the estimate is far too high', async () => {
		let made = 0;
		const parts = await packPages(600, 1000, () => {
			let sum = 0;
			return () => (sum += 40);
		}, async (from, to) => {
			made++;
			return { length: 60 + 3 * (to - from) };
		});
		expect(parts.map((p) => [p.from, p.to])).toEqual([[0, 313], [313, 600]]);
		expect(made).toBeLessThan(16);
	});
});

describe('bookmarks', () => {
	it('reads direct, named and action destinations, in page order, once per page', async () => {
		const doc = await letters('ABCDEFGH');
		const at = (i: number) => doc.getPage(i);
		const names = doc.context.obj({ Names: [PDFString.of('chap.four'), { D: [at(5).ref, 'Fit'] }] } as never);
		doc.catalog.set(n('Names'), doc.context.obj({ Dests: { Kids: [names] } } as never));
		outline(doc, [
			{ title: 'Four — ₹ और', dest: PDFString.of('chap.four') },
			{ title: 'One', page: at(1) },
			{ title: 'Also one', page: at(1) },
			{ title: 'Two', action: { S: 'GoTo', D: [at(3).ref, 'Fit'] } },
			{ title: 'Website', action: { S: 'URI', URI: PDFString.of('https://example.invalid') } },
			{ title: 'Lost', dest: PDFString.of('nowhere') },
			// A heading without a page of its own opens where its first entry does.
			{ title: 'Appendix', below: [{ title: 'A.1', page: at(7) }] }
		]);
		const { marks, inside } = topBookmarks(await reopen(doc));
		expect(marks).toEqual([
			{ title: 'One', page: 1 }, { title: 'Two', page: 3 }, { title: 'Four — ₹ और', page: 5 }, { title: 'Appendix', page: 7 }
		]);
		expect(inside).toBeUndefined();
		const parts = bookmarkParts(marks, 8);
		expect(pages(parts)).toEqual(['1', '2,3', '4,5', '6,7', '8']);
		expect(parts.map((p, i) => partName('book.pdf', p, i, parts.length, 'number'))).toEqual([
			'book-part-1.pdf', 'book-2-One.pdf', 'book-3-Two.pdf', 'book-4-Four — ₹ और.pdf', 'book-5-Appendix.pdf'
		]);
	});

	it('looks inside a single bookmark that holds all the others', async () => {
		const doc = await letters('ABCD');
		outline(doc, [{ title: 'The whole book', page: doc.getPage(0), below: [{ title: 'I', page: doc.getPage(0) }, { title: 'II', page: doc.getPage(2) }] }]);
		expect(topBookmarks(await reopen(doc))).toEqual({ inside: 'The whole book', marks: [{ title: 'I', page: 0 }, { title: 'II', page: 2 }] });
	});

	it('survives missing, looping and malformed outlines', async () => {
		const doc = await letters('AB');
		expect(topBookmarks(doc).marks).toEqual([]);
		outline(doc, [{ title: 'A', page: doc.getPage(0) }, { title: 'B', page: doc.getPage(1) }]);
		const root = doc.catalog.lookup(n('Outlines')) as unknown as { get(k: PDFName): PDFRef };
		const first = doc.context.lookup(root.get(n('First'))) as unknown as { set(k: PDFName, v: unknown): void };
		first.set(n('Next'), root.get(n('First')));
		expect(topBookmarks(doc).marks).toEqual([{ title: 'A', page: 0 }]);
		first.set(n('Next'), PDFString.of('not a bookmark'));
		first.set(n('Title'), doc.context.obj(7));
		expect(topBookmarks(doc).marks).toEqual([{ title: '', page: 0 }]);
		doc.catalog.set(n('Outlines'), PDFString.of('nonsense'));
		expect(topBookmarks(doc).marks).toEqual([]);
	});

	it('looks into bookmarks that contain each other only once', async () => {
		const doc = await letters('AB');
		const { context } = doc;
		const refs = Array.from({ length: 12 }, () => context.nextRef());
		refs.forEach((ref, i) => context.assign(ref, context.obj({ Title: PDFString.of(`${i}`), First: refs[0]!, ...(i < 11 ? { Next: refs[i + 1]! } : {}) })));
		doc.catalog.set(n('Outlines'), context.obj({ First: refs[0]! }));
		const start = performance.now();
		expect(topBookmarks(doc).marks).toEqual([]);
		expect(performance.now() - start).toBeLessThan(1000);
	});

	it('turns titles into file names every system accepts', () => {
		expect(fileTitle('1/2: “What?” <a|b> \u202e\n')).toBe('1-2 “What” a-b');
		expect(fileTitle(' ..Notes.. ')).toBe('Notes');
		expect(fileTitle('???')).toBe('');
		expect(fileTitle('con', 'notes')).toBe('notes');
		// Cut between letters, never inside a conjunct.
		expect([...fileTitle('क्षत्रिय '.repeat(30))].length).toBeLessThan(200);
		expect(partName('scan', { pages: [2, 3, 4] }, 0, 12, 'pages')).toBe('scan-p3-5.pdf');
		expect(partName('scan.PDF', { pages: [2], title: '***' }, 0, 12, 'number')).toBe('scan-part-01.pdf');
	});
});

describe('copying pages', () => {
	it('keeps links inside a part working and leaves the linked pages of other parts out', async () => {
		const doc = await letters('ABCD');
		const { context } = doc;
		doc.getPages().forEach((page, i) => page.node.setXObject(n(`Im${i}`), picture(doc, 50_000 + i * 100)));
		const link = (dest: unknown, extra: object = {}) => context.register(context.obj({ Type: 'Annot', Subtype: 'Link', Rect: [0, 0, 9, 9], ...(dest ? { Dest: dest } : {}), ...extra } as never));
		doc.catalog.set(n('Dests'), context.obj({ second: [doc.getPage(1).ref, 'Fit'] } as never));
		doc.getPage(0).node.set(n('Annots'), context.obj([
			link([doc.getPage(1).ref, 'Fit']), link('second'), link(null, { A: { S: 'GoTo', D: [doc.getPage(3).ref, 'Fit'] } }),
			link(null, { A: { S: 'URI', URI: PDFString.of('https://example.invalid/') } })
		] as never));
		const copier = new PageCopier(await reopen(doc));
		const part = await copier.save([0, 1]);
		expect(part.length).toBeLessThan(110_000);
		const out = await PDFDocument.load(part);
		expect((await pdfLines(part)).flat()).toEqual(['A', 'B']);
		const links = out.getPage(0).node.Annots()!;
		const targets = Array.from({ length: links.size() }, (_, i) => links.lookup(i) as unknown as { lookup(k: PDFName): { get?(i: number): unknown } | undefined });
		// Both links to page 2 (one by name) now point at it; the one to page 4 is gone; the web link stays.
		expect(targets.map((t) => String(t.lookup(n('Dest'))?.get?.(0) ?? 'web'))).toEqual([String(out.getPage(1).ref), String(out.getPage(1).ref), 'web']);
	});

	it('takes only the pictures and fonts a page uses from a list all pages share', async () => {
		const doc = await letters('ABCDE');
		const { context } = doc;
		const list = Object.fromEntries(doc.getPages().map((_, i) => [`Im ${i}`, picture(doc, 40_000 + i * 100)]));
		const ref = context.register(context.obj({ XObject: list } as never));
		for (const [i, page] of doc.getPages().entries()) {
			page.node.set(n('Resources'), ref);
			// Names with a space are written with an escape, and content can come in several streams.
			const streams = ['q 9 0 0 9 0 0 cm', `/Im#20${i} Do Q`].map((s) => context.register(context.flateStream(s)));
			page.node.set(n('Contents'), context.obj(streams));
		}
		const copier = new PageCopier(await reopen(doc));
		const parts = await Promise.all([0, 1, 2, 3, 4].map((i) => copier.save([i])));
		for (const part of parts) expect(part.length).toBeLessThan(50_000);
		const kept = (await PDFDocument.load(parts[3]!)).getPage(0).node.Resources()!.lookup(n('XObject')) as unknown as { keys(): PDFName[] };
		expect(kept.keys()).toEqual([n('Im 3')]);
	});

	it('keeps hidden layers hidden and default colour spaces in force', async () => {
		const doc = await letters('AB');
		const { context } = doc;
		const layer = context.register(context.obj({ Type: 'OCG', Name: PDFString.of('Draft') }));
		doc.catalog.set(n('OCProperties'), context.obj({ OCGs: [layer], D: { OFF: [layer] } } as never));
		const shared = context.register(context.obj({ Properties: { Draft: layer }, ColorSpace: { DefaultRGB: ['CalRGB', { WhitePoint: [1, 1, 1] }], Unused: 'DeviceRGB' } } as never));
		for (const page of doc.getPages()) {
			page.node.set(n('Resources'), shared);
			page.node.set(n('Contents'), context.register(context.stream('/OC /Draft BDC 0 0 9 9 re f EMC')));
		}
		const part = await PDFDocument.load(await new PageCopier(await reopen(doc)).save([0]));
		const read = (dict: unknown, ...path: string[]) => path.reduce((at, key) => (at as { lookup(k: PDFName): unknown }).lookup(n(key)), dict);
		const off = read(part.catalog, 'OCProperties', 'D', 'OFF') as { get(i: number): unknown };
		const resources = part.getPage(0).node.Resources();
		expect(off.get(0)).toBe((read(resources, 'Properties') as { get(k: PDFName): unknown }).get(n('Draft')));
		expect((read(resources, 'ColorSpace') as { keys(): PDFName[] }).keys()).toEqual([n('DefaultRGB')]);
	});

	it('leaves shared resources whole when a form draws with them', async () => {
		const doc = await letters('AB');
		const { context } = doc;
		const inner = picture(doc, 30_000);
		const form = context.register(context.stream('/Inner Do', { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 9, 9] }));
		const ref = context.register(context.obj({ XObject: { Inner: inner, Fm: form } } as never));
		for (const page of doc.getPages()) {
			page.node.set(n('Resources'), ref);
			page.node.set(n('Contents'), context.register(context.stream('/Fm Do')));
		}
		expect((await new PageCopier(await reopen(doc)).save([0])).length).toBeGreaterThan(30_000);
	});

	it('estimates sizes closely enough to split by', async () => {
		const doc = await letters('ABCDEF');
		const common = picture(doc, 60_000);
		doc.getPages().forEach((page, i) => {
			page.node.setXObject(n('Logo'), common);
			page.node.setXObject(n('Own'), picture(doc, 20_000 + i * 5000));
		});
		const copier = new PageCopier(await reopen(doc));
		const add = copier.estimate();
		for (const i of [0, 1, 2, 3]) {
			const guess = add(i);
			const real = (await copier.save([0, 1, 2, 3].slice(0, i + 1))).length;
			expect(guess / real, `pages 1–${i + 1}`).toBeGreaterThan(0.95);
			expect(guess / real, `pages 1–${i + 1}`).toBeLessThan(1.05);
		}
	});

	it('copies from a document opened with its password', async () => {
		const doc = await letters('XY');
		doc.encrypt({ userPassword: 'pass', ownerPassword: 'pass' });
		const locked = await doc.save();
		const part = await new PageCopier(await PDFDocument.load(locked, { password: 'pass' })).save([1]);
		expect((await PDFDocument.load(part)).isEncrypted).toBe(false);
		expect((await pdfLines(part)).flat()).toEqual(['Y']);
	});
});

describe('removing pages', () => {
	it('drops what only those pages used and keeps bookmarks, fields and properties', async () => {
		const doc = await letters('ABC');
		doc.setTitle('Minutes');
		doc.getPages().forEach((page, i) => page.node.setXObject(n('Im'), picture(doc, 50_000 + i * 100)));
		outline(doc, [{ title: 'Start', page: doc.getPage(0) }, { title: 'Gone', page: doc.getPage(1) }, { title: 'End', page: doc.getPage(2) }]);
		doc.getForm().createTextField('name').addToPage(doc.getPage(2));
		doc.catalog.set(n('PageLabels'), doc.context.obj({ Nums: [0, { S: 'r' }] } as never));
		const open = await reopen(doc);
		removePages(open, [1]);
		const bytes = await open.save();
		expect(bytes.length).toBeLessThan(115_000);
		const back = await PDFDocument.load(bytes, { updateMetadata: false });
		expect((await pdfLines(bytes)).flat()).toEqual(['A', 'C']);
		expect(back.getTitle()).toBe('Minutes');
		expect(back.getForm().getFields().map((f) => f.getName())).toEqual(['name']);
		expect(topBookmarks(back).marks).toEqual([{ title: 'Start', page: 0 }, { title: 'End', page: 1 }]);
		expect(back.catalog.has(n('PageLabels'))).toBe(false);
	});
});

describe('Split PDF', () => {
	const asFile = async (doc: PDFDocument, name = 'report.pdf') => file(name, 'application/pdf', (await doc.save()) as BlobPart);
	const words = async (files: { blob: Blob }[]) => Promise.all(files.map(async (f) => (await pdfLines(new Uint8Array(await f.blob.arrayBuffer()))).flat().join('')));

	it('splits by ranges and says which pages were left out', async () => {
		const logs: string[] = [];
		// The default on a short PDF: one file, not a second copy of the last page.
		expect(await words(await split([await asFile(await letters('AB'))], { mode: 'ranges', ranges: '1-2, 3-' }, ctx()))).toEqual(['AB']);
		const out = await split([await asFile(await letters('ABCDEF'))], { mode: 'ranges', ranges: '1-2, 5' }, ctx(logs));
		expect(out.map((f) => f.name)).toEqual(['report-p1-2.pdf', 'report-p5.pdf']);
		expect(await words(out)).toEqual(['AB', 'E']);
		expect(logs).toEqual(['Not in any range, so left out: page(s) 3-4, 6.', 'Split into 2 file(s)']);
		await expect(split([await asFile(await letters('AB'))], { mode: 'ranges', ranges: '7-' }, ctx())).rejects.toThrow(/Nothing to split/);
	});

	it('makes the same files as the split in Organize pages', async () => {
		const source = await asFile(await letters('ABCDE'));
		const [a, b] = await Promise.all([split([source], { mode: 'every', every: 2 }, ctx()), organize([source], { operation: 'split', splitMode: 'every', every: 2 }, ctx())]);
		expect(a.map((f) => f.name)).toEqual(['report-p1-2.pdf', 'report-p3-4.pdf', 'report-p5.pdf']);
		expect(await words(a)).toEqual(await words(b));
		expect(a.map((f) => f.name)).toEqual(b.map((f) => f.name));
	});

	it('fills files up to a size and keeps a page that is larger on its own', async () => {
		const doc = await letters('ABCDEF');
		[30_000, 30_000, 30_000, 150_000, 30_000, 30_000].forEach((size, i) => doc.getPage(i).node.setXObject(n('Im'), picture(doc, size + i * 100)));
		const logs: string[] = [];
		const params = { mode: 'size', maxMB: 0.08 };
		const out = await split([await asFile(doc)], params, ctx(logs));
		expect(await words(out)).toEqual(['AB', 'C', 'D', 'EF']);
		expect(out.map((f) => f.name)).toEqual(['report-part-1.pdf', 'report-part-2.pdf', 'report-part-3.pdf', 'report-part-4.pdf']);
		for (const [i, f] of out.entries()) expect(f.blob.size <= 80_000, f.name).toBe(i !== 2);
		expect(logs[0]).toMatch(/^Page 4 alone is over your limit \(1\d\d KB\), so it’s a file of its own/);
		// The results check every file against the same limit.
		expect(sizeTarget('pdf.split', params)).toEqual({ min: 0, max: 80 });
		expect(sizeTarget('pdf.split', { mode: 'ranges', maxMB: 5 })).toBeUndefined();
	});

	it('keeps form answers that the reader was to draw, in Hindi too, and says when it can’t', async () => {
		const doc = await letters('AB');
		const form = doc.getForm();
		for (const [i, answer] of ['Meera Iyer', 'मीरा अय्यर', '山田'].entries()) {
			const field = form.createTextField(`name${i}`);
			field.addToPage(doc.getPage(0), { x: 20, y: 40 + 40 * i, width: 200, height: 24 });
			field.acroField.setValue(PDFHexString.fromText(answer));
			for (const widget of field.acroField.getWidgets()) widget.dict.delete(n('AP'));
		}
		form.acroForm.dict.set(n('NeedAppearances'), PDFBool.True);
		const source = file('form.pdf', 'application/pdf', (await doc.save({ updateFieldAppearances: false })) as BlobPart);
		const logs: string[] = [];
		const [first] = await split([source], { mode: 'every', every: 1 }, ctx(logs));
		const page = (await PDFDocument.load(await bytes(first!))).getPage(0);
		const drawn = page.node.Annots()!.asArray().map((_, i) => {
			const look = page.node.Annots()!.lookup(i, PDFDict).lookup(n('AP')) as PDFDict | undefined;
			return look?.lookup(n('N')) instanceof PDFStream;
		});
		expect(drawn).toEqual([true, true, false]);
		expect(logs[0]).toContain('Some form answers can’t be drawn');
	});

	it('leaves a PDF within the limit as it is', async () => {
		const source = await asFile(await letters('AB'));
		const logs: string[] = [];
		expect(await split([source], { mode: 'size', maxMB: 5 }, ctx(logs))).toEqual([source]);
		expect(logs[0]).toContain('already within your limit');
		await expect(split([source], { mode: 'size', maxMB: 0 }, ctx())).rejects.toThrow(/at least 0.01 MB/);
	});

	it('names files after bookmarks, and explains a PDF without any', async () => {
		const doc = await letters('ABCD');
		outline(doc, [{ title: 'Intro', page: doc.getPage(0) }, { title: 'Q&A / Notes', page: doc.getPage(2) }]);
		const out = await split([await asFile(doc)], { mode: 'bookmarks' }, ctx());
		expect(out.map((f) => f.name)).toEqual(['report-1-Intro.pdf', 'report-2-Q&A - Notes.pdf']);
		expect(await words(out)).toEqual(['AB', 'CD']);
		await expect(split([await asFile(await letters('AB'))], { mode: 'bookmarks' }, ctx())).rejects.toThrow(/no bookmarks/);
	});

	it('refuses signed, damaged and locked files with a reason, and opens a locked one with its password', async () => {
		const signed = await letters('AB');
		signed.catalog.set(n('Perms'), signed.context.obj({ DocMDP: { Type: 'Sig' } } as never));
		await expect(split([await asFile(signed)], { mode: 'every' }, ctx())).rejects.toThrow(/signed/);
		await expect(split([file('x.pdf', 'application/pdf', '%PDF-1.7 nothing here')], { mode: 'every' }, ctx())).rejects.toThrow(/Couldn't read/);
		const locked = await letters('AB');
		locked.encrypt({ userPassword: 'pass', ownerPassword: 'pass' });
		const source = await asFile(locked);
		await expect(split([source], { mode: 'every' }, ctx())).rejects.toThrow(/password-protected/);
		const out = await split([source], { mode: 'every', every: 1, password: 'pass' }, ctx());
		expect(await words(out)).toEqual(['A', 'B']);
		expect((await PDFDocument.load(await bytes(out[0]!))).isEncrypted).toBe(false);
	});

	it('stops at 1,000 files and when cancelled', async () => {
		const many = await PDFDocument.create();
		for (let i = 0; i < 1001; i++) many.addPage([50, 50]);
		const source = await asFile(many);
		await expect(split([source], { mode: 'every', every: 1 }, ctx())).rejects.toThrow(/more than 1000 files/);
		const cancelled = new AbortController();
		cancelled.abort();
		await expect(split([source], { mode: 'every', every: 500 }, { ...ctx(), signal: cancelled.signal })).rejects.toThrow(/Cancelled/);
	});
});
