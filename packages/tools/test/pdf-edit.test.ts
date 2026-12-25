import { degrees, PDFDocument, PDFName } from '@cantoo/pdf-lib';
import { ToolError } from '@tiffin/core';
import { describe, expect, it } from 'vitest';
import { applyEdits, displayToPdf, readForm, visiblePage, type PageGeometry } from '../src/lib/pdf-edit';
import { ctx, pdfLines } from './helpers';

// 1×1 opaque PNG.
const PNG = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0));

async function formPdf(): Promise<Uint8Array> {
	const doc = await PDFDocument.create();
	const page = doc.addPage([400, 600]);
	const form = doc.getForm();
	form.createTextField('name').addToPage(page, { x: 50, y: 500, width: 200, height: 24 });
	form.createCheckBox('agree').addToPage(page, { x: 50, y: 450, width: 16, height: 16 });
	const dd = form.createDropdown('city');
	dd.addOptions(['Pune', 'Delhi']);
	dd.addToPage(page, { x: 50, y: 400, width: 120, height: 24 });
	doc.addPage([400, 600]).setRotation(degrees(90));
	return doc.save();
}

/** A form in Hindi: its dropdown offers Hindi city names. */
async function hindiFormPdf(): Promise<Uint8Array> {
	const doc = await PDFDocument.create();
	const page = doc.addPage([400, 600]);
	const form = doc.getForm();
	form.createTextField('name').addToPage(page, { x: 50, y: 500, width: 200, height: 24 });
	const dd = form.createDropdown('city');
	dd.addOptions(['पुणे', 'दिल्ली']);
	dd.addToPage(page, { x: 50, y: 400, width: 120, height: 24 });
	return doc.save({ updateFieldAppearances: false });
}

describe('display → PDF mapping', () => {
	const g = (rotation: PageGeometry['rotation']): PageGeometry => ({ x: 10, y: 20, width: 400, height: 600, rotation });

	it('maps the displayed top-left corner for every rotation', () => {
		expect(displayToPdf(g(0), 0, 0)).toEqual({ x: 10, y: 620 });
		expect(displayToPdf(g(90), 0, 0)).toEqual({ x: 10, y: 20 });
		expect(displayToPdf(g(180), 0, 0)).toEqual({ x: 410, y: 20 });
		expect(displayToPdf(g(270), 0, 0)).toEqual({ x: 410, y: 620 });
	});

	it('maps the displayed bottom-right corner for rotated pages', () => {
		// 90°: displayed 600 wide × 400 tall.
		expect(displayToPdf(g(90), 600, 400)).toEqual({ x: 410, y: 620 });
		expect(displayToPdf(g(270), 600, 400)).toEqual({ x: 10, y: 20 });
	});
});

it('explains a page whose size can’t be read', async () => {
	const doc = await PDFDocument.create();
	const page = doc.addPage();
	page.node.set(PDFName.of('MediaBox'), doc.context.obj([0, 0, 'Wide', []]));
	expect(() => visiblePage(page, 2)).toThrow(ToolError);
	expect(() => visiblePage(page, 2)).toThrow('Page 3 has an invalid printable area');
});

describe('applyEdits', () => {
	it('reads and fills form fields, then flattens', async () => {
		const src = await formPdf();
		const fields = readForm(await PDFDocument.load(src));
		expect(fields.map((f) => [f.name, f.kind])).toEqual([
			['name', 'text'],
			['agree', 'check'],
			['city', 'select']
		]);
		const filled = await applyEdits(src, 'form.pdf', { items: [], values: { name: 'Priya K', agree: true, city: 'Pune' } });
		const after = readForm(await PDFDocument.load(filled));
		expect(after.find((f) => f.name === 'name')?.value).toBe('Priya K');
		expect(after.find((f) => f.name === 'agree')?.value).toBe(true);
		expect(after.find((f) => f.name === 'city')?.value).toBe('Pune');

		const flat = await applyEdits(src, 'form.pdf', { items: [], values: { name: 'Priya K' }, flatten: true });
		expect(readForm(await PDFDocument.load(flat))).toEqual([]);
	});

	it('stamps text, checks and signatures on normal and rotated pages', async () => {
		const out = await applyEdits(await formPdf(), 'form.pdf', {
			items: [
				{ page: 1, kind: 'text', x: 50, y: 60, w: 120, h: 17, text: 'Signed 14 Mar 2025', size: 12, color: '#1d3fbf' },
				{ page: 1, kind: 'check', x: 50, y: 100, w: 14, h: 14, size: 14 },
				{ page: 2, kind: 'image', x: 40, y: 300, w: 150, h: 50, png: PNG },
				{ page: 9, kind: 'text', x: 0, y: 0, w: 10, h: 10, text: 'ignored' }
			]
		});
		const doc = await PDFDocument.load(out);
		expect(doc.getPageCount()).toBe(2);
		expect(doc.getPage(1).getRotation().angle).toBe(90);
		expect(out.length).toBeGreaterThan(1000);
	});

	it('explains characters the standard font cannot write when it can’t load Tiffin’s fonts', async () => {
		await expect(applyEdits(await formPdf(), 'form.pdf', { items: [{ page: 1, kind: 'text', x: 0, y: 0, w: 50, h: 20, text: 'नमस्ते' }] })).rejects.toThrow(/can’t write “नमस्ते”/);
	});

	it('writes India’s scripts in typed text and form answers, flattened or not', { timeout: 60_000 }, async () => {
		const src = await hindiFormPdf();
		const assets = ctx();
		const items = [{ page: 1, kind: 'text' as const, x: 50, y: 60, w: 200, h: 17, text: 'हस्ताक्षर: प्रिया क्षत्रिय', size: 12 }];
		const values = { name: 'தமிழ்ச்செல்வி கொடு', city: 'पुणे' };
		const filled = await applyEdits(src, 'form.pdf', { items, values, assets });
		const fields = readForm(await PDFDocument.load(filled));
		expect(fields.find((f) => f.name === 'name')?.value).toBe(values.name);
		expect(fields.find((f) => f.name === 'city')?.value).toBe(values.city);
		// The fields' appearances (what readers show, and what flattening keeps) carry the shaped text.
		const flat = await applyEdits(src, 'form.pdf', { items, values, assets, flatten: true });
		expect(readForm(await PDFDocument.load(flat))).toEqual([]);
		// (pdf.js runs text in flattened fields on from the text before it, whatever the script.)
		const text = (await pdfLines(flat))[0]!.join('\n');
		for (const t of [items[0]!.text, values.name, values.city]) expect(text).toContain(t);
	});

	it('refuses characters none of Tiffin’s fonts have', async () => {
		await expect(applyEdits(await formPdf(), 'form.pdf', { assets: ctx(), items: [{ page: 1, kind: 'text', x: 0, y: 0, w: 50, h: 20, text: 'OK 👍' }] })).rejects.toThrow(/can’t write “👍”/);
	});
});
