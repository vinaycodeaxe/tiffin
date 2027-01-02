import { readFileSync } from 'node:fs';
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFString } from '@cantoo/pdf-lib';
import { renderMessage, type Params, type RunContext, type TFile } from '@tiffin/core';
import { getDocument, VerbosityLevel } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { describe, expect, it } from 'vitest';
import { mayBeSigned } from '../src/lib/pdf';
import { annotatePdf } from '../src/lib/pdf-annotations';
import { interleave } from '../src/lib/pdf-duplex';
import { applyEdits } from '../src/lib/pdf-edit';
import { makeForm } from '../src/lib/pdf-form';
import { letterheadPdf } from '../src/lib/pdf-letterhead';
import { saveBookmarks } from '../src/lib/pdf-outline';
import { layoutPdf } from '../src/lib/pdf-paper';
import { printColours } from '../src/lib/pdf-print-colours';
import { repairPdf } from '../src/lib/pdf-repair';
import { reviewPdf, SIGNED_COPY } from '../src/lib/pdf-review';
import { flattenSignatures } from '../src/lib/pdf-signatures';
import { u8Part } from '../src/lib/util';
import { run as compress } from '../src/pdf/compress.run';
import { run as crop } from '../src/pdf/crop.run';
import { run as merge } from '../src/pdf/merge.run';
import { run as pages } from '../src/pdf/pages.run';
import { pagesPerSheet } from '../src/pdf/print.run';
import { run as protect } from '../src/pdf/protect.run';
import { run as split } from '../src/pdf/split.run';
import { run as stamp } from '../src/pdf/stamp.run';
import { run as unlock } from '../src/pdf/unlock.run';
import { run as scrub } from '../src/security/scrub.run';
import { bytes, ctx, file, insidePdf, pdfLines } from './helpers';

const n = PDFName.of;
const signal = new AbortController().signal;
/** One page with a visible signature, made with a key of its own that nobody uses. */
const original = new Uint8Array(readFileSync(new URL('./fixtures/signed.pdf', import.meta.url)));
const signed = file('notice.pdf', 'application/pdf', u8Part(original));
/** What people read on it: the page's own line, and what the signature shows. */
const SHOWN = /^A small signed page\s?Signature valid\s?Digitally signed by Meera Iyer \(test\)/;
const textOf = async (data: Uint8Array) => (await pdfLines(data)).map((lines) => lines.join(' '));
const SMALLER = 'This PDF is digitally signed. In the smaller copy, the signature can’t be verified any more. Keep the original, too.';

/** What the run says, and what of that always shows. */
function listen() {
	const said: string[] = [];
	const important: string[] = [];
	const context: RunContext = { ...ctx(), log: (message, always) => void (always ? important : said).push(renderMessage(message)) };
	return { said, important, context };
}

async function expectUnsigned(data: Uint8Array) {
	expect(mayBeSigned(await PDFDocument.load(data))).toBe(false);
	// The start of the signature itself, which is in the file as hexadecimal.
	const seal = /\/Contents\s*<([\da-f]{64})/i.exec(new TextDecoder('latin1').decode(original))![1]!;
	const inside = (await insidePdf(data)).toLowerCase();
	for (const part of ['byterange', seal.toLowerCase()]) expect(inside.includes(part)).toBe(false);
}

describe('compressing a signed PDF', () => {
	it.each<Params>([{ mode: 'balanced' }, { mode: 'lossless', strip: true }, { mode: 'target-kb', targetKB: 8, strip: true }])('makes a smaller copy that looks the same: $mode', async (params) => {
		const { important, context } = listen();
		const [out] = await compress([signed], params, context);
		const copy = await bytes(out!);
		expect(copy.length).toBeLessThan(original.length);
		await expectUnsigned(copy);
		expect(await textOf(copy)).toEqual([expect.stringMatching(SHOWN)]);
		expect(important).toEqual([SMALLER]);
	});

	it.each<Params>([{ mode: 'target-kb', targetKB: 12 }, { mode: 'target', targetMB: 1 }])('gives back one that fits the limit: $mode', async (params) => {
		const { said, important, context } = listen();
		const [out] = await compress([signed], { ...params, strip: true }, context);
		expect(out!.blob).toBe(signed.blob);
		expect(renderMessage(out!.note!)).toBe('This PDF is digitally signed and already fits the limit, so it stays exactly as it is.');
		expect([...said, ...important]).toEqual([]);
	});

	it('gives back one that doesn’t get smaller, with its metadata, but not once its signature is broken', async () => {
		const doc = await PDFDocument.create();
		doc.setTitle('Notice');
		// It takes more to draw the stamp on every page than the signature took.
		const { ref, value } = sign(doc, { Rect: [10, 10, 60, 30] });
		for (let i = 0; i < 9; i++) doc.addPage().node.addAnnot(ref);
		const broken = await doc.save();
		// Like a real one, it covers all but what is between a < and a >.
		doc.context.lookup(value, PDFDict).set(n('ByteRange'), doc.context.obj([0, broken.indexOf(60), broken.indexOf(62) + 1, 1]));
		const fitting = await doc.save();
		const run = async (data: Uint8Array, params: Params) => {
			const { said, important, context } = listen();
			const [out] = await compress([file('tiny.pdf', 'application/pdf', u8Part(data))], { ...params, strip: true }, context);
			return { data: await bytes(out!), said, important };
		};
		const kept = await run(fitting, { mode: 'balanced' });
		expect(kept.data).toEqual(fitting);
		expect(kept.said[0]).toBe('This PDF is already well compressed — keeping the original.');
		expect(kept.important).toEqual([]);
		for (const params of [{ mode: 'balanced' }, { mode: 'target', targetMB: 1 }] as Params[]) {
			const made = await run(broken, params);
			expect((await PDFDocument.load(made.data)).getTitle()).toBeUndefined();
			expect(made.important).toEqual([SMALLER]);
		}
	});
});

it('the other tools change signed PDFs too, and what the signature shows stays', { timeout: 60_000 }, async () => {
	const { important, context } = listen();
	const open = () => reviewPdf(signed, signal);
	const place = { page: 0, x: 20, y: 60, w: 80, h: 20, label: '', required: false, options: [], option: '', size: 12 };
	const blank = await PDFDocument.create();
	blank.addPage([300, 300]);
	const results: [string, TFile[]][] = [
		['rotate', await pages([signed], { operation: 'rotate', angle: 90 }, context)],
		['duplicate', await pages([signed], { operation: 'duplicate' }, context)],
		['extract', await pages([signed], { operation: 'extract' }, context)],
		['split', await split([signed], { mode: 'every', every: 1 }, context)],
		['page numbers', await stamp([signed], { numbers: true, numberPosition: 'bottom-center', fontSize: 10, start: 1 }, context)],
		['merge', await merge([signed, signed], {}, context)],
		['crop', await crop([signed], { mode: 'margins', top: 1, right: 1, bottom: 1, left: 1 }, context)],
		['password and back', await unlock(await protect([signed], { password: 'mango' }, context), { password: 'mango' }, ctx())],
		['metadata', await scrub([signed], {}, context)]
	];
	expect(important).toEqual(results.map(([name]) => (name === 'merge' ? expect.stringMatching(/^At least one of these PDFs is digitally signed\. In the merged PDF/) : SIGNED_COPY)));
	const { report, bytes: repaired } = await repairPdf(original, 'notice.pdf');
	expect([report.outcome, ...report.notes]).toEqual(['healthy', SIGNED_COPY]);
	results.push(
		['repair', [file('repaired.pdf', 'application/pdf', u8Part(repaired))]],
		['fill and sign', [file('filled.pdf', 'application/pdf', u8Part(await applyEdits(original, 'notice.pdf', { items: [], flatten: true })))]],
		['pages per sheet', await pagesPerSheet([signed], { perSheet: 2 }, context)],
		['comments', [await annotatePdf(signed, [{ kind: 'highlight', page: 1, x: 10, y: 10, width: 20, height: 20 }], context, signal)]],
		['layout', [(await layoutPdf(signed, { paper: 'A4', margin: 5, binding: 0, side: 'left' }, signal)).copy]],
		['duplex', [await interleave(await open(), await open(), false, '', signal)]],
		['bookmarks', [await saveBookmarks(await open(), [], false, 'out.pdf', signal)]],
		['form', [await makeForm(await open(), [{ id: 'a', kind: 'text', name: 'Name', ...place }], true, 'out.pdf', signal)]],
		['letterhead', [(await letterheadPdf(await open(), { first: { source: { pdf: blank, page: 0 }, spot: 'page' }, next: null, pages: 'all', place: 'front' }, 'out.pdf', signal)).file]]
	);
	const grey = await printColours(original, 'notice.pdf', { mode: 'grey', pages: 'all', darkOnly: false, lighten: false, keepPhotos: false }, context);
	expect(grey.report.signed).toBe(true);
	results.push(['colours', [file('grey.pdf', 'application/pdf', u8Part(grey.bytes))]]);
	for (const [name, files] of results)
		for (const made of files) {
			const data = await bytes(made);
			await expectUnsigned(data);
			for (const text of await textOf(data)) expect(text, name).toMatch(SHOWN);
		}
});

/** Adds a page with a signature that shows "Sealed", or another look. Returns the signature's field. */
function sign(doc: PDFDocument, field: object, look: object = {}) {
	const { context } = doc;
	const font = { Type: 'Font', Subtype: 'Type1', BaseFont: 'Helvetica' };
	const shown = context.register(context.stream('BT /F 8 Tf 12 22 Td (Sealed) Tj ET', { BBox: [0, 0, 50, 40], Resources: { Font: { F: font } }, ...look }));
	const value = context.register(context.obj({ Type: 'Sig', ByteRange: [0, 1, 3, 8], Contents: PDFString.of('the seal') }));
	const widget = context.obj({ Type: 'Annot', Subtype: 'Widget', FT: 'Sig', T: PDFString.of('Seal'), V: value, AP: { N: shown }, ...field });
	const ref = context.register(widget);
	const page = doc.addPage([400, 400]);
	page.node.addAnnot(ref);
	return { page, widget, ref, value, shown };
}

/** Where pdf.js draws each text of a page's own content. Of form fields and comments it says nothing. */
async function places(doc: PDFDocument, index = 0) {
	const task = getDocument({ data: await doc.save(), verbosity: VerbosityLevel.ERRORS });
	const { items } = await (await (await task.promise).getPage(index + 1)).getTextContent();
	await task.destroy();
	return items.flatMap((item) => ('str' in item && item.str ? [[item.str, ...item.transform.map((v: number) => Math.round(v * 100) / 100)]] : []));
}

describe('what a signature shows', () => {
	it('goes to the same place, however its form is turned and whatever state the page leaves', async () => {
		const doc = await PDFDocument.create();
		// Turned by a quarter, its box from (-30, 10) to (-20, 60) fills the field twice as large. The field's corners are swapped.
		const { page } = sign(doc, { Rect: [320, 300, 300, 200] }, { BBox: [60, 30, 10, 20], Matrix: [0, 1, -1, 0, 0, 0] });
		page.node.set(PDFName.Contents, doc.context.register(doc.context.stream('Q Q 5 0 0 5 9 9 cm q 3 0 0 3 0 0 cm /Mark BMC BT 1 0 0 1 7 7 Tm')));
		expect(await flattenSignatures(doc)).toBe(true);
		expect(await places(doc)).toEqual([['Sealed', 0, 16, -16, 0, 316, 204]]);
	});

	it('shows in the state it was in, and not at all when it was hidden or had no size', async () => {
		const doc = await PDFDocument.create();
		const states = (key: string) => ({ AP: { N: { [key]: sign(doc, { Rect: [0, 0, 0, 0] }).shown } } });
		const fields = [{ ...states('On'), AS: 'On' }, states('Off'), { ...states('On'), AS: 'Off' }, { F: 2 }, { F: 32 }, {}].map((more, i) => sign(doc, { Rect: i < 5 ? [0, 0, 50, 40] : [10, 10, 10, 10], ...more }).page);
		await flattenSignatures(doc);
		const shown = await Promise.all(fields.map(async (page) => (await places(doc, doc.getPages().indexOf(page))).length));
		expect(shown).toEqual([1, 1, 0, 0, 0, 0]);
	});

	it('doesn’t touch what other pages draw with the same resources', async () => {
		const doc = await PDFDocument.create();
		const { page } = sign(doc, { Rect: [0, 0, 50, 40] });
		const shared = doc.context.register(doc.context.obj({ XObject: {} }));
		page.node.set(PDFName.Resources, shared);
		doc.addPage().node.set(PDFName.Resources, shared);
		await flattenSignatures(doc);
		expect(doc.context.lookup(shared, PDFDict).lookup(n('XObject'), PDFDict).keys()).toEqual([]);
		expect(await places(doc)).toHaveLength(1);
	});
});

describe('the rest of a signature', () => {
	it('goes with certificates, time stamps and groups of its own, and other fields stay', async () => {
		const doc = await PDFDocument.create();
		const { context, catalog } = doc;
		const { page, widget, ref } = sign(doc, { Rect: [0, 0, 50, 40] });
		const group = context.register(context.obj({ T: PDFString.of('office'), Kids: [ref] }));
		widget.set(n('Parent'), group);
		// One field with a place on two pages, which only the field itself knows to be signed.
		const both = context.obj({ FT: 'Sig', V: { ByteRange: [0, 1, 3, 8], Type: 'DocTimeStamp' } });
		const bothRef = context.register(both);
		const parts = [page, doc.addPage()].map(({ node }) => {
			const part = context.register(context.obj({ Subtype: 'Widget', Rect: [0, 0, 0, 0], Parent: bothRef }));
			node.addAnnot(part);
			return part;
		});
		both.set(n('Kids'), context.obj(parts));
		const others = ['Name', 'To be signed'].map((name) => context.register(context.obj({ Subtype: 'Widget', FT: name === 'Name' ? 'Tx' : 'Sig', T: PDFString.of(name), Rect: [0, 0, 9, 9] })));
		for (const other of others) page.node.addAnnot(other);
		catalog.set(n('AcroForm'), context.obj({ SigFlags: 3, Fields: [group, others[0]!, bothRef, others[1]!] }));
		catalog.set(n('Perms'), context.obj({ DocMDP: widget.get(n('V'))! }));
		catalog.set(n('DSS'), context.obj({ Certs: [context.register(context.stream('a certificate'))] }));
		// The structure of a tagged PDF still leads to the field.
		catalog.set(n('StructTreeRoot'), context.obj({ K: { S: 'Form', K: { Type: 'OBJR', Obj: ref } } }));

		expect(await flattenSignatures(doc)).toBe(true);
		const copy = await PDFDocument.load(await doc.save());
		const form = copy.catalog.lookup(n('AcroForm'), PDFDict);
		expect(form.keys()).toEqual([n('Fields')]);
		expect(form.lookup(n('Fields'), PDFArray).asArray()).toEqual(others);
		expect(copy.getPages().map(({ node }) => node.Annots()?.asArray())).toEqual([others, []]);
		expect(['Perms', 'DSS'].some((key) => copy.catalog.has(n(key)))).toBe(false);
		expect(mayBeSigned(copy)).toBe(false);
		expect(await insidePdf(await copy.save())).not.toMatch(/ByteRange|the seal|a certificate/);
	});

	it('doesn’t count the rights that Adobe gives a form as somebody’s signature, but takes them out as well', async () => {
		const doc = await PDFDocument.create();
		doc.addPage();
		const rights = doc.context.register(doc.context.obj({ Type: 'Sig', ByteRange: [0, 1, 3, 8] }));
		doc.catalog.set(n('Perms'), doc.context.obj({ UR3: rights }));
		expect(mayBeSigned(doc)).toBe(false);
		expect(await flattenSignatures(doc)).toBe(false);
		expect(doc.catalog.has(n('Perms'))).toBe(false);
		expect(doc.context.lookup(rights)).toBeUndefined();
	});
});
