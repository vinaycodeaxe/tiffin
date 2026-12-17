import { degrees, PDFDocument, PDFName } from '@cantoo/pdf-lib';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import type { BaseCanvasFactory } from 'pdfjs-dist/types/src/display/canvas_factory';
import { describe, expect, it } from 'vitest';
import { annotatePdf, placeNote, type Mark } from '../src/lib/pdf-annotations';
import { interleave } from '../src/lib/pdf-duplex';
import { imageObjects, readImage, exportImages } from '../src/lib/pdf-images';
import { layoutPdf, type PaperOptions } from '../src/lib/pdf-paper';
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

	describe('one-page print layouts', () => {
		const fit: PaperOptions = { paper: 'Letter', margin: 10, binding: 12, side: 'mirror' };
		it('fits each rotated crop in order, keeps selectable text and alternates binding without clipping', async () => {
			const doc = await PDFDocument.create();
			for (const [i, angle] of [0, 90, 180, 270].entries()) {
				const p = doc.addPage([490, 624]);
				p.setCropBox(20, 32, 400, 530);
				p.setRotation(degrees(angle));
				p.drawText(`Edge${i}`, { size: 8, x: 21, y: 37 });
			}
			const source = await pdfFile(doc);
			const { copy, sheets } = await layoutPdf(source, fit, signal);
			const data = await bytes(copy);
			expect((await PDFDocument.load(data)).getPages().map((p) => p.getSize())).toEqual([
				{ width: 612, height: 792 }, { width: 792, height: 612 },
				{ width: 612, height: 792 }, { width: 792, height: 612 }
			]);
			expect(await pdfLines(data)).toEqual([['Edge0'], ['Edge1'], ['Edge2'], ['Edge3']]);
			expect(sheets.map((s) => s.left)).toEqual([true, false, true, false]);
			const exact = await layoutPdf(source, { ...fit, paper: 'original', margin: 0, binding: 0 }, signal);
			expect(exact.sheets[1]).toMatchObject({ sourceWidth: 530, sourceHeight: 400, width: 530, height: 400, scale: 1 });
			const task = getDocument({ data: data.slice(), useSystemFonts: false });
			try {
				const reopened = await task.promise;
				for (let page = 1; page <= 4; page++) {
					const text = await (await reopened.getPage(page)).getTextContent();
					const mark = text.items[0]!;
					if (!('transform' in mark)) throw new Error('Missing printed text');
					const { width, height } = sheets[page - 1]!;
					const x = mark.transform[4];
					const y = mark.transform[5];
					expect(x).toBeGreaterThan((page % 2 ? 22 : 10) * 72 / 25.4);
					expect(width - x).toBeGreaterThan((page % 2 ? 10 : 22) * 72 / 25.4);
					expect(Math.min(y, height - y)).toBeGreaterThan(10 * 72 / 25.4);
				}
			} finally {
				await task.destroy();
			}
		});

		it('fails closed on impossible margins, signature markers and cancellation', async () => {
			const doc = await PDFDocument.create();
			doc.addPage([80, 80]);
			const file = await pdfFile(doc);
			await expect(layoutPdf(file, { ...fit, paper: 'original' }, signal)).rejects.toThrow(/printable area/);
			await expect(layoutPdf(file, { ...fit, binding: NaN }, signal)).rejects.toThrow(/margin/);
			await expect(layoutPdf(file, fit, AbortSignal.abort())).rejects.toMatchObject({ name: 'AbortError' });
			doc.context.register(doc.context.obj({ Type: 'Sig', ByteRange: [0, 1, 3, 8] }));
			await expect(layoutPdf(await pdfFile(doc), fit, signal)).rejects.toThrow(/signed/);
		});
	});

	describe('embedded image resources', () => {
		it('returns one stream for shared references and decodes exact RGB samples including PNG prediction', async () => {
			const doc = await PDFDocument.create();
			const pic = doc.context.flateStream(new Uint8Array([1, 10, 20, 30, 15, 15, 15]), {
				Type: 'XObject', Subtype: 'Image', Width: 2, Height: 1, BitsPerComponent: 8, ColorSpace: 'DeviceRGB',
				DecodeParms: { Predictor: 15, Columns: 2, Colors: 3 }
			});
			const ref = doc.context.register(pic);
			const form = doc.context.register(doc.context.stream('', { Type: 'XObject', Subtype: 'Form', Resources: { XObject: { nested: ref } } }));
			doc.addPage().node.set(PDFName.of('Resources'), doc.context.obj({ XObject: { a: ref, b: ref } }));
			doc.addPage().node.set(PDFName.of('Resources'), doc.context.obj({ XObject: { form } }));
			const { images } = imageObjects(await reviewPdf(await pdfFile(doc), signal));
			expect(images.size).toBe(1);
			const [stream, info] = [...images][0]!;
			expect(info).toMatchObject({ width: 2, height: 1, pages: [1, 2] });
			const result = await readImage(stream, info, signal);
			expect(result.samples).toEqual(new Uint8Array([10, 20, 30, 25, 35, 45]));
		});

		it('counts unsupported or inconsistent stream objects rather than rendering a page in their place', async () => {
			const doc = await PDFDocument.create();
			const fields = { Type: 'XObject', Subtype: 'Image', Width: 1, Height: 1, BitsPerComponent: 8, ColorSpace: 'DeviceGray' };
			const a = doc.context.register(doc.context.flateStream(new Uint8Array([1, 2]), fields));
			const b = doc.context.register(doc.context.stream('x', { ...fields, ColorSpace: 'DeviceCMYK' }));
			const c = doc.context.register(doc.context.stream('x', { ...fields, Width: 10000 }));
			doc.addPage().node.set(PDFName.of('Resources'), doc.context.obj({ XObject: { a, b, c } }));
			const pdf = await reviewPdf(await pdfFile(doc), signal);
			const report = await exportImages(pdf, 100, signal);
			expect(report).toMatchObject({ count: 3, bytes: 0, files: [] });
			expect(report.warnings).toEqual([expect.stringContaining('exceeds'), expect.stringContaining('8-bit'), expect.stringContaining('megapixels')]);
			await expect(exportImages(pdf, 0, signal)).rejects.toThrow(/output limit/);
		});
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
