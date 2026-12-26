import { PDFDocument, PDFName, PDFString, StandardFonts, type PDFRef } from '@cantoo/pdf-lib';
import { CancelledError, renderMessage, ToolError } from '@tiffin/core';
import { describe, expect, it } from 'vitest';
import { findPii } from '../src/lib/pii';
import { findPagePii } from '../src/lib/textmap';
import { readMetadata, stripJpeg, stripJpeg2000, stripMetadata } from '../src/lib/exif';
import { decodeYunet, nms, thresholdFor } from '../src/lib/faces';
import { flatten, inferValue, jsonToRows, parseDelimited, rowsToDelimited, tableToObjects } from '../src/lib/table';
import { safeCell } from '../src/lib/formula-guard';
import { imageSizeFromHeader } from '../src/lib/imagesize';
import { caseHeader } from '../src/data/csv-clean.run';
import { toSrt, toVtt } from '../src/media/transcribe.run';
import { safeEntryName } from '../src/archive/unzip.run';
import { explained } from '../src/lib/util';

describe('unforeseen errors', () => {
	const seen = (error: unknown) => explained(() => Promise.reject(error), 'Couldn’t read this file.', 'Save it again and retry.').catch((e: unknown) => e);
	it('replaces messages for developers, and only those', async () => {
		const plain = await seen(new TypeError("Cannot read properties of undefined (reading 'x')"));
		expect(plain).toBeInstanceOf(ToolError);
		expect(renderMessage((plain as ToolError).description)).toBe('Couldn’t read this file. Save it again and retry.');
		for (const known of [new ToolError('Too many pages.'), new CancelledError(), new TypeError('Failed to fetch dynamically imported module: /x.js')]) expect(await seen(known)).toBe(known);
	});
});

/** What the redaction tool finds on the first page. */
async function piiIn(doc: PDFDocument, options: Parameters<typeof findPagePii>[2]) {
	const { getDocument, OPS } = await import('pdfjs-dist/legacy/build/pdf.mjs');
	const task = getDocument({ data: await doc.save(), verbosity: 0 });
	const found = await findPagePii(await task.promise, 1, options, OPS);
	await task.destroy();
	return found;
}

describe('findPii', () => {
	const text = 'Mail ana@example.com or call +91 98765 43210. Card 4111 1111 1111 1111, PAN ABCDE1234F, Aadhaar 2345 6789 0123, SSN 123-45-6789. Date 2024-01-31. Ref 1234567812345678';
	it('finds emails, phones and ID numbers', () => {
		const kinds = findPii(text, { emails: true, phones: true, ids: true }).map((m) => `${m.kind}:${m.text}`);
		expect(kinds).toContain('email:ana@example.com');
		expect(kinds).toContain('phone:+91 98765 43210');
		expect(kinds).toContain('card:4111 1111 1111 1111');
		expect(kinds).toContain('pan:ABCDE1234F');
		expect(kinds).toContain('aadhaar:2345 6789 0123');
		expect(kinds).toContain('ssn:123-45-6789');
		expect(kinds.some((k) => k.includes('2024-01-31'))).toBe(false);
		// Fails the Luhn check, so it is not a card.
		expect(kinds.some((k) => k === 'card:1234567812345678')).toBe(false);
	});
	const phones = (source: string) => findPii(source, { phones: true }).map((m) => m.text);
	it.each([
		// India
		'9876543210', '98765 43210', '98765-43210', '098765 43210', '+919876543210', '+91 98765 43210', '+91-98765-43210', '(+91) 98765 43210', '0091 98765 43210', '080 2345 6789', '(080) 2345-6789', '080.23456789',
		'+91 (0)80 2345 6789', '९८७६५ ४३२१०', '௯௮௭௬௫௪௩௨௧௦', '1800 123 4567',
		// United States
		'4155550132', '415-555-0132', '(415) 555-0132', '415.555.0132', '+1 415 555 0132', '+1 (415) 555‑0132', '1-800-555-0132', '555-0132',
		// United Kingdom
		'02079460958', '020 7946 0958', '(020) 7946 0958', '+44 20 7946 0958', '+44 (0)20 7946 0958', '07700 900123', '+447700900123'
	])('finds the phone number %s', (number) => {
		for (const [before, after] of [['', ''], ['Call ', ' today.'], ['Ph:', ','], ['Asha', '\n560001 Bengaluru'], ['Tel-', '; '], ['wa.me/', '/']] as const) expect(phones(before + number + after), before + number + after).toEqual([number]);
	});
	it.each([
		['98765 43210 98765 43211', ['98765 43210', '98765 43211']], ['+91 98765 43210 +44 20 7946 0958', ['+91 98765 43210', '+44 20 7946 0958']], ['9876543210/9876543211', ['9876543210', '9876543211']],
		['98765 43210\n080 2345 6789', ['98765 43210', '080 2345 6789']], ['98765 43210 560001', ['98765 43210']], ['RAVI-9876543210', ['9876543210']], ['For orders 98765 43210', ['98765 43210']], ['9876543210@ybl', ['9876543210']]
	])('finds each number in %j', (source, found) => {
		expect(phones(source)).toEqual(found);
	});
	it.each([
		// Dates and times
		'2024-01-31', '31-01-2024', '31.01.2024', '31-01-2024 14:30', '20231225', '20231225 143000', '2019-2024', '10.30-11.30', '2024-01-31T09:00:00',
		// Orders, invoices and other codes
		'Order no. 4021177345', 'Order #4021177345', 'order id: 114-3941689-8772232', '114-3941689-8772232', 'INV-2023001234', 'Invoice number 2023001234', 'PNR 2412345678', 'IMG_20231225143000', 'SKU 12345678',
		'DE89 3704 0044 0532 0130 00', '123e4567-e89b-12d3-a456-426614174000', '5f8d0d55b54764421b7156c9', '1234 5678 1234 5678', '1234567890123456789',
		// Amounts, places and addresses
		'Rs 1500000', '₹ 2500000.50', '$1234567.89', '12.9715987, 77.5945627', '192.168.100.200', '560001', '3.14159265'
	])('takes nothing in %j for a phone number', (source) => {
		expect(phones(source)).toEqual([]);
	});
	it('respects switches and custom words', () => {
		expect(findPii(text, { emails: true })).toHaveLength(1);
		expect(findPii('Project Falcon and falcon', { words: ['falcon'] }).map((m) => m.text)).toEqual(['Falcon', 'falcon']);
		expect(findPii(text, {})).toEqual([]);
	});

	it('finds it in a PDF’s answers, comments and links too, but no numbers in web addresses', async () => {
		const doc = await PDFDocument.create();
		const { context } = doc;
		const note = (Rect: number[], more: Record<string, unknown>) => context.obj({ Type: 'Annot', Rect, ...more } as never);
		const link = (url: string) => ({ Subtype: 'Link', A: { S: 'URI', URI: PDFString.of(url) } });
		const page = doc.addPage([300, 300]);
		page.drawText('Write to desk@example.com', { x: 20, y: 250, size: 12 });
		page.node.set(
			PDFName.of('Annots'),
			context.obj([
				note([10, 10, 110, 30], { Subtype: 'Widget', FT: 'Tx', T: PDFString.of('to'), V: PDFString.of('asha@example.com') }),
				note([10, 40, 30, 60], { Subtype: 'Text', T: PDFString.of('Ravi'), Contents: PDFString.of('Call +91 98765 43210') }),
				note([10, 70, 90, 80], link('mailto:ravi@example.com')),
				note([10, 90, 90, 99], link('https://example.com/orders/9876543210'))
			])
		);
		const found = await piiIn(doc, { emails: true, phones: true, ids: true });
		expect(found.map(({ text }) => text).sort()).toEqual(['+91 98765 43210', 'asha@example.com', 'desk@example.com', 'ravi@example.com']);
		expect(found.find(({ text }) => text === 'asha@example.com')).toMatchObject({ page: 1, x: 10, y: 10, w: 100, h: 20, kind: 'email' });
	});

	it('finds it in what a stamp or a signature shows, however its words are put together', async () => {
		const doc = await PDFDocument.create();
		const { context } = doc;
		const { ref } = await doc.embedFont(StandardFonts.Helvetica);
		const look = (content: string, Resources: object = { Font: { F: ref } }) => context.register(context.stream(content, { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 200, 60], Resources } as never));
		const stamp = (y: number, N: PDFRef, more: object = {}) => context.obj({ Type: 'Annot', Subtype: 'Stamp', Rect: [10, y, 210, y + 60], AP: { N }, ...more } as never);
		const text = (words: string) => look(`BT /F 12 Tf 14 TL 5 40 Td ${words} ET`);
		doc.addPage([400, 700]).node.set(
			PDFName.of('Annots'),
			context.obj([
				// Pieces of a word, a word space as a gap, another line, and letters that are each put in their place.
				stamp(10, text('[(Ash) 20 (a) -300 (Rao)] TJ T* (+91 98765) Tj ( 43210) Tj')),
				stamp(100, text('(P) Tj 8.2 0 Td (r) Tj 4.2 0 Td (i) Tj 2.8 0 Td (y) Tj 6 0 Td (a) Tj 11 0 Td (K) Tj')),
				// In a form in the form, hidden, and a comment that also shows what it says.
				stamp(200, look('q 0.5 0 0 0.5 0 0 cm /X Do Q', { XObject: { X: text('(mail asha@) Tj (example.com) Tj') } }), { F: 2 }),
				stamp(300, text('(desk@example.com) Tj'), { Subtype: 'FreeText', DA: PDFString.of('/F 12 Tf'), Contents: PDFString.of('desk@example.com') }),
				stamp(400, text('(Approved) Tj')),
				// Spread out to fill a line, with the space in the first piece or the next.
				stamp(500, text('(Asha ) Tj 45 0 Td (Rao and) Tj 60 0 Td ( Priya) Tj 45 0 Td (K) Tj'))
			])
		);
		const found = await piiIn(doc, { emails: true, phones: true, words: ['Asha Rao', 'Priya K'] });
		expect(found.map(({ text, y }) => [y, text])).toEqual([[10, 'Asha Rao'], [10, '+91 98765 43210'], [100, 'Priya K'], [200, 'asha@example.com'], [300, 'desk@example.com'], [500, 'Asha Rao'], [500, 'Priya K']]);
		expect(found[0]).toMatchObject({ page: 1, x: 10, w: 200, h: 60 });
	});
});

// --- tiny synthetic images -------------------------------------------------
const u8 = (...parts: (number[] | Uint8Array | string)[]) =>
	new Uint8Array(parts.flatMap((p) => (typeof p === 'string' ? [...p].map((c) => c.charCodeAt(0)) : [...p])));

function tiffWithGpsAndOrientation(): Uint8Array {
	// IFD0: Make, Orientation=6, GPS pointer; GPS IFD: lat N 10°30'0", lon E 20°0'0".
	const b = new Uint8Array(200);
	const v = new DataView(b.buffer);
	b.set(u8('II'), 0);
	v.setUint16(2, 42, true);
	v.setUint32(4, 8, true);
	v.setUint16(8, 3, true);
	const entry = (o: number, tag: number, type: number, count: number, value: number) => {
		v.setUint16(o, tag, true);
		v.setUint16(o + 2, type, true);
		v.setUint32(o + 4, count, true);
		v.setUint32(o + 8, value, true);
	};
	entry(10, 0x010f, 2, 4, 0); // Make "Acme" inline
	b.set(u8('Acme'), 18);
	entry(22, 0x0112, 3, 1, 6);
	entry(34, 0x8825, 4, 1, 60);
	v.setUint32(46, 0, true);
	// GPS IFD at 60 with 4 entries
	v.setUint16(60, 4, true);
	entry(62, 1, 2, 2, 0);
	b.set(u8('N'), 70);
	entry(74, 2, 5, 3, 120);
	entry(86, 3, 2, 2, 0);
	b.set(u8('E'), 94);
	entry(98, 4, 5, 3, 144);
	v.setUint32(110, 0, true);
	const rationals = (o: number, vals: number[]) => vals.forEach((n, i) => (v.setUint32(o + i * 8, n, true), v.setUint32(o + i * 8 + 4, 1, true)));
	rationals(120, [10, 30, 0]);
	rationals(144, [20, 0, 0]);
	return b.subarray(0, 168);
}

function jpegWithExif(): Uint8Array {
	const tiff = tiffWithGpsAndOrientation();
	const app1Body = u8('Exif', [0, 0], tiff);
	const len = app1Body.length + 2;
	const sof = [0xff, 0xc0, 0, 11, 8, 0, 16, 0, 32, 1, 1, 0x11, 0];
	return u8([0xff, 0xd8], [0xff, 0xe0, 0, 16], 'JFIF', [0, 1, 1, 0, 0, 1, 0, 1, 0, 0], [0xff, 0xe1, len >> 8, len & 0xff], app1Body, [0xff, 0xfe, 0, 6], 'hey!', sof, [0xff, 0xda, 0, 2, 1, 2, 3, 0xff, 0xd9]);
}

describe('photo metadata', () => {
	it('reads EXIF camera, GPS and orientation', () => {
		const info = readMetadata(jpegWithExif());
		expect(info.camera).toBe('Acme');
		expect(info.orientation).toBe(6);
		expect(info.gps?.lat).toBeCloseTo(10.5);
		expect(info.gps?.lon).toBeCloseTo(20);
		expect(info.comments).toBe(1);
	});

	it('strips JPEG metadata but keeps orientation and image data', () => {
		const src = jpegWithExif();
		const clean = stripMetadata(src)!;
		const info = readMetadata(clean);
		expect(info.gps).toBeUndefined();
		expect(info.camera).toBeUndefined();
		expect(info.comments).toBe(0);
		expect(info.orientation).toBe(6);
		// Scan data copied byte-for-byte.
		expect([...clean.subarray(-9)]).toEqual([...src.subarray(-9)]);
		expect(imageSizeFromHeader(clean)).toEqual({ width: 32, height: 16 });
	});

	it('reads a header with stray bytes as decoders do, and refuses one that never gets to its picture', () => {
		const photo = jpegWithExif();
		// After the JFIF part, which is 20 bytes in.
		const odd = u8(photo.subarray(0, 20), [0, 0, 0xff], photo.subarray(20));
		expect(readMetadata(odd)).toEqual(readMetadata(photo));
		expect(stripMetadata(odd)).toEqual(stripMetadata(photo));
		// In a PDF, which way up it goes comes from the page.
		expect(readMetadata(stripJpeg(odd, true, false)).orientation).toBeUndefined();
		expect(() => stripMetadata(u8([0xff, 0xd8, 0xff, 0xe1, 0xff, 0xff], photo.subarray(20)))).toThrow('Corrupt JPEG');
	});

	it('ends a JPEG where its picture ends, without the comments between its scans', () => {
		const photo = jpegWithExif();
		const scan = u8([0xff, 0xc4, 0, 3, 9], [0xff, 0xda, 0, 2, 7, 0xff, 0x00, 0xff, 0xd0, 8, 0xff, 0xd9]);
		// A second scan, then what a phone adds: another picture with its own location, and a video.
		const src = u8(photo.subarray(0, -2), [0xff, 0xfe, 0, 6], 'Ana!', scan, photo, 'ftypmp42 +10.5000+020.0000/');
		expect(readMetadata(src).after).toBe(photo.length + 27);
		const clean = stripMetadata(src)!;
		expect(new TextDecoder('latin1').decode(clean)).not.toMatch(/Acme|Ana!|ftyp/);
		expect(readMetadata(u8(clean, new Uint8Array(512))).after).toBe(0);
		expect([...clean.subarray(-scan.length - 7)]).toEqual([...photo.subarray(-9, -2), ...scan]);
		// A picture cut short keeps everything it has, but not the next picture.
		expect([...stripMetadata(photo.subarray(0, -2))!.subarray(-7)]).toEqual([...photo.subarray(-9, -2)]);
		expect([...stripMetadata(u8(photo.subarray(0, -2), photo))!.subarray(-7)]).toEqual([...photo.subarray(-9, -2)]);
	});

	it('strips the boxes and comments of a JPEG 2000 picture, and nothing it needs', () => {
		const box = (type: string, ...parts: (number[] | Uint8Array | string)[]) => {
			const body = u8(...parts);
			return u8([0, 0, (body.length + 8) >> 8, (body.length + 8) & 255], type, body);
		};
		const picture = (comment = '') => u8([0xff, 0x4f, 0xff, 0x51, 0, 4, 1, 2], comment && [0xff, 0x64, 0, comment.length + 4, 0, 1], comment, [0xff, 0x52, 0, 3, 5], [0xff, 0x90, 0, 10, 0, 0, 0, 0, 0, 0, 0, 1, 0xff, 0x93, 0xff, 0x64, 7, 0xff, 0xd9]);
		const start = [box('jP  ', [13, 10, 0x87, 10]), box('ftyp', 'jp2 ', [0, 0, 0, 0], 'jp2 '), box('jp2h', box('colr', [1, 0, 0, 0, 0, 0, 16]))];
		const file = u8(...start, box('xml ', '<note>Ana</note>'), box('jp2c', picture('Ana was here')), box('uuid', 'JpgTiffExif->JP2', tiffWithGpsAndOrientation()), box('asoc', box('lbl ', 'Home')));
		expect(readMetadata(file)).toMatchObject({ camera: 'Acme', gps: { lat: 10.5, lon: 20 }, xmp: true, comments: 1 });
		const clean = u8(...start, box('jp2c', picture()));
		expect(stripJpeg2000(file)).toEqual(clean);
		expect(readMetadata(clean)).toEqual(readMetadata(u8()));
		// PDFs can have the data without the file around it. In a file, the last box can be open or cut short.
		expect(stripJpeg2000(picture('Ana was here'))).toEqual(picture());
		expect(stripJpeg2000(u8(...start, [0, 0, 0, 0], 'jp2c', picture('Ana')))).toEqual(clean);
		expect(stripJpeg2000(u8(...start, [0, 0, 9, 9], 'jp2c', picture('Ana')))).toEqual(clean);
		for (const damaged of [u8(...start, [0, 0, 9, 9], 'xml ', picture()), picture().subarray(0, 8)]) expect(() => stripJpeg2000(damaged)).toThrow('Corrupt');
		// The picture still shows when what comes after it is damaged, so that goes too, and is mentioned.
		for (const rest of [u8([0, 0, 9, 9], 'xml ', '<exif>+10.5'), u8([0, 0, 0, 1], 'uuid'), u8('stray data'), new Uint8Array(12)]) {
			expect(stripJpeg2000(u8(clean, rest))).toEqual(clean);
			expect(readMetadata(u8(clean, rest)).after).toBe(rest[4] ? rest.length : 0);
		}
		// Some programs count without the 8 bytes before the picture. Readers don't mind, so nothing of it may go.
		const uncounted = u8(...start, [0, 0, 0, picture('Ana').length], 'jp2c', picture('Ana'));
		for (const rest of ['', box('xml ', '<note>Ana</note>'), 'stray data', [0, 0, 9, 9]]) expect(stripJpeg2000(u8(uncounted, rest))).toEqual(clean);
		expect(stripJpeg2000(u8(...start, [0, 0, 0, picture('Ana').length + 6], 'jp2c', picture('Ana')))).toEqual(clean);
	});

	it('strips PNG text chunks', () => {
		const chunk = (type: string, data: Uint8Array) => {
			const len = [0, 0, 0, data.length];
			return u8(len, type, data, [0, 0, 0, 0]);
		};
		const ihdr = new Uint8Array(13);
		new DataView(ihdr.buffer).setUint32(0, 5);
		new DataView(ihdr.buffer).setUint32(4, 7);
		const png = u8([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], chunk('IHDR', ihdr), chunk('tEXt', u8('Author', [0], 'Ana')), chunk('IDAT', u8([1, 2, 3])), chunk('IEND', new Uint8Array()));
		expect(readMetadata(png).textChunks).toEqual(['Author']);
		const clean = stripMetadata(png)!;
		expect(readMetadata(clean).textChunks).toEqual([]);
		expect(imageSizeFromHeader(clean)).toEqual({ width: 5, height: 7 });
	});

	it('strips WebP EXIF chunks and fixes the header', () => {
		const exif = tiffWithGpsAndOrientation();
		const vp8x = u8('VP8X', [10, 0, 0, 0], [0x08, 0, 0, 0, 9, 0, 0, 4, 0, 0]);
		const exifChunk = u8('EXIF', [exif.length, 0, 0, 0], exif);
		const img = u8('VP8L', [4, 0, 0, 0], [1, 2, 3, 4]);
		const body = u8('WEBP', vp8x, exifChunk, img, u8('Note', [4, 0, 0, 0], 'Ana!'));
		const webp = u8('RIFF', [body.length & 255, (body.length >> 8) & 255, 0, 0], body);
		expect(readMetadata(webp).gps).toBeDefined();
		const clean = stripMetadata(webp)!;
		expect(readMetadata(clean).gps).toBeUndefined();
		expect(clean[20]! & 0x08).toBe(0);
		expect(new TextDecoder('latin1').decode(clean)).not.toContain('Ana!');
		expect(new DataView(clean.buffer).getUint32(4, true)).toBe(clean.length - 8);
	});
});

describe('YuNet decoding', () => {
	it('decodes a confident cell into a face box and suppresses overlaps', () => {
		const n8 = 80 * 80;
		const cls = new Float32Array(n8);
		const obj = new Float32Array(n8);
		const bbox = new Float32Array(n8 * 4);
		const i = 10 * 80 + 20; // row 10, col 20
		cls[i] = 0.9;
		obj[i] = 0.9;
		bbox.set([0.5, 0.5, Math.log(4), Math.log(5)], i * 4);
		cls[i + 1] = 0.8;
		obj[i + 1] = 0.8;
		bbox.set([-0.5, 0.5, Math.log(4), Math.log(5)], (i + 1) * 4);
		const empty = (n: number, k: number) => ({ data: new Float32Array(n * k) });
		const boxes = decodeYunet(
			{ cls_8: { data: cls }, obj_8: { data: obj }, bbox_8: { data: bbox }, cls_16: empty(1600, 1), obj_16: empty(1600, 1), bbox_16: empty(1600, 4), cls_32: empty(400, 1), obj_32: empty(400, 1), bbox_32: empty(400, 4) },
			640,
			640,
			0.5
		);
		expect(boxes).toHaveLength(1);
		expect(boxes[0]!.x).toBeCloseTo((20.5 - 2) * 8);
		expect(boxes[0]!.w).toBeCloseTo(32);
		expect(boxes[0]!.h).toBeCloseTo(40);
		expect(nms([{ x: 0, y: 0, w: 10, h: 10, score: 0.5 }, { x: 50, y: 50, w: 10, h: 10, score: 0.9 }], 0.3)).toHaveLength(2);
		expect(thresholdFor(95)).toBeLessThan(thresholdFor(20));
	});
});

describe('tables', () => {
	it('parses CSV, infers types and keeps leading-zero codes', () => {
		const t = parseDelimited('id,zip,ok,name\n1,02134,true,"Ann, B"\n2,9,false,Bo\n');
		expect(t.headers).toEqual(['id', 'zip', 'ok', 'name']);
		expect(tableToObjects(t, true)).toEqual([
			{ id: 1, zip: '02134', ok: true, name: 'Ann, B' },
			{ id: 2, zip: 9, ok: false, name: 'Bo' }
		]);
		expect(inferValue('')).toBeNull();
		expect(inferValue('12345678901234567890')).toBe('12345678901234567890');
	});
	it('flattens nested JSON and neutralises formulas', () => {
		expect(flatten({ a: { b: 1, c: [1, 2] }, d: [{ e: 1 }] })).toEqual({ 'a.b': 1, 'a.c': '1; 2', 'd.0.e': 1 });
		expect(jsonToRows({ items: [{ a: 1 }, { a: 2 }] })).toEqual([{ a: 1 }, { a: 2 }]);
		expect(safeCell('=HYPERLINK("x")')).toBe(`'=HYPERLINK("x")`);
		expect(safeCell('-42')).toBe('-42');
		expect(rowsToDelimited([{ a: 1, b: '=1+1' }], ',', true)).toBe("a,b\n1,'=1+1\n");
	});
	it('guards what a spreadsheet could run or add up, but not numbers or phone numbers with spaces', () => {
		for (const plain of ['-1e-7', '+5', '-1,234.50', '-12,34,567.89', '-1.234,50', '-₹500', '+12.5 %', '-', '+919876543210', '+91 98765 43210', '+91 98765-43210', '+44 (0)20 7946 0018', '+1 (202) 555-0143', '+91-(0)80-2222 3333']) expect(safeCell(plain)).toBe(plain);
		for (const sum of ['+91-98765-43210', '+91-9876543210', '+1-202-555-0143', '+(91)-98765-43210', '+91 - 98765 - 43210', '+ 91-98765 ', '+(91)', '-98765-43210']) expect(safeCell(sum)).toBe(`'${sum}`);
		// Digits alone can name whole rows (1:1), and E7 is a cell, not an exponent, unless a digit comes before it.
		for (const risky of ['+A1', '+1:1', '-5-E7', '-1 E7', '+SUM(1)', '@SUM(1)', "+1+cmd|' /C calc'!A0", '+91 98765 x5', '-1-2', '\t=1']) expect(safeCell(risky)).toBe(`'${risky}`);
	});
	it('normalises header case', () => {
		expect(caseHeader('First Name', 'snake')).toBe('first_name');
		expect(caseHeader('orderID total', 'camel')).toBe('orderIdTotal');
	});
});

describe('subtitles', () => {
	const segs = [{ start: 0, end: 2.5, text: ' Hello ' }, { start: 3661.25, end: 3662, text: 'Bye' }];
	it('formats SRT and VTT', () => {
		expect(toSrt(segs)).toBe('1\n00:00:00,000 --> 00:00:02,500\nHello\n\n2\n01:01:01,250 --> 01:01:02,000\nBye\n');
		expect(toVtt(segs).startsWith('WEBVTT\n\n00:00:00.000 --> 00:00:02.500\nHello\n')).toBe(true);
	});
});

describe('archive safety', () => {
	it('removes traversal from entry names', () => {
		expect(safeEntryName('../../etc/passwd')).toBe('etc/passwd');
		expect(safeEntryName('/abs\\win\\file.txt')).toBe('abs/win/file.txt');
		expect(safeEntryName('ok/./a.txt')).toBe('ok/a.txt');
	});
});
