import { readFileSync } from 'node:fs';
import { inflateRawSync, inflateSync } from 'node:zlib';
import { degrees, PDFDocument, PDFName, PDFOperator, PDFOperatorNames, PDFRef, PDFString } from '@cantoo/pdf-lib';
import { renderMessage, ToolError } from '@tiffin/core';
import { describe, expect, it } from 'vitest';
import { repairPdf, type RepairOptions } from '../src/lib/pdf-repair';
import { sampleDamagedPdf } from '../src/lib/pdf-samples';
import { pdfLines } from './helpers';

interface Sample {
	pages?: number;
	compact?: boolean;
	password?: string;
	change?: (doc: PDFDocument) => void;
}

async function sample({ pages = 4, compact = false, password, change }: Sample = {}): Promise<Uint8Array> {
	const doc = await PDFDocument.create({ updateMetadata: false });
	for (let i = 1; i <= pages; i++) doc.addPage([300, 400]).drawText(`Page ${i} of the ledger`, { x: 20, y: 300, size: 14 });
	change?.(doc);
	if (password) doc.encrypt({ userPassword: password });
	return doc.save({ useObjectStreams: compact });
}

/** One character per byte. TextDecoder's "latin1" is really Windows-1252. */
const latin = (bytes: Uint8Array) => {
	let text = '';
	for (let i = 0; i < bytes.length; i += 8192) text += String.fromCharCode(...bytes.subarray(i, i + 8192));
	return text;
};
const raw = (text: string) => Uint8Array.from(text, (c) => c.charCodeAt(0));
const damage = (bytes: Uint8Array, edit: (text: string) => string) => raw(edit(latin(bytes)));

async function repair(bytes: Uint8Array, options?: RepairOptions) {
	const { report, bytes: copy } = await repairPdf(bytes, 'ledger.pdf', options);
	return {
		report,
		copy,
		lines: await pdfLines(copy),
		notes: report.notes.map((note) => renderMessage(note)).join('\n'),
		losses: report.losses.map((loss) => renderMessage(loss)).join('\n'),
		states: report.pages.map((page) => page.state)
	};
}

const refusal = (bytes: Uint8Array, options?: RepairOptions) =>
	repairPdf(bytes, 'ledger.pdf', options).then(
		() => 'accepted',
		(error: ToolError) => `${renderMessage(error.message)} ${renderMessage(error.hint ?? '')}`
	);

const PAGES = ['Page 1 of the ledger', 'Page 2 of the ledger', 'Page 3 of the ledger', 'Page 4 of the ledger'].map((line) => [line]);

describe('repairing PDFs', () => {
	it.each([false, true])('says a sound file is not damaged and leaves its pages alone (compact: %s)', async (compact) => {
		const { report, lines, states, notes } = await repair(await sample({ compact }));
		expect(report).toMatchObject({ outcome: 'healthy', listed: 4, decrypted: false });
		expect(notes).toBe('');
		expect(states).toEqual(['whole', 'whole', 'whole', 'whole']);
		expect(lines).toEqual(PAGES);
	});

	it('rebuilds a wrong or missing index and drops stray bytes at the start', async () => {
		const bytes = await sample();
		const shifted = await repair(damage(bytes, (text) => `HTTP/1.1 200 OK\r\n\r\n${text}`));
		expect(shifted.report.outcome).toBe('repaired');
		expect(shifted.notes).toMatch(/19 stray bytes/);
		expect(shifted.lines).toEqual(PAGES);

		const cut = await repair(damage(bytes, (text) => text.slice(0, text.indexOf('xref'))));
		expect(cut.report.outcome).toBe('repaired');
		expect(cut.notes).toMatch(/index .* was missing or wrong/);
		expect(cut.states).toEqual(['whole', 'whole', 'whole', 'whole']);
		expect(cut.lines).toEqual(PAGES);
	});

	it('finds pages that are no longer in the page list', async () => {
		const { report, lines, notes } = await repair(damage(await sample(), (text) => text.replace(/\/Kids \[[^\]]*\]/, (kids) => `/Kids [${' '.repeat(kids.length - 8)}]`)));
		expect(report.outcome).toBe('repaired');
		expect(notes).toMatch(/4 page\(s\) were no longer in the page list/);
		expect(lines).toEqual(PAGES);
	});

	it.each([false, true])('saves what is left of a download that stopped early and says what is missing (compact: %s)', async (compact) => {
		const bytes = await sample({ pages: 12, compact, change: (doc) => {
			// Text that doesn't compress, so that the cut lands in the middle of the pages.
			for (const [i, page] of doc.getPages().entries()) for (let k = 0; k < 20; k++) page.drawText(`${(i * 7919 + k * 104729).toString(36)}-${(i * 31 + k) ** 5}`, { x: 20, y: 280 - k * 12, size: 8 });
		} });
		const { report, lines, states } = await repair(bytes.slice(0, Math.floor(bytes.length * 0.6)));
		expect(report.outcome).toBe('repaired');
		expect(lines).toHaveLength(states.length);
		const complete = lines.filter((page) => page.length === 21).length;
		expect(complete).toBeGreaterThan(compact ? 3 : 5);
		expect(complete).toBeLessThan(12);
		// Packed together, the fonts were at the end, so no page is whole. Otherwise each is beside its page.
		for (const [i, page] of report.pages.entries()) {
			const found = lines[i]!.length;
			expect(page.state).toBe(found === 21 && !compact ? 'whole' : found ? 'partial' : 'blank');
			if (page.state !== 'whole') expect(page.notes.map((note) => renderMessage(note)).join()).toMatch(/font|gone|stops early/);
		}
	});

	/** Where the compressed content of a page starts and ends. */
	const contentOf = (text: string, page: number) => {
		const id = [...text.matchAll(/\/Contents \[? ?(\d+) 0 R/g)][page]![1];
		const from = text.indexOf('stream\n', text.indexOf(`\n${id} 0 obj`)) + 7;
		return [from, text.indexOf('\nendstream', from)] as const;
	};

	it('says which pages may be wrong when their data no longer fits its checksum', async () => {
		const bytes = await sample();
		const text = latin(bytes);
		const [from, to] = contentOf(text, 1);
		const original = inflateSync(bytes.slice(from, to)).toString();
		// A changed byte that still unpacks, into something else.
		const at = Array.from({ length: to - from - 6 }, (_, i) => from + 2 + i).find((i) => {
			const changed = bytes.slice();
			changed[i]! ^= 1;
			try {
				return inflateRawSync(changed.subarray(from + 2, to - 4)).toString() !== original;
			} catch {
				return false;
			}
		})!;
		const altered = bytes.slice();
		altered[at]! ^= 1;
		const { report, states } = await repair(altered);
		expect(report.outcome).toBe('content');
		expect(states).toEqual(['whole', 'doubtful', 'whole', 'whole']);
		expect(renderMessage(report.pages[1]!.notes[0]!)).toMatch(/doesn’t fit the size or checksum/);

		// A program that always writes the wrong checksum has made a sound file.
		const sloppy = bytes.slice();
		for (let page = 0; page < 4; page++) sloppy[contentOf(text, page)[1] - 1]! ^= 1;
		expect((await repair(sloppy)).report.outcome).toBe('healthy');
	});

	it('reports fields and notes that are gone or can’t be drawn, but not ones that were never there', async () => {
		const withForm = (doc: PDFDocument) => {
			const form = doc.getForm();
			for (const [i, page] of doc.getPages().entries()) form.createTextField(`Field ${i}`).addToPage(page, { x: 20, y: 200, width: 200, height: 20 });
		};
		const bytes = await sample({ change: withForm });
		const text = latin(bytes);
		// Written after the pages, so a cut takes the last of them away.
		const last = Math.max(...[...text.matchAll(/\n\d+ 0 obj\n<<\n\/FT \/Tx/g)].map((m) => m.index));
		const cut = await repair(bytes.slice(0, last));
		expect(cut.lines).toEqual(PAGES);
		expect(cut.states.filter((state) => state === 'partial').length).toBeGreaterThan(0);
		expect(cut.report.pages.flatMap((page) => page.notes).map((note) => renderMessage(note)).join()).toMatch(/1 form field\(s\), link\(s\) or note\(s\) are missing/);

		const drawing = text.match(/\/AP <<\s*\/N (\d+) 0 R/)![1];
		const from = text.indexOf('stream\n', text.indexOf(`\n${drawing} 0 obj`)) + 7;
		const spoilt = await repair(damage(bytes, (all) => `${all.slice(0, from + 4)}${'\u0000'.repeat(20)}${all.slice(from + 24)}`));
		expect(spoilt.report.outcome).toBe('content');
		expect(spoilt.states.filter((state) => state === 'partial')).toHaveLength(1);

		const dangling = await repair(await sample({ change: (doc) => doc.getPage(0).node.set(PDFName.of('Annots'), doc.context.obj([PDFRef.of(900)])) }));
		expect(dangling.report.outcome).toBe('healthy');
	});

	it('reports a damaged drawing on every page that uses it', async () => {
		const bytes = await sample({ pages: 3, change: (doc) => {
			const logo = doc.context.register(doc.context.flateStream('0.2 0.4 0.6 rg 0 0 40 40 re f '.repeat(30), { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 40, 40], Mark: 'Logo' }));
			for (const page of doc.getPages()) {
				page.node.setXObject(PDFName.of('Logo'), logo);
				page.pushOperators(PDFOperator.of(PDFOperatorNames.DrawObject, [PDFName.of('Logo')]));
			}
		} });
		const { states, lines } = await repair(damage(bytes, (text) => {
			const from = text.indexOf('stream\n', text.indexOf('/Mark /Logo')) + 7;
			return `${text.slice(0, from + 2)}${'\u00ff'.repeat(8)}${text.slice(from + 10)}`;
		}));
		expect(states).toEqual(['partial', 'partial', 'partial']);
		expect(lines).toEqual(PAGES.slice(0, 3));
	});

	it('reports a page whose content is gone instead of passing it off as recovered', async () => {
		const bytes = await sample();
		const text = latin(bytes);
		const content = text.match(/\/Contents \[? ?(\d+) 0 R/)![1];
		const at = text.indexOf('stream', text.indexOf(`\n${content} 0 obj`)) + 7;
		const { report, states, lines } = await repair(damage(bytes, (all) => `${all.slice(0, at)}${'\u0000'.repeat(40)}${all.slice(at + 40)}`));
		expect(report.outcome).toBe('content');
		expect(states).toEqual(['blank', 'whole', 'whole', 'whole']);
		expect(renderMessage(report.pages[0]!.notes[0]!)).toMatch(/gone/);
		expect(lines).toEqual([[], ...PAGES.slice(1)]);
	});

	it('calls a page blank when nothing that is left of it can be seen', async () => {
		// One readable block that only picks a colour, then bytes that can't be unpacked.
		const start = 'q 0.1 0.2 0.3 rg\n';
		const stream = raw(`\x78\x01\x00${String.fromCharCode(start.length, 0, 255 - start.length, 255)}${start}\xff\xff\xff`);
		const { report, states } = await repair(await sample({ pages: 2, change: (doc) => {
			const { context } = doc;
			doc.getPage(0).node.set(PDFName.of('Contents'), context.register(context.stream(stream, { Filter: 'FlateDecode' })));
		} }));
		expect(states).toEqual(['blank', 'whole']);
		expect(renderMessage(report.pages[0]!.notes[0]!)).toMatch(/gone/);
	});

	it('has an example with a lost index and one page that stops in the middle', async () => {
		const { report, states, lines } = await repair(await sampleDamagedPdf());
		expect(report).toMatchObject({ outcome: 'repaired', listed: 6 });
		expect(states).toEqual(['whole', 'whole', 'whole', 'whole', 'whole', 'partial']);
		expect(lines[5]).toContain('Next year');
		expect(lines[5]!.join(' ')).toContain('mend the north fence');
		expect(lines[5]!.join(' ')).not.toContain('Volunteers');
	});

	it('never calls a page complete after a cut took something from it', async () => {
		const bytes = await sample({ pages: 2 });
		const wrong: string[] = [];
		for (let end = 300; end < bytes.length; end += 60) {
			const { report, bytes: copy } = await repairPdf(bytes.slice(0, end), 'ledger.pdf').catch(() => ({ report: undefined, bytes }));
			if (!report?.pages.some(({ state }) => state === 'whole')) continue;
			const lines = await pdfLines(copy);
			for (const [i, { state }] of report.pages.entries()) if (state === 'whole' && !/^Page \d of the ledger$/.test(lines[i]!.join())) wrong.push(`page ${i + 1} of the file cut at ${end}`);
		}
		expect(wrong).toEqual([]);
	});

	it('keeps an attached PDF apart from the document, and says when it is damaged', async () => {
		const invoice = await PDFDocument.create({ updateMetadata: false });
		invoice.addPage([200, 200]).drawText('Somebody else’s invoice', { x: 10, y: 100, size: 10 });
		const inner = await invoice.save({ useObjectStreams: false });
		const bytes = await sample({ change: ({ catalog, context }) => {
			const data = context.register(context.stream(inner, { Type: 'EmbeddedFile' }));
			const about = context.register(context.obj({ Type: 'Filespec', F: PDFString.of('invoice.pdf'), EF: { F: data } }));
			catalog.set(PDFName.of('Names'), context.obj({ EmbeddedFiles: { Names: [PDFString.of('invoice.pdf'), about] } }));
		} });
		const whole = await repair(bytes);
		expect([whole.report.outcome, whole.losses]).toEqual(['healthy', '']);
		const text = latin(bytes);
		const from = text.indexOf('%PDF-', 5);
		const end = text.indexOf('%%EOF', from) + 5;
		for (const file of [
			// Bytes missing inside it, a file that stops inside it or right after it, and its last lines gone.
			damage(bytes, (all) => all.slice(0, from + 300) + all.slice(from + 320)),
			bytes.slice(0, end - 200),
			bytes.slice(0, end),
			damage(bytes, (all) => all.slice(0, end - 60) + all.slice(end + 12))
		]) {
			const { lines, states, losses } = await repair(file);
			expect(lines).toEqual(PAGES);
			expect(states).toEqual(['whole', 'whole', 'whole', 'whole']);
			expect(losses).toMatch(/1 attached file\(s\) are missing, incomplete/);
		}
	});

	it('takes text that quotes the inside of a PDF as text', async () => {
		const { report, lines } = await repair(await sample({ change: (doc) => {
			const { context } = doc;
			const note = `See ${doc.getPage(0).ref.objectNumber} 0 obj << /Type /Page >> endobj`;
			doc.getPage(1).node.set(PDFName.of('Annots'), context.obj([context.register(context.obj({ Type: 'Annot', Subtype: 'Text', Rect: [9, 9, 30, 30], Contents: PDFString.of(note) }))]));
		} }));
		expect(report.outcome).toBe('healthy');
		expect(lines).toEqual(PAGES);
	});

	it('reports bookmarks and form data that are gone, though every page is there', async () => {
		const bytes = await sample({ change: ({ catalog, context }) => {
			const [first, second, outlines, field] = [context.nextRef(), context.nextRef(), context.nextRef(), context.nextRef()];
			context.assign(outlines, context.obj({ Type: 'Outlines', First: first, Last: second, Count: 2 }));
			context.assign(first, context.obj({ Title: PDFString.of('One'), Parent: outlines, Next: second }));
			context.assign(second, context.obj({ Title: PDFString.of('Two'), Parent: outlines, Prev: first }));
			context.assign(field, context.obj({ FT: 'Tx', T: PDFString.of('Total'), V: PDFString.of('12450') }));
			catalog.set(PDFName.of('Outlines'), outlines);
			catalog.set(PDFName.of('AcroForm'), context.obj({ Fields: [field] }));
		} });
		const without = (title: string) => damage(bytes, (text) => {
			const at = text.lastIndexOf('\n', text.lastIndexOf(' obj', text.indexOf(title)));
			return text.slice(0, at) + text.slice(text.indexOf('endobj', at) + 6);
		});
		expect((await repair(bytes)).report.outcome).toBe('healthy');
		const bookmark = await repair(without('/Title (Two)'));
		expect([bookmark.states.join(), bookmark.losses]).toEqual(['whole,whole,whole,whole', 'Some or all of the bookmarks are missing.']);
		expect((await repair(without('/T (Total)'))).losses).toMatch(/^1 other part\(s\) of the document are missing or damaged/);
	});

	it('finds a page’s text when only its generation number is wrong', async () => {
		const bytes = damage(await sample({}), (text) => text.replace(/(\/Contents \[? ?\d+) 0 R/, '$1 3 R'));
		const { report, lines, states, notes } = await repair(bytes);
		expect(report.outcome).toBe('repaired');
		expect(notes).toMatch(/index .* was missing or wrong/);
		expect([states, lines]).toEqual([['whole', 'whole', 'whole', 'whole'], PAGES]);
	});

	it('writes only the newest object when a number was used again', async () => {
		const { report, copy } = await repair(await sample({ change: ({ catalog, context, ...doc }) => {
			context.assign(PDFRef.of(77, 0), context.obj({ Type: 'Annot', Subtype: 'Text', Rect: [0, 0, 9, 9], Contents: PDFString.of('Deleted') }));
			context.assign(PDFRef.of(77, 1), context.obj({ Reused: true }));
			catalog.set(PDFName.of('PieceInfo'), PDFRef.of(77, 1));
			catalog.set(PDFName.of('Old'), PDFRef.of(77, 0));
			void doc;
		} }));
		expect(report.outcome).toBe('healthy');
		const refs = (await PDFDocument.load(copy)).context.enumerateIndirectObjects().map(([ref]) => ref);
		expect(refs.filter(({ objectNumber }) => objectNumber === 77).map(({ generationNumber }) => generationNumber)).toEqual([1]);
	});

	it('notices when part of a photo is missing or overwritten', async () => {
		const photo = new Uint8Array(readFileSync(new URL('./fixtures/jpeg/baseline.jpg', import.meta.url)));
		const bytes = await sample({ pages: 2, change: () => {} });
		const doc = await PDFDocument.load(bytes);
		for (const page of doc.getPages()) page.drawImage(await doc.embedJpg(photo.slice()), { x: 0, y: 0, width: 72, height: 56 });
		const file = await doc.save({ useObjectStreams: false });
		expect((await repair(file)).states).toEqual(['whole', 'whole']);
		const at = latin(file).lastIndexOf(latin(photo)) + 800;
		for (const change of [(text: string) => text.slice(0, at) + '\0'.repeat(200) + text.slice(at + 200), (text: string) => text.slice(0, at) + text.slice(at + 200)]) {
			const { states, report } = await repair(damage(file, change));
			expect(states).toEqual(['whole', 'partial']);
			expect(renderMessage(report.pages[1]!.notes[0]!)).toMatch(/1 picture\(s\) are incomplete/);
		}
	});

	it('doesn’t take a length kept elsewhere for damage, but does an unfinished last save', async () => {
		const bytes = await sample({ pages: 1 });
		const text = latin(bytes);
		const length = /\/Length (\d+)/.exec(text)!;
		// The length of the page's content is object 90, inside object stream 91.
		const packed = `91 0 obj\n<< /Type /ObjStm /N 1 /First 5 /Length ${5 + length[1]!.length} >>\nstream\n90 0 ${length[1]}\nendstream\nendobj\n`;
		const { notes } = await repair(damage(bytes, (all) => all.replace(length[0], '/Length 90 0 R').replace('xref\n', `${packed}xref\n`)));
		expect(notes).not.toMatch(/wrong length/);

		// Readers show the page as it was before the change that wasn't finished.
		const page = /(\d+) 0 obj\s*<<\s*\/Type \/Page\b[\s\S]*?endobj/.exec(text)!;
		const update = `\n${page[0].replace('300 400', '500 700')}\nxref\n${page[1]} 1\n${String(text.length + 1).padStart(10, '0')} 00000 n \ntrailer\n<< /Size 99 /Root ${/\/Root (\d+ 0 R)/.exec(text)![1]} /Prev ${/startxref\s+(\d+)/.exec(text)![1]} >>\n`;
		expect((await repair(raw(text + update + `startxref\n${text.length + update.indexOf('xref')}\n%%EOF`))).report.outcome).toBe('healthy');
		expect((await repair(raw(text + update))).report.outcome).toBe('repaired');
	});

	it('uses the newest version of an updated file', async () => {
		const bytes = await sample({ pages: 1 });
		const page = latin(bytes).match(/(\d+) 0 obj\s*<<\s*\/Type \/Page\b[\s\S]*?endobj/)!;
		const { report, copy } = await repair(damage(bytes, (text) => `${text}\n${page[0].replace('300 400', '500 700')}\n%%EOF`));
		expect(report.pages).toHaveLength(1);
		expect((await PDFDocument.load(copy)).getPage(0).getSize()).toEqual({ width: 500, height: 700 });
	});

	it('keeps rotation, links and bookmarks', async () => {
		const bytes = await sample({ change: (doc) => {
			doc.getPage(1).setRotation(degrees(90));
			const { context } = doc;
			const target = [doc.getPage(3).ref, 'Fit'];
			doc.getPage(0).node.set(PDFName.of('Annots'), context.obj([context.register(context.obj({ Type: 'Annot', Subtype: 'Link', Rect: [0, 0, 50, 50], Dest: target }))]));
			const item = context.nextRef();
			const outlines = context.register(context.obj({ Type: 'Outlines', First: item, Last: item, Count: 1 }));
			context.assign(item, context.obj({ Title: PDFString.of('Totals'), Parent: outlines, Dest: target }));
			doc.catalog.set(PDFName.of('Outlines'), outlines);
		} });
		const { copy } = await repair(damage(bytes, (text) => text.slice(0, text.indexOf('xref'))));
		const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
		const task = getDocument({ data: copy });
		const doc = await task.promise;
		expect((await doc.getPage(2)).rotate).toBe(90);
		const [link] = await (await doc.getPage(1)).getAnnotations();
		const [bookmark] = await doc.getOutline();
		for (const dest of [link!.dest, bookmark!.dest as unknown[]]) expect(await doc.getPageIndex(dest[0] as never)).toBe(3);
		await task.destroy();
	});

	it('opens a locked file only with its password and leaves the copy unlocked', async () => {
		const bytes = await sample({ password: 'tiffin' });
		const cut = damage(bytes, (text) => `${text.slice(0, text.indexOf('xref'))}\n${text.slice(text.indexOf('trailer'))}`);
		for (const file of [bytes, cut]) {
			expect(await refusal(file)).toMatch(/password-protected/);
			expect(await refusal(file, { password: 'wrong' })).toMatch(/password/);
			const { report, lines, notes } = await repair(file, { password: 'tiffin' });
			expect(report.decrypted).toBe(true);
			expect(notes).toMatch(/no password or restrictions/);
			expect(lines).toEqual(PAGES);
		}
	});

	it('says so when a locked file has lost what unlocks it, rather than calling its pages empty', async () => {
		const bytes = await sample({ password: 'tiffin' });
		const text = latin(bytes);
		const ending = text.lastIndexOf('xref', text.lastIndexOf('trailer'));
		// The entry itself is still there, only what pointed to it is gone.
		const file = bytes.slice(0, ending);
		expect(await refusal(file)).toMatch(/password-protected/);
		expect((await repair(file, { password: 'tiffin' })).lines).toEqual(PAGES);
		const entry = text.lastIndexOf('\n', text.lastIndexOf(' obj', text.indexOf('/Filter /Standard')));
		const without = damage(file, (all) => all.slice(0, entry) + all.slice(all.indexOf('endobj', entry) + 6));
		expect(await refusal(without, { password: 'tiffin' })).toMatch(/locked, and the part needed to unlock it is gone/);
	});

	it('reads the start of a page in a locked file that was cut off', async () => {
		const bytes = await sample({ pages: 2, password: 'tiffin', change: (doc) => {
			for (let k = 0; k < 60; k++) doc.getPage(1).drawText(`${(k * 104729).toString(36)}-${(31 + k) ** 5}`, { x: 20, y: 390 - k * 6, size: 5 });
		} });
		const text = latin(bytes);
		const [from, to] = contentOf(text, 1);
		// The end of the page's data, and the line that closes it, are gone.
		const { lines, states } = await repair(damage(bytes, (all) => all.slice(0, from + Math.floor((to - from) / 2)) + all.slice(to + 10)), { password: 'tiffin' });
		expect(lines[1]!.length).toBeGreaterThan(10);
		expect(lines[1]!.length).toBeLessThan(60);
		expect(states).toEqual(['whole', 'partial']);
	});

	it('warns that a signature does not survive', async () => {
		const signed = await sample({ change: (doc) => void doc.context.register(doc.context.obj({ Type: 'Sig', ByteRange: [0, 1, 3, 8] })) });
		expect((await repair(signed)).notes).not.toMatch(/signatures/i);
		expect((await repair(damage(signed, (text) => text.slice(0, text.indexOf('xref'))))).notes).toMatch(/signatures don’t stay valid/);
	});

	it('explains files it can do nothing with', async () => {
		expect(await refusal(new Uint8Array())).toMatch(/empty/);
		expect(await refusal(new Uint8Array(5000))).toMatch(/only blank data/);
		expect(await refusal(raw('<!doctype html><html><title>Sign in</title></html>'))).toMatch(/web page/);
		expect(await refusal(raw('PK\u0003\u0004\u0014\u0000\u0006\u0000'))).toMatch(/ZIP archive or an Office file/);
		expect(await refusal(raw('Dear diary, this was never a PDF.'))).toMatch(/isn’t a PDF/);
		expect(await refusal((await sample()).slice(0, 12))).toMatch(/beyond repair/);
		expect(await refusal(raw('%PDF-1.7\n1 0 obj\n<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>\nendobj\n'))).toMatch(/beyond repair.*None of its pages/);
	});

	it('isn’t held up by small files made to be slow', async () => {
		const start = '%PDF-1.5\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 9 9]/Contents 5 0 R>>endobj\n';
		const started = performance.now();
		for (const file of [
			raw(`${start}5 0 obj ${'<</A'.repeat(2000)}`),
			raw(`${start}4 0 obj<</Type/XRef/W[0 0 0]/Size 999999999999/Root 1 0 R/Length 0>>stream\n\nendstream endobj\nstartxref\n${start.length}\n%%EOF`)
		]) expect((await repairPdf(file, 'x.pdf')).report.pages).toHaveLength(1);
		expect(performance.now() - started).toBeLessThan(5_000);
	}, 10_000);

	it('stays quick with thousands of pages and stops when asked', async () => {
		const bytes = await sample({ pages: 2500 });
		const cut = bytes.slice(0, bytes.length - 80_000);
		const started = performance.now();
		const { report } = await repairPdf(cut, 'long.pdf');
		expect(report.pages.length).toBeGreaterThan(2000);
		expect(performance.now() - started).toBeLessThan(60_000);
		await expect(repairPdf(cut, 'long.pdf', { signal: AbortSignal.abort() })).rejects.toMatchObject({ name: 'AbortError' });
	}, 90_000);
});
