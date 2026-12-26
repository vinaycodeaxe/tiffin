import { renderMessage } from '@tiffin/core';
import { PDFDict, PDFDocument, PDFInvalidObject, PDFName, PDFRef, PDFString } from '@cantoo/pdf-lib';
import { strFromU8, strToU8, unzipSync, zipSync, zlibSync } from 'fflate';
import { readFileSync } from 'node:fs';
import * as M from 'mediabunny';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readMetadata } from '../src/lib/exif';
import { inspectBytes, inspectOffice, inspectPdf, photoFindings, scrubOffice, scrubPdf, xmlText } from '../src/lib/scrub';
import { run as compress } from '../src/pdf/compress.run';
import { run as fromImages } from '../src/pdf/from-images.run';
import { run as protect } from '../src/pdf/protect.run';
import { run as scrub } from '../src/security/scrub.run';
import { bytes, ctx, file, insidePdf, jpegWithGps } from './helpers';

const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const PPTX = 'application/vnd.openxmlformats-officedocument.presentationml.presentation';

/** The same details in a JPEG 2000 file, which has them in boxes beside the picture. */
function jp2WithGps(): Uint8Array {
	const box = (type: string, ...parts: (string | ArrayLike<number>)[]) => {
		const body = parts.flatMap((part) => [...(typeof part === 'string' ? strToU8(part) : Array.from(part))]);
		return [0, 0, (body.length + 8) >> 8, (body.length + 8) & 255, ...strToU8(type), ...body];
	};
	const picture = [0xff, 0x4f, 0xff, 0x51, 0, 4, 1, 2, 0xff, 0x90, 0, 10, 0, 0, 0, 0, 0, 0, 0, 1, 0xff, 0x93, 0xff, 0xd9];
	return new Uint8Array([...box('jP  ', [13, 10, 0x87, 10]), ...box('xml ', 'Secret caption'), ...box('uuid', 'JpgTiffExif->JP2', jpegWithGps().subarray(6, 180)), ...box('jp2c', picture)]);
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
			'Metadata in embedded photos': '1 (1 with GPS location)'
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

	it('removes paths, printers and what SharePoint knows, with everything that points at them', () => {
		const link = (id: string, type: string, target: string) => `<Relationship Id="${id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/${type}" Target="${target}"/>`;
		const site = '<Relationship Id="rId2" Type="x/hyperlink" Target="https://example.com" TargetMode="External"/>';
		const document = (parts: Record<string, string>) => zipSync(Object.fromEntries(Object.entries(parts).map(([path, text]) => [path, new Uint8Array(Buffer.from(text, path.endsWith('.bin') ? 'utf16le' : 'utf8'))])));
		const workbook = document({
			'[Content_Types].xml': '<Types><Default Extension="bin" ContentType="x"/><Override PartName="/xl/printerSettings/printerSettings1.bin" ContentType="x"/></Types>',
			'xl/workbook.xml': '<workbook><mc:AlternateContent xmlns:mc="x"><mc:Choice Requires="x15"><x15ac:absPath url="C:\\Users\\priya\\R&amp;D\\" xmlns:x15ac="x"/></mc:Choice></mc:AlternateContent><sheets/></workbook>',
			'xl/worksheets/sheet1.xml': '<worksheet><hyperlink ref="A1" r:id="rId2"/><pageSetup paperSize="9" orientation="landscape" r:id="rId1"/></worksheet>',
			'xl/worksheets/_rels/sheet1.xml.rels': `<Relationships>${link('rId1', 'printerSettings', '../printerSettings/printerSettings1.bin')}${site}</Relationships>`,
			'xl/printerSettings/printerSettings1.bin': '\\\\office\\Floor 2'.padEnd(110, '\0'),
			'customXml/item1.xml': '<p:properties><documentManagement><Shared><Name>Ravi N</Name><Id>7</Id></Shared></documentManagement></p:properties>',
			'customXml/item2.xml': '<LongProperties><LongProp name="Shared"><![CDATA[Asha K &lt;asha@example.com&gt;]]></LongProp></LongProperties>'
		});
		expect(inspectOffice(workbook)).toEqual([
			{ label: 'Custom properties', value: 'Ravi N 7, Asha K <asha@example.com>' },
			{ label: 'File path', value: 'C:\\Users\\priya\\R&D\\' },
			{ label: 'Printer', value: '\\\\office\\Floor 2' }
		]);
		const letter = document({
			'word/document.xml': '<w:document/>',
			'word/settings.xml': '<w:settings><w:attachedTemplate r:id="rId1"/><w:linkStyles/><w:zoom w:percent="100"/></w:settings>',
			'word/_rels/settings.xml.rels': `<Relationships>${link('rId1', 'attachedTemplate', 'file:///C:\\Users\\priya\\Offer.dotx')}</Relationships>`
		});
		expect(inspectOffice(letter)).toEqual([{ label: 'File path', value: 'C:\\Users\\priya\\Offer.dotx' }]);
		const clean = [workbook, letter].map((bytes) => scrubOffice(bytes)).map((bytes) => [inspectOffice(bytes), Object.fromEntries(Object.entries(unzipSync(bytes)).map(([path, data]) => [path, strFromU8(data)]))]);
		expect(clean).toEqual([
			[
				[],
				{
					'[Content_Types].xml': '<Types><Default Extension="bin" ContentType="x"/></Types>',
					'xl/workbook.xml': '<workbook><sheets/></workbook>',
					'xl/worksheets/sheet1.xml': '<worksheet><hyperlink ref="A1" r:id="rId2"/><pageSetup paperSize="9" orientation="landscape"/></worksheet>',
					'xl/worksheets/_rels/sheet1.xml.rels': `<Relationships>${site}</Relationships>`,
					'customXml/item1.xml': '<p:properties><documentManagement></documentManagement></p:properties>',
					'customXml/item2.xml': '<LongProperties></LongProperties>'
				}
			],
			[[], { 'word/document.xml': '<w:document/>', 'word/settings.xml': '<w:settings><w:zoom w:percent="100"/></w:settings>', 'word/_rels/settings.xml.rels': '<Relationships></Relationships>' }]
		]);
		// The sheets of a binary workbook can't be read, and Excel would look for its printer in vain.
		const parts = unzipSync(workbook);
		const binary = zipSync({ ...parts, 'xl/workbook.bin': new Uint8Array(1), 'xl/workbook.xml': new Uint8Array(0) });
		expect(inspectOffice(scrubOffice(binary))).toEqual([{ label: 'Printer', value: '\\\\office\\Floor 2' }]);
		expect(strFromU8(unzipSync(scrubOffice(binary))['xl/worksheets/_rels/sheet1.xml.rels']!)).toBe(strFromU8(parts['xl/worksheets/_rels/sheet1.xml.rels']!));
	});

	it('keeps text on the page that shows a property', () => {
		const shows = (path: string, text: string) => `<w:sdt><w:sdtPr><w:alias w:val="x"/>${path && `<w:dataBinding w:prefixMappings="xmlns:ns0='x/properties'" w:xpath="${path}" w:storeItemID="{x}"/>`}<w:text/></w:sdtPr><w:sdtContent><w:t>${text}</w:t></w:sdtContent></w:sdt>`;
		const page = (link: (path: string) => string) =>
			[
				shows(link('/ns1:coreProperties[1]/ns0:title[1]'), 'Offer'),
				shows(link('/ns0:Properties[1]/ns0:Company[1]'), 'Acme'),
				shows(link('/ns0:properties[1]/documentManagement[1]/ns3:Client[1]'), 'Priya S'),
				// This part of the document stays.
				shows('/ns0:CoverPageProperties[1]/ns0:PublishDate[1]', 'May 2026')
			].join('');
		const clean = unzipSync(scrubOffice(zipSync({ 'word/document.xml': strToU8(page((path) => path)) })));
		expect(strFromU8(clean['word/document.xml']!)).toBe(page(() => ''));
	});

	it('isn’t kept busy by a small file made for that', () => {
		const names = ['Relationship', 'x:absPath', 'mc:AlternateContent', 'pageSetup', 'w:attachedTemplate', 'w:dataBinding', 'documentManagement', 'LongProperties'];
		const endless = '<Relationship ' + 'Type="x/printerSettings" '.repeat(20_000) + '<absPath ' + 'url="x" '.repeat(20_000);
		const text = strToU8(names.map((name) => `<${name} `.repeat(20_000)).join('') + endless);
		const paths = ['xl/workbook.xml', 'xl/worksheets/sheet1.xml', 'word/settings.xml', 'word/_rels/settings.xml.rels', 'customXml/item1.xml'];
		const start = performance.now();
		inspectOffice(scrubOffice(zipSync(Object.fromEntries(paths.map((path) => [path, text])))));
		expect(performance.now() - start).toBeLessThan(5000);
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

	/** A page with a photo, stored in different ways, and a secret in every place that programs leave them. */
	async function telltale(): Promise<Uint8Array> {
		const n = PDFName.of;
		const doc = await PDFDocument.create({ updateMetadata: false });
		const { context } = doc;
		const packet = (text: string) => context.register(context.stream(`<x:xmpmeta>${text}</x:xmpmeta>`, { Type: 'Metadata', Subtype: 'XML' }));
		const photo = { Type: 'XObject', Subtype: 'Image', Width: 8, Height: 8, ColorSpace: 'DeviceGray', BitsPerComponent: 8 };
		const pictures = context.obj({
			A: context.register(context.stream(jpegWithGps(), { ...photo, Filter: 'DCTDecode', Metadata: packet('Secret of a picture') })),
			B: context.register(context.stream(zlibSync(jpegWithGps()), { ...photo, Filter: ['FlateDecode', 'DCTDecode'], DecodeParms: [null, { ColorTransform: 0 }] })),
			// As text, the way some programs do it. The two bytes after its first part aren't allowed, but decoders pass over them.
			C: context.register(context.stream(`${[...jpegWithGps(2)].map((byte) => byte.toString(16).padStart(2, '0')).join('')}>`, { ...photo, Filter: ['AHx', 'DCT'] })),
			D: context.register(context.stream(jp2WithGps(), { ...photo, Filter: 'JPXDecode' }))
		});
		const { node } = doc.addPage([200, 200]);
		node.set(n('Resources'), context.obj({ XObject: pictures, Properties: { MC0: { Metadata: packet('Secret of a layer') } } }));
		node.set(n('PieceInfo'), context.obj({ Studio: { LastModified: PDFString.of('Secret date'), Private: context.register(context.stream('Secret working copy')) } }));
		doc.setAuthor('Priya K');
		context.lookup(context.trailerInfo.Info, PDFDict).set(n('Department'), PDFString.of('Secret department'));
		doc.catalog.set(n('Metadata'), packet('Secret history'));
		context.register(context.obj({ Draft: PDFString.of('Secret draft') }));
		// Names that people chose, which only look like some of these: where links lead to, and the looks of a tick box.
		const { ref } = doc.getPage(0);
		doc.catalog.set(n('Dests'), context.obj({ Metadata: [ref, 'Fit'], LastModified: [ref, 'FitH', 90], PieceInfo: [ref, 'FitV', 9] }));
		const looks = context.obj({ Metadata: context.register(context.stream('0 0 9 9 re f', { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 9, 9] })) });
		node.set(n('Annots'), context.obj([{ Type: 'Annot', Subtype: 'Widget', FT: 'Btn', Rect: [0, 0, 9, 9], AS: 'Metadata', AP: { N: looks } }]));
		return doc.save({ useObjectStreams: false });
	}
	const secrets = (text: string) => [...new Set(text.match(/Secret [a-z ]+|Author/g))];

	it('leaves none of it in the file, and keeps the photos', async () => {
		const bytes = await telltale();
		const all = secrets(await insidePdf(bytes));
		expect(all).toHaveLength(9);
		expect(await inspectPdf(bytes, 'a.pdf')).toContainEqual({ label: 'Metadata in embedded photos', value: '4 (4 with GPS location)' });
		const clean = await scrubPdf(bytes, 'a.pdf');
		const left = await insidePdf(clean);
		expect(left).not.toMatch(/Secret|Author|Acme|Exif/);
		// All three, in the file's bytes and among its objects.
		expect(left.match(/\/DCTDecode/g)).toHaveLength(6);
		expect(left.match(/\/JPXDecode/g)).toHaveLength(2);
		for (const chosen of ['/Metadata [', '/LastModified [', '/PieceInfo [', '0 0 9 9 re f']) expect(left).toContain(chosen);
		expect(left).toContain('/ColorTransform 0');
		expect(await inspectPdf(clean, 'a.pdf')).toEqual([]);

		const source = [file('a.pdf', 'application/pdf', bytes as BlobPart)];
		const [locked] = await protect(source, { password: 'correct horse', strip: true }, ctx());
		expect(await insidePdf(new Uint8Array(await locked!.blob.arrayBuffer()), 'correct horse')).not.toMatch(/Secret|Author|Acme/);
		const [small] = await compress(source, { mode: 'lossless', strip: true }, ctx());
		expect(await insidePdf(new Uint8Array(await small!.blob.arrayBuffer()))).not.toMatch(/Secret|Author|Acme/);
		// Where some of it may be out of reach, the file is refused.
		const sealed = await PDFDocument.load(bytes, { updateMetadata: false });
		sealed.context.assign(PDFRef.of(99), PDFInvalidObject.of(strToU8('<< /Type /ObjStm /Filter /BrotliDecode >> stream')));
		const closed = [file('a.pdf', 'application/pdf', (await sealed.save({ useObjectStreams: false })) as BlobPart)];
		await expect(scrubPdf(new Uint8Array(await closed[0]!.blob.arrayBuffer()), 'a.pdf')).rejects.toThrow(/read/);
		await expect(protect(closed, { password: 'correct horse', strip: true }, ctx())).rejects.toThrow(/read/);
		await expect(compress(closed, { mode: 'lossless', strip: true }, ctx())).rejects.toThrow(/read/);
		// Only what the file no longer uses goes without being asked.
		const [kept] = await compress(source, { mode: 'lossless', strip: false }, ctx());
		expect(secrets(await insidePdf(new Uint8Array(await kept!.blob.arrayBuffer()))).sort()).toEqual(all.filter((text) => text !== 'Secret draft').sort());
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

describe('photos that go into a PDF as they are', () => {
	afterEach(() => vi.unstubAllGlobals());

	it('leave behind where they were taken, and stand upright', async () => {
		vi.stubGlobal('createImageBitmap', async () => ({ width: 8, height: 8, close() {} }));
		vi.stubGlobal('OffscreenCanvas', class {
			getContext = () => ({ drawImage() {} });
		});
		const photo = Buffer.from(jpegWithGps());
		// Taken with the phone upright: Orientation = 6, a quarter turn clockwise.
		const turn = Buffer.from('ffe1002245786966000049492a0008000000010012010300010000000600000000000000', 'hex');
		const turned = Buffer.concat([photo.subarray(0, 2), turn, photo.subarray(2)]);
		const [pdf] = await fromImages([file('a.jpg', 'image/jpeg', photo), file('b.jpg', 'image/jpeg', turned)], { pageSize: 'fit' }, ctx());
		const inside = await insidePdf(await bytes(pdf!));
		expect(inside).toContain('DCTDecode');
		expect(inside).not.toContain('Acme');
		expect(inside).toMatch(/\b6 0 0 6 0 0 cm/);
		expect(inside).toMatch(/\b0 -6 6 0 0 6 cm/);
	});
});

describe('videos in a presentation', () => {
	const clip = new Uint8Array(readFileSync(new URL('../../../apps/web/tests/media/clip.mp4', import.meta.url)));
	const open = (data: Uint8Array) => new M.Input({ source: new M.BufferSource(data.slice()), formats: M.ALL_FORMATS });
	const frames = async (data: Uint8Array) => {
		const list: string[] = [];
		const input = open(data);
		for (const track of [await input.getPrimaryVideoTrack(), await input.getPrimaryAudioTrack()])
			for await (const p of new M.EncodedPacketSink(track!).packets()) list.push(`${p.timestamp} ${Buffer.from(p.data).toString('base64')}`);
		return list;
	};
	const number = (...values: number[]) => {
		const out = Buffer.alloc(values.length * 4);
		values.forEach((value, i) => out.writeUInt32BE(value, i * 4));
		return out;
	};
	const box = (type: string, ...inside: (string | Buffer)[]): Buffer => {
		const body = Buffer.concat(inside.map((part) => (typeof part === 'string' ? Buffer.from(part, 'latin1') : part)));
		return Buffer.concat([number(body.length + 8), Buffer.from(type, 'latin1'), body]);
	};
	const present = (videos: Record<string, Uint8Array>) =>
		zipSync({ 'ppt/presentation.xml': strToU8('<p:presentation/>'), ...Object.fromEntries(Object.entries(videos).map(([name, data]) => [`ppt/media/${name}`, new Uint8Array(data)])) });
	const WITH = 'Metadata in embedded videos';

	it('loses where it was recorded, and stays the same video', async () => {
		const place = '+12.9716+077.5946/';
		const tagged = async (format: M.OutputFormat) => {
			const output = new M.Output({ format, target: new M.BufferTarget() });
			await (await M.Conversion.init({ input: open(clip), output, tags: { raw: { '©xyz': place } }, showWarnings: false })).execute();
			return new Uint8Array(output.target.buffer!);
		};
		// As iPhones write it, for the film and for its picture.
		const iphone = box('meta', 'mdtacom.apple.quicktime.location.ISO6709', place);
		// Version 0, no flags, then when it was made and changed.
		const header = (type: string) => box(type, '\0\0\0\0', 'MADECHNG', 'the rest');
		const tables = (at: number) => box('stbl', box('stsc', number(0, 1, 1, 1, 1)), box('stsz', number(0, 7, 1)), box('stco', number(0, 1, at)));
		const picture = (at: number) => box('mdia', header('mdhd'), box('hdlr', '\0'.repeat(8), 'vide'), box('minf', tables(at)));
		const recording = (at: number) => Buffer.concat([box('ftyp', 'qt  '), box('moov', header('mvhd'), box('trak', header('tkhd'), picture(at), iphone), iphone), box('mdat', 'picture')]);
		const videos: Record<string, Uint8Array> = {
			'media1.mp4': await tagged(new M.Mp4OutputFormat({ fastStart: 'in-memory' })),
			'media2.mov': await tagged(new M.MovOutputFormat()),
			// Its picture is in a box that players would skip, but they find it there.
			'media2b.mp4': Buffer.concat([Buffer.from(clip).subarray(0, Buffer.from(clip).indexOf('mdat')), Buffer.from('free'), Buffer.from(clip).subarray(Buffer.from(clip).indexOf('mdat') + 4), box('free', place)]),
			'media3.mov': recording(recording(0).length - 7)
		};
		const pptx = present(videos);
		expect(inspectOffice(pptx)).toContainEqual({ label: WITH, value: '4 (3 with GPS location)' });
		const clean = scrubOffice(pptx);
		expect(inspectOffice(clean)).toEqual([]);
		const parts = unzipSync(clean);
		for (const [name, before] of Object.entries(videos)) {
			const after = parts[`ppt/media/${name}`]!;
			expect(Buffer.from(after).includes('+12.9716'), name).toBe(false);
			expect(after.length, name).toBe(before.length);
			if (name < 'media3') expect(await frames(after), name).toEqual(await frames(before));
		}
		const phone = Buffer.from(parts['ppt/media/media3.mov']!).toString('latin1');
		expect(phone).toContain('mdatpicture');
		expect(phone.match(/hd\0{12}the rest/g)).toHaveLength(3);
	});

	interface Extra {
		/** What kind of track, what kind of data, and what else describes it. */
		track: [handler: string, entry: string, about?: Buffer];
		before: string;
		after: string;
		/** Where its first data is said to be, instead of where it is. */
		at?: number;
	}
	/** The clip with more tracks. Their data is in front of the picture's and behind it. */
	function recorded(extras: Extra[], more: { film?: (at: number) => Buffer; media?: string; end?: string | Buffer } = {}): Buffer {
		const whole = Buffer.from(clip);
		const film = whole.indexOf('moov') - 4;
		const media = whole.indexOf('mdat') - 4;
		const front = extras.map(({ before }) => before).join('') + (more.media ?? '');
		const track = ({ track: [handler, entry, about = Buffer.alloc(0)], before, after }: Extra, from: number, to: number) =>
			box('trak', box('tkhd', '\0'.repeat(84)), box('mdia', box('mdhd', number(0, 0, 0, 1000, 0, 0)), box('hdlr', '\0'.repeat(8), handler, '\0'.repeat(12), 'Priya S.h264\0'), box('minf',
				box('dinf', box('dref', number(0, 1), box('url ', number(1)))),
				box('stbl', box('stsd', number(0, 1), box(entry, number(0, 1), about)), box('stts', number(0, 1, 2, 1)), box('stsc', number(0, 1, 1, 1, 1)), box('stsz', number(0, 0, 2, before.length, after.length)), box('stco', number(0, 2, from, to)))
			)));
		const size = Buffer.concat([...extras.map((extra) => track(extra, 0, 0)), more.film?.(0) ?? Buffer.alloc(0)]).length;
		// Everything the picture's own tables point at moves by this.
		const moved = size + front.length;
		const index = Buffer.from(whole.subarray(film + 8, media));
		for (let o = index.indexOf('stco'); o >= 0; o = index.indexOf('stco', o + 4))
			for (let i = 0; i < index.readUInt32BE(o + 8); i++) index.writeUInt32BE(index.readUInt32BE(o + 12 + 4 * i) + moved, o + 12 + 4 * i);
		let from = media + 8 + size;
		let to = whole.length + moved;
		const tracks = extras.map((extra) => {
			const made = track(extra, extra.at ?? from, to);
			from += extra.before.length;
			to += extra.after.length;
			return made;
		});
		return Buffer.concat([
			whole.subarray(0, film),
			box('moov', index, ...tracks, more.film?.(from) ?? Buffer.alloc(0)),
			box('mdat', front, whole.subarray(media + 8), extras.map(({ after }) => after).join('')),
			typeof more.end === 'string' ? Buffer.from(more.end, 'latin1') : (more.end ?? Buffer.alloc(0))
		]);
	}
	const gopro: Extra = { track: ['meta', 'gpmd'], before: 'DEVC GPS5 12.9716 77.5946', after: 'DEVC GPS5 12.9717 77.5947' };

	it('loses what action cameras, drones and dashboard cameras record beside the picture', async () => {
		const sized = (type: string, text: string) => box(type, text).toString('latin1');
		const tape = Buffer.concat([Buffer.alloc(18), box('name', '\0\x0d\0\0A001_12261850')]);
		const bought = Buffer.concat([Buffer.alloc(20), box('pinf', box('schi', box('name', 'Priya S')))]);
		const videos: Record<string, Buffer> = {
			'gopro.mp4': recorded([gopro, { track: ['tmcd', 'tmcd', tape], before: 'TIME', after: 'CODE' }, { track: ['soun', 'mp4a', bought], before: 'a song', after: 'goes on' }]),
			// Its track says that its data is where the picture is.
			'wrong.mp4': recorded([{ ...gopro, at: recorded([gopro]).indexOf(clip.slice(-2000, -1900)) }]),
			// Drones that write it as captions, and a person who does.
			'dji.mp4': recorded([
				{ track: ['sbtl', 'tx3g'], before: 'F/2.8, SS 206.14, GPS (12.9716, 77.5946, 16), H 6.00m', after: '[latitude: 12.97160] [longitude: 77.59460]' },
				{ track: ['sbtl', 'tx3g'], before: 'La latitude: 48.8566, dit-elle', after: 'Parliamo dei cittadini' }
			]),
			'autel.mp4': recorded([{ track: ['sbtl', 'tx3g'], before: 'HOME(W: 77.594600, N: 12.971600) 2026-12-20 10:28:07', after: 'GPS(W: 77.594700, N: 12.971700, 916.76m)' }]),
			'insta360.mp4': recorded([], { end: 'GPS5 12.9716 8db42d694ccc418790edff439fe026bf' }),
			'dashcam.mov': recorded([], { media: sized('free', 'GPS 12.9716 77.5946').repeat(2), film: (at) => box('gps ', number(0x101, 1, at, 27)) }),
			// The index of a recording that isn't finished stays amid the picture when it is.
			'apple.mov': recorded([], { media: sized('hoov', sized('mvhd', 'MADE') + sized('meta', 'com.apple.quicktime.location.ISO6709 +12.9716+077.5946/')) })
		};
		const pptx = present(videos);
		expect(inspectOffice(pptx)).toEqual([{ label: WITH, value: '7 (7 with GPS location)' }]);
		const clean = scrubOffice(pptx);
		expect(inspectOffice(clean)).toEqual([]);
		const parts = Object.fromEntries(Object.entries(unzipSync(clean)).map(([path, data]) => [path.slice(path.lastIndexOf('/') + 1), Buffer.from(data)]));
		for (const [name, before] of Object.entries(videos)) {
			const after = parts[name]!;
			expect(after.length, name).toBe(before.length);
			expect(before.toString('latin1'), name).toMatch(/12\.971/);
			expect(after.toString('latin1'), name).not.toMatch(/12\.971|77\.59|TIME|CODE|A001|MADE|Priya/);
			expect(await frames(after), name).toEqual(await frames(clip));
		}
		const tracks = (name: string) => [...parts[name]!.toString('latin1').matchAll(/hdlr\0{4}(?:mhlr|\0{4})(\w{4})/g)].map(([, handler]) => handler);
		expect(tracks('gopro.mp4')).toEqual(['vide', 'soun', 'tmcd', 'soun']);
		for (const text of ['a song', 'goes on']) expect(parts['gopro.mp4']!.includes(text)).toBe(true);
		expect(tracks('dji.mp4')).toEqual(['vide', 'soun', 'sbtl']);
		for (const text of ['La latitude: 48.8566, dit-elle', 'Parliamo dei cittadini']) expect(parts['dji.mp4']!.includes(text)).toBe(true);
	});

	it('stays as it is where cleaning could damage it, and the page says so', async () => {
		const picture = recorded([gopro]);
		const inPicture = (text: string) => {
			const film = Buffer.from(picture);
			film.write(text, film.indexOf(clip.slice(-2000, -1900)), 'latin1');
			return film;
		};
		const fragment = box('moof', box('mfhd', number(0, 1)));
		// Four moments of two sides with two bytes each.
		const sound = (said: number, at = 0): Buffer => {
			const tables = box('stbl', box('stsd', number(0, 1), box('sowt', number(0, 1, 0, 0, 0x20010, 0, 0))), box('stsc', number(0, 1, 1, 4, 1)), box('stsz', number(0, said, 4)), box('stco', number(0, 1, at)));
			const file = Buffer.concat([box('ftyp', 'qt  '), box('moov', box('trak', box('mdia', box('hdlr', '\0'.repeat(8), 'soun'), box('minf', box('smhd', '\0'), tables)))), box('mdat', 'L1R1L2R2L3R3L4R4')]);
			return at ? file : sound(said, file.length - 16);
		};
		// Its index has a longer first piece than the picture has.
		const damaged = (video: Buffer) => Buffer.from(video.toString('latin1').replace(/(stsz\0{8}[^]{4})[^]{4}/, '$1\x7f\xff\xff\xff'), 'latin1');
		const place = `${WITH}: 1 (1 with GPS location)`;
		const unknown = 'Files that can’t be checked';
		const videos: Record<string, [before: Buffer, stays?: string]> = {
			'fragments.mp4': [recorded([gopro], { end: fragment }), place],
			'fragments-with-captions.mp4': [recorded([{ track: ['sbtl', 'tx3g'], before: '', after: '' }], { end: fragment }), unknown],
			'damaged.mp4': [damaged(picture), place],
			// Nothing says what else is in there.
			'unclear.mp4': [damaged(recorded([], { media: '12.9716, 77.5946' })), unknown],
			'moving-picture.avif': [Buffer.concat([clip, box('meta', number(0), box('pitm', number(0)))]), unknown],
			// QuickTime writes 1 instead of 4. Anything else is wrong.
			'sound.mov': [sound(1)],
			'sound-with-wrong-table.mov': [sound(2), unknown],
			// Some camcorders and cars write it into the picture itself.
			'camcorder.mp4': [inPicture('\x17\xee\x8c\x60\xf8\x4d\x11\xd9\x8c\xd6\x08\x00\x20\x0c\x9a\x66MDPM'), `${WITH}: 1`],
			'tesla.mp4': [inPicture('\0\0\0F\x06\x05BBBBi\x08\x01'), place],
			// The same letters by chance.
			'other.mp4': [inPicture('\x99\xf0F\x06\x05BBBBi\x08\x01')]
		};
		for (const [name, [before, stays]] of Object.entries(videos)) {
			const clean = scrubOffice(present({ [name]: before }));
			expect(inspectOffice(clean).map(({ label, value }) => `${label}: ${value}`), name).toEqual(stays === unknown ? [`${unknown}: ${name}`] : stays ? [stays] : []);
			const after = Buffer.from(unzipSync(clean)[`ppt/media/${name}`]!);
			const media = (data: Buffer) => data.subarray(data.indexOf('mdat'));
			if (/camcorder|tesla|other/.test(name)) expect(await frames(after), name).toEqual(await frames(before));
			else expect(media(after).equals(media(before)), name).toBe(true);
		}
	});

	it('is found by its content, and what can’t be checked is named, also next to the result', async () => {
		const author = (name: string) => strToU8(`<cp:coreProperties><dc:creator>${name}</dc:creator></cp:coreProperties>`);
		// Every chart in a presentation has a workbook of its own.
		const chart = zipSync({ '[Content_Types].xml': strToU8('<Types/>'), 'docProps/core.xml': author('Ravi N'), 'xl/workbook.xml': strToU8('<workbook/>'), 'xl/media/image1.jfif': jpegWithGps() });
		const plan = zipSync({ '[Content_Types].xml': strToU8('<Types/>'), 'docProps/core.xml': author('Ravi N'), 'visio/comments.xml': strToU8('Ravi N') });
		const letter = zipSync({ mimetype: [strToU8('application/vnd.oasis.opendocument.text'), { level: 0 }], 'meta.xml': strToU8('Ravi N') });
		const talk = zipSync({
			...unzipSync(present({ 'media1.3g2': recorded([gopro]), 'media2.mp4': Buffer.from('not a video'), ...Object.fromEntries(['wmv', 'mp3', 'avi', 'heic', 'tif'].map((end, i) => [`media${i + 3}.${end}`, strToU8('something else')])), 'image1.emf': strToU8('a drawing') })),
			'docProps/core.xml': author('Priya K'),
			'ppt/embeddings/Microsoft_Excel_Worksheet.xlsx': chart,
			'ppt/embeddings/oleObject1.bin': strToU8('an old document'),
			'ppt/embeddings/plan.vsdx': plan,
			'ppt/embeddings/letter.odt': letter
		});
		const about = (bytes: Uint8Array) => Object.fromEntries(inspectOffice(bytes).map(({ label, value }) => [`${label}: ${value}`, 1]));
		expect(Object.keys(about(talk))).toEqual(['Author: Priya K', 'Author: Ravi N', 'Metadata in embedded photos: 1 (1 with GPS location)', `${WITH}: 1 (1 with GPS location)`, 'Files that can’t be checked: media2.mp4, media3.wmv, media4.mp3, media5.avi, media6.heic +4']);
		const logs: string[] = [];
		const [out] = await scrub([file('talk.pptx', PPTX, talk as BlobPart)], {}, ctx(logs));
		const clean = await bytes(out!);
		expect(Object.keys(about(clean))).toEqual(['Files that can’t be checked: media2.mp4, media3.wmv, media4.mp3, media5.avi, media6.heic +4']);
		const embedded = (name: string) => unzipSync(clean)[`ppt/embeddings/${name}`]!;
		expect(Buffer.from(embedded('letter.odt')).equals(Buffer.from(letter))).toBe(true);
		expect(strFromU8(unzipSync(embedded('plan.vsdx'))['docProps/core.xml']!)).not.toContain('Ravi');
		const inside = unzipSync(embedded('Microsoft_Excel_Worksheet.xlsx'));
		expect(strFromU8(inside['docProps/core.xml']!)).not.toContain('Ravi');
		expect(readMetadata(inside['xl/media/image1.jfif']!).gps).toBeUndefined();
		const stays = 'talk.pptx: still contains Files that can’t be checked';
		expect(logs).toEqual(['talk.pptx: removed author, metadata in embedded photos, metadata in embedded videos', stays]);
		expect(renderMessage(out!.note!)).toBe(stays);
	});
});
