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

		const copier = new PageCopier(await loadPdf(source, 'a.pdf'), true);
		expect([0, 1, 2].map((i) => copier.canCopy(i))).toEqual([true, true, true]);
		const out = await copier.copy([0, 1, 2], new Set([1]));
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
		const copier = new PageCopier(await loadPdf(strToU8(text, true), 'a.pdf'), true);
		expect([0, 1, 2, 3, 4, 5].map((i) => copier.canCopy(i))).toEqual([true, false, false, false, false, true]);

		// Some of its objects are packed in a way that pdf-lib can't open.
		const sealed = await PDFDocument.create({ updateMetadata: false });
		sealed.addPage();
		sealed.context.assign(PDFRef.of(99), PDFInvalidObject.of(strToU8('<< /Type /ObjStm /Filter /BrotliDecode >> stream')));
		expect(new PageCopier(sealed, true).canCopy(0)).toBe(false);
	});
});
