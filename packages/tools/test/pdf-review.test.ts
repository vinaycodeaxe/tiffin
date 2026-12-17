import { degrees, PDFDocument, PDFName } from '@cantoo/pdf-lib';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import type { BaseCanvasFactory } from 'pdfjs-dist/types/src/display/canvas_factory';
import { describe, expect, it } from 'vitest';
import { annotatePdf, placeNote, type Mark } from '../src/lib/pdf-annotations';
import { interleave } from '../src/lib/pdf-duplex';
import { checkedPdf, inspectPdf, reviewPdf } from '../src/lib/pdf-review';
import { u8Part } from '../src/lib/util';
import { bytes, ctx, file, pdfLines } from './helpers';

const signal = new AbortController().signal;
const pdfFile = async (doc: PDFDocument) => file('fiction.pdf', 'application/pdf', u8Part(await doc.save()));
async function stack(labels: string[]) {
	const doc = await PDFDocument.create();
	for (const label of labels) doc.addPage([400, 600]).drawText(label, { x: 50, y: 200 });
	return reviewPdf(await pdfFile(doc), signal);
}

describe('read-only PDF inventory', () => {
	it('reads boxes and fonts and counts one attachment referenced in both Names and AF without returning its data', async () => {
		const doc = await PDFDocument.create();
		doc.setTitle('Field notes');
		doc.setAuthor('Fictional author');
		doc.addPage([500, 650]).drawText('One');
		const page = doc.addPage([500, 650]);
		page.setCropBox(18, 36, 432, 554);
		page.setRotation(degrees(90));
		await doc.attach(new TextEncoder().encode('unexamined content'), 'private-attachment.txt');
		const report = inspectPdf(await reviewPdf(await pdfFile(doc), signal));
		expect(report.properties).toMatchObject({ Title: 'Field notes', Author: 'Fictional author' });
		expect(report.pages[1]).toMatchObject({
			rotation: 90, boxes: {
				MediaBox: { width: 500, height: 650 }, CropBox: { x: 18, y: 36, width: 432, height: 554 }
			}
		});
		expect(report.fonts).toEqual([{ name: 'Helvetica', subtype: 'Type1', embedded: false }]);
		expect(report.attachments).toBe(1);
		expect(JSON.stringify(report)).not.toMatch(/private-attachment|unexamined/);
	});

	it('does not turn malformed optional dictionaries into zero counts', async () => {
		const doc = await PDFDocument.create();
		const page = doc.addPage();
		expect(inspectPdf(await reviewPdf(await pdfFile(doc), signal))).toMatchObject({ attachments: 0, fonts: [] });
		doc.catalog.set(PDFName.of('Names'), doc.context.obj({ EmbeddedFiles: { Names: [1] } }));
		page.node.set(PDFName.of('Resources'), doc.context.obj({ Font: 42 }));
		page.node.set(PDFName.of('Rotate'), PDFName.of('bad'));
		const report = inspectPdf(await reviewPdf(await pdfFile(doc), signal));
		expect(report.attachments).toBeNull();
		expect(report.fonts).toBeNull();
		expect(report.pages[0]!.rotation).toBeNull();
	});

	it('refuses locked, non-PDF, oversized and overlong files before editing', async () => {
		const doc = await PDFDocument.create();
		doc.addPage();
		doc.encrypt({ userPassword: 'fixture' });
		await expect(reviewPdf(await pdfFile(doc), signal)).rejects.toThrow(/locked/);
		await expect(reviewPdf(file('renamed.pdf', 'application/pdf', 'x'), signal)).rejects.toThrow(/not PDF/);
		const oversized = file('big.pdf', 'application/pdf', '');
		Object.defineProperty(oversized.blob, 'size', { value: 25_000_001 });
		await expect(reviewPdf(oversized, signal)).rejects.toThrow(/25 MB/);
		const long = await PDFDocument.create();
		for (let i = 0; i < 101; i++) long.addPage();
		await expect(reviewPdf(await pdfFile(long), signal)).rejects.toThrow(/100 pages/);
	});
});

describe('duplex scans', () => {
	it('checks order after reopening equal-size sheets, including the reverse-back option', async () => {
		const fronts = await stack(['F1', 'F2', 'F3']);
		const backs = await stack(['B3', 'B2', 'B1']);
		const result = await interleave(fronts, backs, true, '', signal);
		expect((await pdfLines(await bytes(result))).flat()).toEqual(['F1', 'B1', 'F2', 'B2', 'F3', 'B3']);
		await expect(checkedPdf(fronts.doc, [...fronts.doc.getPages()].reverse(), 'wrong.pdf', signal)).rejects.toThrow(/did not match/);
	});

	it('requires an unpaired decision and applies it after reversing the backs', async () => {
		const fronts = await stack(['F1', 'F2', 'F3']);
		const backs = await stack(['B1', 'B2']);
		await expect(interleave(fronts, backs, false, '', signal)).rejects.toThrow(/unpaired/);
		const all = await interleave(fronts, backs, false, 'append', signal);
		expect((await pdfLines(await bytes(all))).flat()).toEqual(['F1', 'B1', 'F2', 'B2', 'F3']);
		const pairs = await interleave(backs, fronts, true, 'pairs', signal);
		expect((await pdfLines(await bytes(pairs))).flat()).toEqual(['B1', 'F3', 'B2', 'F2']);
	});
});

describe('PDF markup', () => {
	const highlight: Mark = { kind: 'highlight', page: 1, x: 40, y: 60, width: 75, height: 25 };

	it('leaves signed PDFs check-only but permits a blank signature field', async () => {
		const doc = await PDFDocument.create();
		const field = doc.context.obj({ FT: 'Sig', Subtype: 'Widget', Rect: [0, 0, 40, 20] });
		doc.addPage().node.addAnnot(doc.context.register(field));
		expect((await reviewPdf(await pdfFile(doc), signal)).signed).toBe(false);
		field.set(PDFName.of('V'), doc.context.obj({ ByteRange: [0, 10, 12, 40] }));
		const signed = await reviewPdf(await pdfFile(doc), signal);
		expect(inspectPdf(signed).signed).toBe(true);
		await expect(annotatePdf(signed.file, [highlight], ctx(), signal)).rejects.toThrow(/digitally signed/);
		await expect(interleave(signed, signed, true, '', signal)).rejects.toThrow(/digitally signed/);
		const direct = await PDFDocument.create();
		direct.addPage();
		direct.catalog.set(PDFName.of('AcroForm'), direct.context.obj({ Fields: [{ FT: 'Sig', V: { Type: 'Sig' } }] }));
		expect((await reviewPdf(await pdfFile(direct), signal)).signed).toBe(true);
	});

	it('places all three marks at displayed coordinates on cropped pages at every rotation', async () => {
		const doc = await PDFDocument.create();
		const marks: Mark[] = [];
		for (const angle of [0, 90, 180, 270]) {
			const page = doc.addPage([500, 650]);
			page.setCropBox(18, 36, 432, 554);
			page.setRotation(degrees(angle));
			const num = doc.getPageCount();
			marks.push(
				{ ...highlight, page: num },
				{ kind: 'pen', page: num, points: [{ x: 40, y: 125 }, { x: 120, y: 125 }, { x: 120, y: 150 }] },
				await placeNote(num, { x: 100, y: 200 }, { width: 432, height: 432 }, 'नमस्ते', ctx())
			);
		}
		const original = await pdfFile(doc);
		const before = await bytes(original);
		const copy = await annotatePdf(original, marks, ctx(), signal);
		expect(copy.name).toBe('fiction-annotated.pdf');
		expect(await bytes(original)).toEqual(before);
		expect(await pdfLines(await bytes(copy))).toEqual(Array.from({ length: 4 }, () => ['नमस्ते']));
		const report = inspectPdf(await reviewPdf(copy, signal));
		expect(report.fonts?.some((f) => f.embedded && f.subtype === 'Type0')).toBe(true);
		const task = getDocument({ data: await bytes(copy), useSystemFonts: false });
		try {
			const reopened = await task.promise;
			const factory = reopened.canvasFactory as BaseCanvasFactory;
			for (let i = 1; i <= 4; i++) {
				const page = await reopened.getPage(i);
				expect(page.view).toEqual([18, 36, 450, 590]);
				const viewport = page.getViewport({ scale: 1 });
				const target = factory.create(viewport.width, viewport.height);
				try {
					const context: CanvasRenderingContext2D = target.context;
					await page.render({ canvas: null, canvasContext: context, viewport }).promise;
					const pixel = (x: number, y: number) => [...context.getImageData(x, y, 1, 1).data];
					expect(pixel(70, 70)[2]).toBeLessThan(180);
					expect(pixel(70, 125)[1]).toBeLessThan(60);
					expect(pixel(102, 202)[2]).toBeLessThan(180);
					expect(pixel(60, 200)).toEqual([255, 255, 255, 255]);
				} finally {
					factory.destroy(target);
				}
			}
		} finally {
			await task.destroy();
		}
	});

	it('preserves the original text layer, checks note support and rejects invalid placement', async () => {
		const { file } = await stack(['Original']);
		const copy = await annotatePdf(file, [highlight], ctx(), signal);
		expect(await pdfLines(await bytes(copy))).toEqual([['Original']]);
		await expect(placeNote(1, { x: 0, y: 0 }, { width: 400, height: 300 }, 'Unsupported 🙂', ctx())).rejects.toThrow(/unsupported/);
		await expect(annotatePdf(file, [{ ...highlight, x: 390 }], ctx(), signal)).rejects.toThrow(/outside/);
		const job = new AbortController();
		job.abort();
		await expect(annotatePdf(file, [highlight], ctx(), job.signal)).rejects.toMatchObject({ name: 'AbortError' });
	});
});
