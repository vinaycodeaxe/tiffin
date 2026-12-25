import { PDFArray, PDFDict, PDFDocument, PDFInvalidObject, PDFName, PDFRef, PDFString, StandardFonts, type PDFObject } from '@cantoo/pdf-lib';
import { strFromU8, strToU8 } from 'fflate';
import { describe, expect, it } from 'vitest';
import { insidePdf, pdfLines } from './helpers';
import { dropUnused, loadPdf, savePdf } from '../src/lib/pdf';
import { PageCopier } from '../src/lib/pdf-split';

const n = PDFName.of;
const secrets = (text: string) => [...new Set(text.match(/Secret of [a-z ]+/g))].sort();

describe('leaving a page out for good', () => {
	/**
	 * Three pages. The second is to go, and the first is tied to it in every way that PDFs offer: resources shared by all
	 * pages and by what they draw, links, form fields, a signature, article threads and tags.
	 */
	async function tied(): Promise<Uint8Array> {
		const doc = await PDFDocument.create({ updateMetadata: false });
		const { context } = doc;
		const add = (object: PDFObject) => context.register(object);
		const stream = (text: string, dict = {}) => add(context.flateStream(text, dict));
		const [first, second, third] = [doc.addPage([300, 300]), doc.addPage([300, 300]), doc.addPage([300, 300])];
		const helvetica = add(context.obj({ Type: 'Font', Subtype: 'Type1', BaseFont: 'Helvetica' }));

		// As LibreOffice does it: one set for the whole document, used by its pages and by the forms on them.
		const shared = context.nextRef();
		const form = (text: string, more = {}) => stream(text, { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 300, 300], ...more });
		const picture = (text: string) => add(context.stream(text, { Type: 'XObject', Subtype: 'Image', Width: 1, Height: 1, ColorSpace: 'DeviceGray', BitsPerComponent: 8 }));
		context.assign(
			shared,
			context.obj({
				Font: { F1: helvetica, F2: context.obj({ Type: 'Font', Subtype: 'Type1', BaseFont: 'Times-Roman', Note: PDFString.of('Secret of font') }) },
				XObject: {
					Letterhead: form('q /Logo Do Q BT /F1 12 Tf 20 280 Td (Letterhead) Tj ET', { Resources: shared, StructParents: 1 }),
					Logo: picture('Picture of a logo'),
					// Without resources of its own, it draws with the page's.
					Old: form('q /Stamp Do Q'),
					Stamp: picture('Picture of a stamp'),
					Second: form('(Secret of form) Tj', { Resources: shared }),
					Card: picture('Secret of picture')
				},
				ExtGState: { G1: { SMask: { S: 'Luminosity', G: form('(Secret of mask) Tj') } } },
				Pattern: { P1: stream('(Secret of pattern) Tj', { PatternType: 1, PaintType: 1, TilingType: 1, BBox: [0, 0, 9, 9], XStep: 9, YStep: 9, Resources: {} }) },
				Properties: { M1: { ActualText: PDFString.of('Secret of tagged text') } },
				ColorSpace: { DefaultGray: ['CalGray', { WhitePoint: [1, 1, 1] }] }
			})
		);
		for (const page of [first, second, third]) page.node.set(n('Resources'), shared);
		// Names can be written with codes, in either case.
		first.node.set(n('Contents'), context.obj([stream('/Letterhead Do'), stream('/O#6cd Do BT /F1 14 Tf 20 200 Td (First page) Tj ET')]));
		second.node.set(n('Contents'), stream('/Second Do /Card Do /G1 gs /M1 BDC BT /F1 14 Tf 20 200 Td (Secret of text) Tj ET'));
		third.node.set(n('Contents'), stream('BT /F1 14 Tf 20 200 Td (Third page) Tj ET'));

		const look = (text: string) => ({ N: form(text, { Resources: { Font: { F1: helvetica } } }) });
		const note = (more: Record<string, unknown>) => context.obj({ Type: 'Annot', Rect: [0, 0, 50, 20], ...more } as never) as unknown as PDFDict;
		const element = add(context.obj({ Type: 'StructElem', S: 'P', ActualText: PDFString.of('Secret of structure'), Pg: second.ref }));
		const card = add(note({ Subtype: 'Widget', FT: 'Tx', T: PDFString.of('card'), V: PDFString.of('Secret of answer'), P: second.ref, AP: look('(Secret of look) Tj') }));
		const name = add(note({ Subtype: 'Widget', FT: 'Tx', T: PDFString.of('name'), V: PDFString.of('Asha'), P: first.ref, AP: look('BT /F1 9 Tf (Asha) Tj ET') }));
		// One field shown on two pages: its answer belongs to both, and is in neither.
		const [here, there] = [add(note({ Subtype: 'Widget', P: first.ref, AP: look('BT /F1 9 Tf (Shown) Tj ET') })), add(note({ Subtype: 'Widget', P: second.ref, AP: look('(Secret of twin) Tj') }))];
		const both = add(context.obj({ FT: 'Tx', T: PDFString.of('both'), V: PDFString.of('Secret of field'), Kids: [here, there] }));
		const fields = add(context.obj({ T: PDFString.of('Secret of form name'), Kids: [name, card, both] }));
		for (const [ref, parent] of [[name, fields], [card, fields], [here, both], [there, both], [both, fields]] as const) context.lookup(ref, PDFDict).set(n('Parent'), parent);
		doc.catalog.set(n('AcroForm'), context.obj({ Fields: [fields] }));
		const root = context.trailerInfo.Root as PDFRef;
		const signature = add(note({ Subtype: 'Widget', FT: 'Sig', V: { Type: 'Sig', Reference: [{ Data: root }] }, AP: look('BT /F1 9 Tf (Signed) Tj ET') }));
		const comment = context.nextRef();
		const popup = add(note({ Subtype: 'Popup', Parent: comment }));
		context.assign(comment, note({ Subtype: 'Text', Contents: PDFString.of('Check this'), Popup: popup }));
		first.node.set(
			n('Annots'),
			context.obj([
				add(note({ Subtype: 'Link', Dest: [second.ref, 'XYZ', 0, 300, 0], SD: [element] })),
				add(note({ Subtype: 'Link', A: { S: 'GoTo', D: [third.ref, 'Fit'], SD: [element] } })),
				add(note({ Subtype: 'Link', Dest: PDFString.of('second') })),
				add(note({ Subtype: 'Link', A: { S: 'URI', URI: PDFString.of('https://example.com/'), Next: { S: 'GoTo', D: [second.ref, 'Fit'] } } })),
				add(note({ Subtype: 'Widget', FT: 'Btn', A: { S: 'ResetForm', Fields: [card] }, AA: { U: { S: 'Hide', T: card } }, AP: look('BT /F1 9 Tf (Reset) Tj ET') })),
				name,
				here,
				signature,
				comment,
				popup
			])
		);
		second.node.set(n('Annots'), context.obj([card, there]));
		doc.catalog.set(n('Names'), context.obj({ Dests: { Names: [PDFString.of('second'), [second.ref, 'Fit']] } }));

		const [bead, next] = [context.nextRef(), context.nextRef()];
		const thread = add(context.obj({ F: bead, I: { Title: PDFString.of('Secret of article') } }));
		context.assign(bead, context.obj({ T: thread, N: next, V: next, P: first.ref, R: [0, 0, 1, 1] }));
		context.assign(next, context.obj({ T: thread, N: bead, V: bead, P: second.ref, R: [0, 0, 1, 1] }));
		first.node.set(n('B'), context.obj([bead]));
		second.node.set(n('Thumb'), stream('Secret of thumbnail'));
		first.node.set(n('DPart'), context.obj({ DPM: { Recipient: PDFString.of('Secret of recipient') } }));
		return doc.save({ useObjectStreams: false });
	}

	it('takes nothing of it along, whatever it shares with the others', async () => {
		const source = await tied();
		const all = secrets(await insidePdf(source));
		expect(all).toHaveLength(16);
		// pdf-lib's own way of copying pages leaves nearly all of it in the new file.
		const usual = await PDFDocument.create();
		for (const page of await usual.copyPages(await loadPdf(source, 'a.pdf'), [0, 2])) usual.addPage(page);
		expect(secrets(await insidePdf(await savePdf(usual))).length).toBeGreaterThan(12);

		const copier = new PageCopier(await loadPdf(source, 'a.pdf'), [1]);
		expect([0, 2].map((i) => copier.canCopy(i))).toEqual([true, true]);
		const out = await copier.copy([{ from: 0 }, { from: 1, blank: true }, { from: 2 }]);
		await dropUnused(out);
		const data = await out.save({ useObjectStreams: false });
		const inside = await insidePdf(data);
		expect(secrets(inside)).toEqual([]);
		expect(await pdfLines(data)).toEqual([['LetterheadFirst page'], [], ['Third page']]);

		// The kept page has all that it draws, itself or through what it draws with.
		for (const kept of ['Picture of a logo', 'Picture of a stamp', '(Asha)', '(Shown)', '(Signed)', '(Reset)', 'Check this', '/DefaultGray', 'https://example.com/']) expect(inside, kept).toContain(kept);
		const notes = out.getPage(0).node.Annots()!.asArray().map((_, i) => out.getPage(0).node.Annots()!.lookup(i, PDFDict));
		const leads = notes.slice(0, 3).map((note) => note.lookup(n('Dest'), PDFArray).get(0));
		// Links still work, also to the page that was replaced.
		expect(leads).toEqual([out.getPage(1).ref, out.getPage(2).ref, out.getPage(1).ref]);
		const [comment, popup] = notes.slice(-2);
		expect([comment!.lookup(n('Popup')), popup!.lookup(n('Parent'))]).toEqual([popup, comment]);
	});

	it('refuses a page that it can’t read well enough to be sure', async () => {
		const doc = await PDFDocument.create({ updateMetadata: false });
		const { context } = doc;
		const font = await doc.embedFont(StandardFonts.Helvetica);
		for (let i = 0; i < 6; i++) doc.addPage([200, 200]).drawText(`Page ${i}`, { x: 20, y: 100, font });
		await doc.flush();
		const { node: locked } = doc.getPage(1);
		locked.set(n('Contents'), context.register(context.stream('????', { Filter: 'Crypt' })));
		const { node: leading } = doc.getPage(2);
		leading.set(n('Group'), context.obj({ S: 'Transparency', Odd: doc.getPage(5).ref }));
		const { node: tree } = doc.getPage(3);
		tree.set(n('Group'), context.obj({ S: 'Transparency', Odd: context.register(context.obj({ Kids: [] })) }));
		// One odd number, and pdf-lib doesn't parse the resources but keeps them as they are.
		const { node: odd } = doc.getPage(4);
		odd.set(n('Resources'), context.register(context.obj({ Font: { F1: font.ref }, Odd: 'Number' })));
		const text = strFromU8(await doc.save({ useObjectStreams: false }), true).replace('/Odd /Number', '/Odd --5');
		const copier = new PageCopier(await loadPdf(strToU8(text, true), 'a.pdf'), [5]);
		expect([0, 1, 2, 3, 4].map((i) => copier.canCopy(i))).toEqual([true, false, false, false, false]);

		// Some of its objects are packed in a way that pdf-lib can't open.
		const sealed = await PDFDocument.create({ updateMetadata: false });
		sealed.addPage();
		sealed.context.assign(PDFRef.of(99), PDFInvalidObject.of(strToU8('<< /Type /ObjStm /Filter /BrotliDecode >> stream')));
		expect(new PageCopier(sealed, []).canCopy(0)).toBe(false);
	});

	/** Two pages with one set of resources, of which the second is to go. */
	async function pair(resources: Record<string, unknown>, contents: [string, string], change?: (doc: PDFDocument) => void): Promise<PageCopier> {
		const doc = await PDFDocument.create({ updateMetadata: false });
		const { context } = doc;
		const shared = context.register(context.obj(resources as never));
		for (const content of contents) {
			const { node } = doc.addPage([200, 200]);
			node.set(n('Resources'), shared);
			node.set(n('Contents'), context.register(context.flateStream(content)));
		}
		change?.(doc);
		return new PageCopier(await loadPdf(await doc.save({ useObjectStreams: false }), 'a.pdf'), [1]);
	}
	const without = async (copier: PageCopier) => {
		const out = await copier.copy([{ from: 0 }, { from: 1, blank: true }]);
		await dropUnused(out);
		return insidePdf(await savePdf(out));
	};
	const obj = (doc: PDFDocument, object: Record<string, unknown>) => doc.context.obj(object as never) as unknown as PDFDict;
	/** Adds to the resources that both pages use. */
	const give = (doc: PDFDocument, group: string, name: string, item: PDFObject) => {
		const resources = doc.getPage(0).node.Resources()!;
		if (!resources.has(n(group))) resources.set(n(group), doc.context.obj({}));
		resources.lookup(n(group), PDFDict).set(n(name), item);
	};
	const image = (doc: PDFDocument, text: string, more = {}) =>
		doc.context.register(doc.context.stream(text, { Type: 'XObject', Subtype: 'Image', Width: 1, Height: 1, ColorSpace: 'DeviceGray', BitsPerComponent: 8, ...more }));
	const form = (doc: PDFDocument, text: string, more = {}) => doc.context.register(doc.context.flateStream(text, { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 100, 100], ...more }));

	it('goes by what a name stands for, not by the name', async () => {
		// A font and a picture with one name, a picture's name in a sentence, and a font whose letters are drawings.
		const helvetica = { Type: 'Font', Subtype: 'Type1', BaseFont: 'Helvetica' };
		const copier = await pair({ Font: { R1: helvetica } }, ['BT /R1 9 Tf (See /Card there) Tj /T3 9 Tf (a) Tj ET', '/R1 Do /Card Do BT /T3 9 Tf (ab) Tj ET'], (doc) => {
			give(doc, 'XObject', 'R1', image(doc, 'Secret of picture'));
			give(doc, 'XObject', 'Card', image(doc, 'Secret of card'));
			const letter = (text: string) => doc.context.register(doc.context.flateStream(text));
			const letters = { shown: letter('9 0 d0 % Kept letter'), secret: letter('9 0 d0 % Secret of letter') };
			const font = { Type: 'Font', Subtype: 'Type3', FontBBox: [0, 0, 9, 9], FontMatrix: [0.1, 0, 0, 0.1, 0, 0], FirstChar: 97, LastChar: 98, Widths: [9, 9], CharProcs: letters, Encoding: { Differences: [97, 'shown', 'secret'] } };
			give(doc, 'Font', 'T3', obj(doc, font));
		});
		const inside = await without(copier);
		expect(secrets(inside)).toEqual([]);
		expect(inside).toContain('Kept letter');
	});

	it('looks into patterns and masks, and leaves out layers that only the other page has', async () => {
		const copier = await pair({}, ['/Pattern cs /P1 scn 0 0 9 9 re f /OC /Here BDC EMC', '/OC /There BDC EMC'], (doc) => {
			const mask = form(doc, '/Shown Do', { Resources: { XObject: { Shown: image(doc, 'Picture in a mask'), Other: image(doc, 'Secret of mask') } } });
			const shading = { ShadingType: 2, ColorSpace: 'DeviceGray', Coords: [0, 0, 1, 1] };
			give(doc, 'Pattern', 'P1', obj(doc, { PatternType: 2, Shading: shading, ExtGState: { SMask: { S: 'Luminosity', G: mask } } }));
			const layer = (name: string) => doc.context.register(obj(doc, { Type: 'OCG', Name: PDFString.of(name) }));
			const [here, there] = [layer('Notes for all'), layer('Secret of layer')];
			give(doc, 'Properties', 'Here', here);
			give(doc, 'Properties', 'There', there);
			const printed = [{ Event: 'Print', Category: ['Print'], OCGs: [there, here] }];
			const settings = { Name: PDFString.of('Secret of settings'), OFF: [here, there], Order: [PDFString.of('Secret of order'), [there]], AS: printed };
			doc.catalog.set(n('OCProperties'), obj(doc, { OCGs: [here, there], D: settings }));
		});
		const out = await copier.copy([{ from: 0 }, { from: 1, blank: true }]);
		const inside = await insidePdf(await savePdf(out));
		expect(secrets(inside)).toEqual([]);
		expect(inside).toContain('Picture in a mask');
		// Hidden layers stay hidden.
		const settings = out.catalog.lookup(n('OCProperties'), PDFDict).lookup(n('D'), PDFDict);
		const lists = [settings.lookup(n('OFF'), PDFArray), settings.lookup(n('AS'), PDFArray).lookup(0, PDFDict).lookup(n('OCGs'), PDFArray)];
		expect(lists.map((list) => list.asArray().map((_, i) => String(list.lookup(i, PDFDict).get(n('Name')))))).toEqual([['(Notes for all)'], ['(Notes for all)']]);
	});

	it('keeps what viewers look for in the page’s resources', async () => {
		const copier = await pair({ ColorSpace: { Sheet: ['CalGray', { WhitePoint: [1, 1, 1], Gamma: 7 }] } }, ['/Outer Do', '/Card Do'], (doc) => {
			// It has resources, but not this picture. And the picture names its colours.
			give(doc, 'XObject', 'Outer', form(doc, '/Inner Do', { Resources: { Font: {} } }));
			give(doc, 'XObject', 'Inner', image(doc, 'Picture further out', { ColorSpace: 'Sheet' }));
			give(doc, 'XObject', 'Stamp', image(doc, 'Picture of a note'));
			give(doc, 'XObject', 'Card', image(doc, 'Secret of card'));
			const note = obj(doc, { Type: 'Annot', Subtype: 'Stamp', Rect: [0, 0, 9, 9], AP: { N: form(doc, '/Stamp Do') } });
			doc.getPage(0).node.set(n('Annots'), doc.context.obj([note]));
		});
		const inside = await without(copier);
		for (const kept of ['Picture further out', '/Gamma 7', 'Picture of a note']) expect(inside, kept).toContain(kept);
		expect(secrets(inside)).toEqual([]);
	});

	const circle = '0 100 m 0 200 200 200 200 100 c 200 0 0 0 0 100 c W n';
	it.each([
		['one half of a scan each', '0 0 100 200 re W n', '100 0 100 200 re W n', false],
		['the same part of a background', '', '', true],
		['the whole of what the other shows a part of', '', '0 0 200 100 re W n', true],
		['the same circle', circle, circle, true],
		['a circle that the other shows as a square', circle, '0 0 200 200 re W n', false]
	])('tells whether something would stay behind, out of sight: %s', async (_, ours, theirs, fine) => {
		// Wider than the page, so neither shows all of it.
		const draw = '260 0 0 200 -30 0 cm /Scan Do';
		const copier = await pair({}, [`${ours} ${draw}`, `${theirs} ${draw}`], (doc) => give(doc, 'XObject', 'Scan', image(doc, 'A scan')));
		expect(copier.canCopy(0)).toBe(fine);
	});

	it('tells it also for pages that are different parts of one drawing', async () => {
		const parts = (first: number[], second: number[]) =>
			pair({}, ['0 0 200 200 re f', ''], (doc) => {
				const [a, b] = doc.getPages();
				b!.node.set(n('Contents'), a!.node.get(n('Contents'))!);
				a!.node.set(n('CropBox'), doc.context.obj(first));
				b!.node.set(n('CropBox'), doc.context.obj(second));
			});
		expect((await parts([0, 0, 100, 200], [100, 0, 200, 200])).canCopy(0)).toBe(false);
		expect((await parts([0, 0, 200, 200], [100, 0, 200, 200])).canCopy(0)).toBe(true);
	});

	it('tells it also when each page has a copy of its own, and not for shared content that draws nothing', async () => {
		const scans = (second: string) =>
			pair({}, ['0 0 100 200 re W n 200 0 0 200 0 0 cm /Scan Do', '100 0 100 200 re W n 200 0 0 200 0 0 cm /Copy Do'], (doc) => {
				give(doc, 'XObject', 'Scan', image(doc, 'One scan'));
				give(doc, 'XObject', 'Copy', image(doc, second));
			});
		expect((await scans('One scan')).canCopy(0)).toBe(false);
		expect((await scans('Another!')).canCopy(0)).toBe(true);
		// Stamping puts these around the content of every page. The other page is wider here.
		const stamped = await pair({}, ['0 0 9 9 re f', '9 0 9 9 re f'], (doc) => {
			const [before, after] = ['q', 'Q'].map((text) => doc.context.register(doc.context.flateStream(text)));
			for (const { node } of doc.getPages()) node.set(n('Contents'), doc.context.obj([before!, node.get(n('Contents'))!, after!]));
			doc.getPage(1).setSize(400, 200);
		});
		expect(stamped.canCopy(0)).toBe(true);
	});

	it('is quick with a plot of thousands of points', async () => {
		const points = Array.from({ length: 30_000 }, (_, i) => `q 1 0 0 1 ${i % 190} ${i % 170} cm /Point Do Q`).join('\n');
		const copier = await pair({}, [points, `${points} `], (doc) => give(doc, 'XObject', 'Point', form(doc, '0 0 2 2 re f', { BBox: [0, 0, 2, 2] })));
		const start = performance.now();
		expect(copier.canCopy(0)).toBe(true);
		expect(performance.now() - start).toBeLessThan(1500);
	});

	it('refuses a page with a note that can’t be read', async () => {
		const copier = await pair({}, ['0 0 9 9 re f', ''], (doc) => {
			const broken = doc.context.register(PDFInvalidObject.of(strToU8('<< /Subtype /Stamp /Odd --5 >>')));
			doc.getPage(0).node.set(n('Annots'), doc.context.obj([broken]));
		});
		expect(copier.canCopy(0)).toBe(false);
	});
});
