import { PDFDocument, StandardFonts } from '@cantoo/pdf-lib';
import { describe, expect, it } from 'vitest';
import { bytes, ctx, file, pdfLines } from './helpers';
import { run as merge } from '../src/pdf/merge.run';
import { run as pages } from '../src/pdf/pages.run';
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

describe('PDF tools', () => {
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

	it('explains unreadable files', async () => {
		await expect(merge([file('x.pdf', 'application/pdf', 'not a pdf')], {}, ctx())).rejects.toThrow(/Couldn't read/);
	});
});
