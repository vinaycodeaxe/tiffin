import { strFromU8, strToU8, unzipSync, zipSync, zlibSync } from 'fflate';
import PptxGenJS from 'pptxgenjs';
import { beforeAll, describe, expect, it } from 'vitest';
import { jpegSegments, orientationSegment, readMetadata } from '../src/lib/exif';
import { crc32, findPictures, joinDuplicates, listOffice, openOffice, packOffice, partKind, setPicture } from '../src/lib/office-package';
import { isOpaque, isPhoto, shrink } from '../src/lib/pixels';
import { run } from '../src/office/compress.run';
import { loadCodecs } from './codecs';
import { bytes, ctx, file } from './helpers';
import { makeDocx, makeXlsx } from './office-fixtures';

const PPTX = 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
const TYPES = '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/></Types>';
const rels = (...links: [string, string, string?][]) => `<Relationships>${links.map(([id, target, more = '']) => `<Relationship Id="${id}" Type="t" Target="${target}"${more}/>`).join('')}</Relationships>`;
const pack = (parts: Record<string, string | Uint8Array>) => zipSync(Object.fromEntries(Object.entries({ '[Content_Types].xml': TYPES, ...parts }).map(([k, v]) => [k, typeof v === 'string' ? strToU8(v) : v])));
const slide = (fill: string) => `<p:sld><p:pic><p:blipFill>${fill}</p:blipFill></p:pic></p:sld>`;
const message = (work: () => unknown) => {
	try {
		work();
	} catch (e) {
		return (e as Error).message;
	}
	return '';
};

describe('Office packages', () => {
	it('opens a file with every part as it was, and packs it no larger', async () => {
		const docx = await makeDocx(['Title', 'Some text']);
		const office = openOffice(docx, 'a.docx');
		const out = unzipSync(packOffice(office));
		expect(Object.keys(out)).toEqual([...office.parts.keys()]);
		for (const [name, data] of Object.entries(unzipSync(docx))) expect(out[name], name).toEqual(data);
		expect(packOffice(office).length).toBeLessThanOrEqual(docx.length);
	});

	it.each([
		['password-protected', () => new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, ...new Uint8Array(300), ...[...'EncryptedPackage'].flatMap((c) => [c.charCodeAt(0), 0])])],
		['older Office file', () => new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, ...new Uint8Array(300)])],
		['digitally signed', () => pack({ 'word/document.xml': '<w/>', '_xmlsignatures/origin.sigs': 'x' })],
		['digitally signed', () => pack({ 'word/document.xml': '<w/>', '_rels/.rels': rels(['a', 'other/origin.sigs']).replace('Type="t"', 'Type="http://schemas.openxmlformats.org/package/2006/relationships/digital-signature/origin"') })],
		['can’t be read', () => new Uint8Array(0)],
		['can’t be read', () => strToU8('This is only text')],
		['can’t be read', () => zipSync({ 'readme.txt': strToU8('a ZIP') })],
		['can’t be read', () => pack({ 'word/document.xml': '<w/>' }).slice(0, -30)]
	])('refuses files that are %s', (reason, make) => {
		expect(message(() => openOffice(make(), 'a.docx'))).toContain(reason);
	});

	it('refuses a damaged file rather than hiding the damage behind a new checksum', () => {
		const good = zipSync({ '[Content_Types].xml': strToU8(TYPES), 'xl/workbook.xml': strToU8('<total>1234567</total>') }, { level: 0 });
		expect(openOffice(good, 'a.xlsx').parts.size).toBe(2);
		const at = strFromU8(good, true).indexOf('1234567');
		good[at] = '9'.charCodeAt(0);
		expect(message(() => openOffice(good, 'a.xlsx'))).toContain('can’t be read');
	});

	it('opens spreadsheets whose sizes are written the way large files need', async () => {
		const { ZipWriter, Uint8ArrayWriter, TextReader } = await import('@zip.js/zip.js/lib/zip-core-native.js');
		const writer = new ZipWriter(new Uint8ArrayWriter(), { zip64: true, useWebWorkers: false });
		await writer.add('[Content_Types].xml', new TextReader(TYPES));
		await writer.add('xl/workbook.xml', new TextReader('<workbook/>'.repeat(50)));
		const zip = await writer.close();
		expect(listOffice(zip, 'export.xlsx').map((e) => e.size)).toEqual([TYPES.length, 550]);
		expect(strFromU8(openOffice(zip, 'export.xlsx').parts.get('xl/workbook.xml')!)).toBe('<workbook/>'.repeat(50));
	});

	it('refuses a file that would unpack to more than 1 GB', () => {
		const zip = pack({ 'word/document.xml': '<w/>' });
		const at = strFromU8(zip, true).lastIndexOf('PK\u0001\u0002');
		zip.set([0xff, 0xff, 0xff, 0x7f], at + 24);
		expect(message(() => listOffice(zip, 'a.docx'))).toContain('1 GB');
	});

	it('finds pictures, however they’re linked, and how they’re used', () => {
		const png = new Uint8Array(20);
		const office = openOffice(
			pack({
				'ppt/slides/slide1.xml':
					slide('<a:blip r:embed="r1"/><a:srcRect l="25000" r="25000" t="-10000"/><a:stretch/>') + slide('<a:blip r:embed="r2"/><a:tile sx="50000"/>') + slide('<a:blip r:embed="r3"><a:clrChange/></a:blip>'),
				'ppt/slides/_rels/slide1.xml.rels': rels(['r1', '../media/one.png'], ['r2', '/ppt/media/tile.png'], ['r3', '../media/my%20logo.png'], ['r4', 'https://example.org/x.png', ' TargetMode="External"'], ['r5', '../media/clip.gif']),
				'ppt/slides/slide2.xml': slide('<a:blip r:embed="r1"/><a:stretch/>'),
				'ppt/slides/_rels/slide2.xml.rels': rels(['r1', '../media/one.png']),
				'xl/worksheets/sheet1.xml': '<worksheet><picture r:id="r1"/></worksheet>',
				'xl/worksheets/_rels/sheet1.xml.rels': rels(['r1', '../media/back.png']),
				'word/header1.xml': '<v:shape><v:imagedata r:id="r1" o:title="x"/></v:shape>',
				'word/_rels/header1.xml.rels': rels(['r1', 'media/head.png']),
				'ppt/media/one.png': png, 'ppt/media/tile.png': png, 'ppt/media/my logo.png': png, 'ppt/media/clip.gif': png, 'xl/media/back.png': png, 'word/media/head.png': png, 'ppt/media/unused.png': png
			}),
			'a.pptx'
		);
		expect(Object.fromEntries(findPictures(office))).toEqual({
			'ppt/media/one.png': { exact: false, shown: 0.5 },
			'ppt/media/tile.png': { exact: true, shown: 1 },
			'ppt/media/my logo.png': { exact: true, shown: 1 },
			'xl/media/back.png': { exact: true, shown: 1 },
			'word/media/head.png': { exact: false, shown: 1 }
		});
	});

	it('renames a picture everywhere when its format changes', () => {
		const office = openOffice(
			pack({
				'[Content_Types].xml': TYPES.replace('</Types>', '<Override PartName="/ppt/media/image1.png" ContentType="image/png"/></Types>'),
				'ppt/slides/slide1.xml': slide('<a:blip r:embed="r1"/>'),
				'ppt/slides/_rels/slide1.xml.rels': rels(['r1', '../media/image1.png'], ['r2', '../media/image2.png']),
				'ppt/slides/_rels/slide2.xml.rels': rels(['r9', '/ppt/media/image1.png']),
				'ppt/media/image1.png': new Uint8Array([1]), 'ppt/media/image1.jpeg': new Uint8Array([2]), 'ppt/media/image2.png': new Uint8Array([3])
			}),
			'a.pptx'
		);
		expect(setPicture(office, 'ppt/media/image1.png', new Uint8Array([9]), 'jpeg')).toBe('ppt/media/image1-2.jpeg');
		const text = (name: string) => strFromU8(office.parts.get(name)!);
		expect(text('ppt/slides/_rels/slide1.xml.rels')).toBe(rels(['r1', '../media/image1-2.jpeg'], ['r2', '../media/image2.png']));
		expect(text('ppt/slides/_rels/slide2.xml.rels')).toBe(rels(['r9', '/ppt/media/image1-2.jpeg']));
		expect(text('[Content_Types].xml')).toContain('<Default Extension="jpeg" ContentType="image/jpeg"/>');
		expect(text('[Content_Types].xml')).not.toContain('image1.png');
		expect([...office.parts.keys()].slice(-3)).toEqual(['ppt/media/image1-2.jpeg', 'ppt/media/image1.jpeg', 'ppt/media/image2.png']);
	});

	it('renames a picture whose name has an apostrophe', () => {
		const link = rels(['r1', "../media/Ravi's%20photo.png"]);
		for (const quoted of [link, link.replace(/Target="([^"]*)"/, (_, target: string) => `Target='${target.replace("'", '&apos;')}'`)]) {
			const office = openOffice(pack({ 'ppt/slides/slide1.xml': slide('<a:blip r:embed="r1"/>'), 'ppt/slides/_rels/slide1.xml.rels': quoted, "ppt/media/Ravi's photo.png": 'x' }), 'a.pptx');
			setPicture(office, "ppt/media/Ravi's photo.png", new Uint8Array(9), 'jpeg');
			expect([...findPictures(office).keys()], quoted).toEqual(["ppt/media/Ravi's photo.jpeg"]);
		}
	});

	it('stores a repeated picture once', () => {
		const picture = new Uint8Array(50).fill(7);
		const office = openOffice(
			pack({
				'word/document.xml': slide('<a:blip r:embed="r1"/>') + slide('<a:blip r:embed="r2"/><a:srcRect r="50000"/>') + slide('<a:blip r:embed="r3"/>'),
				'word/_rels/document.xml.rels': rels(['r1', 'media/a.png'], ['r2', 'media/b.png'], ['r3', 'media/c.png']),
				'word/media/a.png': picture, 'word/media/b.png': picture.slice(), 'word/media/c.png': new Uint8Array(50).fill(8)
			}),
			'a.docx'
		);
		const pictures = findPictures(office);
		expect(joinDuplicates(office, pictures)).toBe(1);
		expect(Object.fromEntries(pictures)).toEqual({ 'word/media/a.png': { exact: false, shown: 0.5 }, 'word/media/c.png': { exact: false, shown: 1 } });
		expect(strFromU8(office.parts.get('word/_rels/document.xml.rels')!)).toBe(rels(['r1', 'media/a.png'], ['r2', 'media/a.png'], ['r3', 'media/c.png']));
		expect(office.parts.has('word/media/b.png')).toBe(false);
	});

	it('knows what takes the space', () => {
		expect(['ppt/media/a.JPG', 'ppt/media/b.mp4', 'word/media/c.emf', 'xl/embeddings/d.xlsx', 'word/fonts/e.odttf', 'xl/sharedStrings.xml'].map(partKind)).toEqual(['pictures', 'media', 'drawings', 'files', 'fonts', 'content']);
	});
});

describe('pixels', () => {
	it('averages the pixels each new one covers, and leaves out what’s transparent', () => {
		const image = { width: 3, height: 2, data: new Uint8ClampedArray([0, 0, 0, 255, 100, 0, 0, 255, 200, 0, 0, 255, 0, 0, 0, 255, 100, 0, 0, 255, 200, 0, 0, 255]) };
		expect([...shrink(image, 1, 1).data]).toEqual([100, 0, 0, 255]);
		const edge = { width: 2, height: 1, data: new Uint8ClampedArray([255, 0, 0, 255, 0, 255, 0, 0]) };
		expect([...shrink(edge, 1, 1).data]).toEqual([255, 0, 0, 128]);
		expect(isOpaque(edge)).toBe(false);
	});
});

// Encoding pictures takes a while on a busy machine.
describe('Compress Office files', { timeout: 90_000 }, () => {
	let encode: (typeof import('@jsquash/jpeg/encode.js'))['default'];
	let decode: (typeof import('@jsquash/jpeg/decode.js'))['default'];
	let png: typeof import('@jsquash/png');
	beforeAll(async () => {
		await loadCodecs();
		encode = (await import('@jsquash/jpeg/encode.js')).default;
		decode = (await import('@jsquash/jpeg/decode.js')).default;
		png = await import('@jsquash/png');
	}, 60_000);

	/** Grainy, with many colours, like a photo. */
	function photo(width: number, height: number, alpha = 255) {
		const image = new ImageData(width, height);
		let seed = 11;
		for (let i = 0; i < width * height; i++) {
			seed = (seed * 48271) % 2147483647;
			const [x, y, grain] = [i % width, Math.floor(i / width), (seed / 2147483647 - 0.5) * 24];
			image.data.set([(x / width) * 220 + grain + 15, (y / height) * 200 + grain + 25, 128 + 90 * Math.sin(x / 40 + y / 70) + grain, x < 4 ? alpha : 255], i * 4);
		}
		return image;
	}
	const segments = (jpeg: Uint8Array) => jpegSegments(jpeg).segments.map((s) => s.marker);
	const PROFILE = new Uint8Array(300).map((_, i) => i % 251);
	const ICC = new Uint8Array([0xff, 0xe2, 0x01, 0x3c, ...strToU8('ICC_PROFILE'), 0, 1, 1, ...PROFILE]);
	const camera = async (width: number, height: number) => {
		const jpeg = new Uint8Array(await encode(photo(width, height), { quality: 95 }));
		return new Uint8Array([...jpeg.subarray(0, 2), ...orientationSegment(6), ...ICC, ...jpeg.subarray(2)]);
	};
	const withProfile = (data: Uint8Array) => {
		const body = new Uint8Array([...strToU8('iCCP'), ...strToU8('Display P3'), 0, 0, ...zlibSync(PROFILE)]);
		const [length, sum] = [body.length - 4, crc32(body)];
		return new Uint8Array([...data.subarray(0, 33), length >> 24, length >> 16, length >> 8, length, ...body, sum >>> 24, sum >>> 16, sum >>> 8, sum, ...data.subarray(33)]);
	};

	async function deck(pictures: { data: Uint8Array; type: string }[]) {
		const pptx = new PptxGenJS();
		for (const { data, type } of pictures) {
			const slide = pptx.addSlide();
			slide.addText('Quarterly plan & notes', { x: 0.5, y: 0.2, w: 8, h: 0.6 });
			slide.addImage({ data: `image/${type};base64,${Buffer.from(data).toString('base64')}`, x: 1, y: 1, w: 4, h: 3 });
		}
		return new Uint8Array((await pptx.write({ outputType: 'arraybuffer' })) as ArrayBuffer);
	}
	const compress = async (data: Uint8Array, params = {}, name = 'plan.pptx') => {
		const logs: string[] = [];
		const input = file(name, PPTX, data as BlobPart);
		const [out] = await run([input], { level: 'balanced', photos: true, ...params }, ctx(logs));
		return { input, out: out!, data: await bytes(out!), logs };
	};
	const media = (data: Uint8Array) => Object.entries(unzipSync(data)).filter(([n]) => n.startsWith('ppt/media/image'));

	it('makes camera photos smaller, the same way up and in the same colours, and touches nothing else', async () => {
		const before = await deck([{ data: await camera(2400, 1600), type: 'jpeg' }]);
		const { data, out, logs } = await compress(before);
		expect(out).toMatchObject({ name: 'plan-compressed.pptx', type: PPTX });
		expect(data.length).toBeLessThan(before.length / 2);
		expect(logs).toEqual(['plan.pptx: 1 of 1 picture(s) made smaller, 0 duplicate(s) stored once.']);
		const [[name, jpeg]] = media(data) as [[string, Uint8Array]];
		expect(name).toMatch(/\.jpeg$/);
		const image = await decode(jpeg.slice().buffer);
		expect([image.width, image.height]).toEqual([1920, 1280]);
		expect(readMetadata(jpeg).orientation).toBe(6);
		expect(segments(jpeg).filter((m) => m === 0xe2)).toHaveLength(1);
		const [old, now] = [unzipSync(before), unzipSync(data)];
		for (const part of Object.keys(old)) if (part !== name) expect(now[part], part).toEqual(old[part]);
		// Once is enough.
		const again = await compress(data);
		expect(again.out).toBe(again.input);
		expect(again.logs[0]).toBe('“plan.pptx” can’t get any smaller, so it’s unchanged.');
	});

	it('saves photos stored as PNG as JPG with their profile, and keeps transparency, drawings and profiles in PNG', async () => {
		const solid = withProfile(new Uint8Array(await png.encode(photo(700, 500))));
		const clear = new Uint8Array(await png.encode(photo(700, 500, 0)));
		const drawing = new ImageData(2400, 800);
		for (let i = 0; i < drawing.data.length; i += 4) drawing.data.set(Math.floor(i / 4 / 40) % 7 ? [250, 250, 250, 255] : [20, 90, 160, 255], i);
		const chart = withProfile(new Uint8Array(await png.encode(drawing)));
		const before = await deck([{ data: solid, type: 'png' }, { data: clear, type: 'png' }, { data: chart, type: 'png' }]);
		const { data } = await compress(before);
		const [photoOut, clearOut, chartOut] = ['1', '2', '3'].map((n) => media(data).find(([name]) => name.includes(`image-${n}-`))!);
		expect(photoOut![0]).toMatch(/\.jpeg$/);
		const profile = jpegSegments(photoOut![1]).segments.find((s) => s.marker === 0xe2)!;
		expect(photoOut![1].subarray(profile.start + 18, profile.end)).toEqual(PROFILE);
		expect(clearOut![0]).toMatch(/\.png$/);
		expect(chartOut![0]).toMatch(/\.png$/);
		expect((await png.decode(chartOut![1].slice().buffer)).width).toBe(1920);
		expect(strFromU8(chartOut![1], true)).toContain('iCCP');
		const kept = await compress(before, { photos: false });
		expect(media(kept.data).every(([name]) => name.endsWith('.png'))).toBe(true);
		expect(isPhoto(photo(300, 200))).toBe(true);
		expect(isPhoto(drawing)).toBe(false);
	});

	it('loses nothing with “Lossless”: photos stay as they are and PNGs keep every pixel', async () => {
		const [jpeg, original] = [await camera(500, 400), new Uint8Array(await png.encode(photo(300, 200, 90)))];
		const { data } = await compress(await deck([{ data: jpeg, type: 'jpeg' }, { data: original, type: 'png' }]), { level: 'lossless' });
		const [first, second] = media(data);
		expect(first![1]).toEqual(jpeg);
		expect(second![1].length).toBeLessThanOrEqual(original.length);
		expect((await png.decode(second![1].slice().buffer)).data).toEqual((await png.decode(original.slice().buffer)).data);
	});

	it('leaves damaged pictures alone, and tightens files without any', async () => {
		const broken = (await camera(800, 600)).subarray(0, 40_000);
		const result = await compress(await deck([{ data: broken, type: 'jpeg' }]));
		expect(media(result.data)[0]![1]).toEqual(new Uint8Array(broken));
		const sheet = await makeXlsx([{ name: 'S', rows: Array.from({ length: 400 }, (_, i) => [`Row ${i}`, i * 3]) }]);
		const { data, logs } = await compress(sheet, {}, 'rows.xlsx');
		expect(data.length).toBeLessThanOrEqual(sheet.length);
		expect(logs[0]).toMatch(/no pictures to shrink|can’t get any smaller/);
		expect(unzipSync(data)['xl/worksheets/sheet1.xml']).toEqual(unzipSync(sheet)['xl/worksheets/sheet1.xml']);
	});

	it('says when something else takes the space', async () => {
		const video = new Uint8Array(900_000).map((_, i) => (i * 7919) % 256 ^ (i >> 5));
		const before = pack({ 'ppt/slides/slide1.xml': '<p:sld/>', 'ppt/media/media1.mp4': video });
		const { logs, data } = await compress(zipSync(unzipSync(before), { level: 0 }));
		expect(unzipSync(data)['ppt/media/media1.mp4']).toEqual(video);
		expect(logs.at(-1)).toMatch(/^Most of it is video or audio \(\d+ KB\), which stays as it is\.$/);
	});
});
