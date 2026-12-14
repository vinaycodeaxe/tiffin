import { PDFDocument, PDFName, PDFString } from '@cantoo/pdf-lib';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { readMetadata } from '../src/lib/exif';
import { inspectBytes, inspectOffice, inspectPdf, photoFindings, scrubOffice, scrubPdf, xmlText } from '../src/lib/scrub';
import { run as scrub } from '../src/security/scrub.run';
import { ctx, file } from './helpers';

const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

/** A tiny JPEG whose EXIF holds a camera make, orientation and GPS position. */
function jpegWithGps(): Uint8Array {
	const t = new Uint8Array(168);
	const v = new DataView(t.buffer);
	t.set([0x49, 0x49], 0);
	v.setUint16(2, 42, true);
	v.setUint32(4, 8, true);
	v.setUint16(8, 2, true);
	const entry = (o: number, tag: number, type: number, count: number, value: number) => {
		v.setUint16(o, tag, true);
		v.setUint16(o + 2, type, true);
		v.setUint32(o + 4, count, true);
		v.setUint32(o + 8, value, true);
	};
	entry(10, 0x010f, 2, 4, 0);
	t.set([0x41, 0x63, 0x6d, 0x65], 18);
	entry(22, 0x8825, 4, 1, 40);
	v.setUint32(34, 0, true);
	v.setUint16(40, 4, true);
	entry(42, 1, 2, 2, 0);
	t[50] = 0x4e;
	entry(54, 2, 5, 3, 100);
	entry(66, 3, 2, 2, 0);
	t[74] = 0x45;
	entry(78, 4, 5, 3, 124);
	v.setUint32(90, 0, true);
	[18, 31, 0].forEach((n, i) => (v.setUint32(100 + i * 8, n, true), v.setUint32(104 + i * 8, 1, true)));
	[73, 51, 0].forEach((n, i) => (v.setUint32(124 + i * 8, n, true), v.setUint32(128 + i * 8, 1, true)));
	const body = new Uint8Array([0x45, 0x78, 0x69, 0x66, 0, 0, ...t]);
	const len = body.length + 2;
	return new Uint8Array([0xff, 0xd8, 0xff, 0xe1, len >> 8, len & 255, ...body, 0xff, 0xc0, 0, 11, 8, 0, 8, 0, 8, 1, 1, 0x11, 0, 0xff, 0xda, 0, 2, 1, 2, 0xff, 0xd9]);
}

function makeDocx(): Uint8Array {
	const files: Record<string, Uint8Array> = {
		'[Content_Types].xml': strToU8(
			'<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/><Default Extension="jpeg" ContentType="image/jpeg"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/><Override PartName="/docProps/custom.xml" ContentType="application/vnd.openxmlformats-officedocument.custom-properties+xml"/></Types>'
		),
		'_rels/.rels': strToU8(
			'<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/custom-properties" Target="docProps/custom.xml"/><Relationship Id="rId4" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/thumbnail" Target="docProps/thumbnail.jpeg"/></Relationships>'
		),
		'docProps/core.xml': strToU8(
			'<?xml version="1.0"?><cp:coreProperties xmlns:cp="x" xmlns:dc="y" xmlns:dcterms="z"><dc:title>Q3 plan</dc:title><dc:creator>Priya K</dc:creator><cp:lastModifiedBy>Ravi &amp; Co</cp:lastModifiedBy><cp:revision>7</cp:revision><dcterms:created>2025-01-02T03:04:05Z</dcterms:created></cp:coreProperties>'
		),
		'docProps/app.xml': strToU8('<?xml version="1.0"?><Properties><Template>Normal.dotm</Template><TotalTime>42</TotalTime><Application>Microsoft Office Word</Application><Company>Acme Pvt Ltd</Company><Manager/></Properties>'),
		'docProps/custom.xml': strToU8('<?xml version="1.0"?><Properties><property fmtid="{x}" pid="2" name="ClientId"><vt:lpwstr>C-1</vt:lpwstr></property></Properties>'),
		'docProps/thumbnail.jpeg': new Uint8Array([0xff, 0xd8, 0xff, 0xd9]),
		'word/document.xml': strToU8(
			'<w:document><w:body><w:p w:rsidR="00A1B2C3" w:rsidRDefault="00D4E5F6"><w:ins w:id="1" w:author="Ravi &amp; Co" w:date="2025-01-03T00:00:00Z"><w:r><w:t>Hello</w:t></w:r></w:ins></w:p></w:body></w:document>'
		),
		'word/comments.xml': strToU8('<w:comments><w:comment w:id="0" w:author="Priya K" w:date="2025-01-04T00:00:00Z" w:initials="PK"><w:p><w:r><w:t>Check</w:t></w:r></w:p></w:comment></w:comments>'),
		'word/settings.xml': strToU8('<w:settings><w:rsids><w:rsidRoot w:val="00A1B2C3"/><w:rsid w:val="00A1B2C3"/><w:rsid w:val="00D4E5F6"/></w:rsids></w:settings>'),
		'word/media/image1.jpeg': jpegWithGps()
	};
	return zipSync(files);
}

describe('office metadata', () => {
	it('finds properties, authors, rsids, thumbnails and photo GPS', () => {
		const found = Object.fromEntries(inspectOffice(makeDocx()).map((f) => [f.label, f.value]));
		expect(found).toMatchObject({
			Author: 'Priya K',
			'Last edited by': 'Ravi & Co',
			Title: 'Q3 plan',
			'Revision number': '7',
			Created: '2025-01-02T03:04:05Z',
			Company: 'Acme Pvt Ltd',
			Template: 'Normal.dotm',
			'Total editing time': '42 min',
			'Custom properties': 'ClientId',
			'Editing-session IDs (rsid)': '2 recorded',
			Thumbnail: 'Preview image of the first page',
			'Embedded photos with metadata': '1 (1 with GPS location)'
		});
		expect(found['Comment & tracked-change authors']!.split(', ').sort()).toEqual(['Priya K', 'Ravi & Co']);
		expect(found.Manager).toBeUndefined();
	});

	it('scrubs everything personal and keeps the document intact', () => {
		const clean = scrubOffice(makeDocx());
		expect(inspectOffice(clean)).toEqual([]);
		const parts = unzipSync(clean);
		const text = (p: string) => strFromU8(parts[p]!);
		expect(parts['docProps/custom.xml']).toBeUndefined();
		expect(parts['docProps/thumbnail.jpeg']).toBeUndefined();
		expect(text('_rels/.rels')).toContain('word/document.xml');
		expect(text('_rels/.rels')).not.toMatch(/custom\.xml|thumbnail/);
		expect(text('[Content_Types].xml')).not.toContain('custom.xml');
		expect(text('[Content_Types].xml')).toContain('/word/document.xml');
		expect(text('docProps/app.xml')).toContain('<Application>Microsoft Office Word</Application>');
		expect(text('word/document.xml')).toBe('<w:document><w:body><w:p><w:ins w:id="1" w:author="Author"><w:r><w:t>Hello</w:t></w:r></w:ins></w:p></w:body></w:document>');
		expect(text('word/comments.xml')).toContain('w:author="Author"');
		expect(text('word/comments.xml')).toContain('w:initials="A"');
		expect(text('word/settings.xml')).toBe('<w:settings></w:settings>');
		expect(readMetadata(parts['word/media/image1.jpeg']!).gps).toBeUndefined();
	});

	it('decodes XML text and rejects non-Office zips', () => {
		expect(xmlText('A &amp; B &#x1F371; &lt;x&gt;')).toBe('A & B 🍱 <x>');
		expect(() => inspectOffice(new Uint8Array([1, 2, 3]))).toThrow(/Office document/);
	});
});

describe('pdf metadata', () => {
	async function makePdf(): Promise<Uint8Array> {
		const doc = await PDFDocument.create();
		const page = doc.addPage([200, 200]);
		doc.setTitle('Salary review');
		doc.setAuthor('Priya K');
		doc.setCreator('Writer 7');
		const note = doc.context.register(doc.context.obj({ Type: 'Annot', Subtype: 'Text', Rect: [10, 10, 30, 30], T: PDFString.of('Ravi'), Contents: PDFString.of('Fix this') }));
		page.node.set(PDFName.of('Annots'), doc.context.obj([note]));
		doc.catalog.set(PDFName.of('Metadata'), doc.context.register(doc.context.stream('<x:xmpmeta/>', { Type: 'Metadata', Subtype: 'XML' })));
		return doc.save();
	}

	it('reports and removes the Info dictionary, XMP and comment authors', async () => {
		const bytes = await makePdf();
		const labels = (await inspectPdf(bytes, 'a.pdf')).map((f) => `${f.label}: ${f.value.split(' (')[0]}`);
		expect(labels).toEqual(expect.arrayContaining(['Title: Salary review', 'Author: Priya K', 'Made with: Writer 7', 'Comment authors: Ravi']));
		expect(labels.some((l) => l.startsWith('XMP metadata'))).toBe(true);
		const clean = await scrubPdf(bytes, 'a.pdf');
		expect(await inspectPdf(clean, 'a.pdf')).toEqual([]);
		const doc = await PDFDocument.load(clean);
		expect(doc.getPageCount()).toBe(1);
		expect(doc.getAuthor()).toBeUndefined();
	});
});

describe('scrub tool', () => {
	it('cleans photos and reports what it removed', async () => {
		expect(photoFindings(readMetadata(jpegWithGps())).map((f) => f.label)).toEqual(['GPS location', 'Camera']);
		const logs: string[] = [];
		const [out] = await scrub([file('trip.jpg', 'image/jpeg', jpegWithGps() as BlobPart)], { keepColor: true }, ctx(logs));
		expect(out!.name).toBe('trip.jpg');
		expect(await inspectBytes(new Uint8Array(await out!.blob.arrayBuffer()), 'image/jpeg', 'trip.jpg')).toEqual([]);
		expect(logs[0]).toBe('trip.jpg: removed gps location, camera');
		const [doc] = await scrub([file('plan.docx', DOCX, makeDocx() as BlobPart)], {}, ctx());
		expect(await inspectBytes(new Uint8Array(await doc!.blob.arrayBuffer()), DOCX, 'plan.docx')).toEqual([]);
		await expect(scrub([file('x.txt', 'text/plain', 'hi')], {}, ctx())).rejects.toThrow(/isn’t a PDF/);
	});
});
