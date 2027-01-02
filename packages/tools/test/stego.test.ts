import { readFileSync } from 'node:fs';
import { constants, deflateRawSync, deflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { crc32 } from '../src/lib/office-package';
import { joinBytes, pictureData, pieceData, readPng, readRaster, writePng, type Raster } from '../src/lib/png-raw';
import { hide, reveal, roomIn } from '../src/lib/stego';
import { asPicture, bitPlane, bitsOut, searchBits, wayName } from '../src/lib/stego-bits';
import { lookInto, type Extra } from '../src/lib/stego-look';

const load = (name: string) => new Uint8Array(readFileSync(new URL(`./fixtures/stego/${name}`, import.meta.url)));
const pixels = (bytes: Uint8Array): Raster => {
	const png = readPng(bytes)!;
	const palette = png.pieces.find(({ type }) => type === 'PLTE');
	return readRaster(pictureData(bytes, png), png.header, palette && pieceData(bytes, palette));
};
let seed = 21;
const noise = (length: number) => {
	const out = new Uint8Array(length);
	for (let i = 0; i < length; i++) out[i] = (seed = Math.imul(seed, 48_271) + 11) >> 15;
	return out;
};
const picture = (width: number, height: number, channels = 'rgb'): Raster => ({ width, height, channels, depth: 8, samples: noise(width * height * channels.length) });
/** A photo's colours change little from one pixel to the next. */
const smooth = (width: number, height: number): Raster => ({
	width, height, channels: 'rgb', depth: 8,
	samples: Uint8Array.from({ length: width * height * 3 }, (_, i) => 120 + 90 * Math.sin((i % (width * 3)) / 70) * Math.cos(i / width / 200) + (noise(1)[0]! & 3))
});
const big = (n: number) => Uint8Array.from([n >>> 24, n >>> 16, n >>> 8, n]);
const encode = (text: string) => new TextEncoder().encode(text);
const piece = (type: string, body: Uint8Array) => {
	const whole = joinBytes([encode(type), body]);
	return joinBytes([big(body.length), whole, big(crc32(whole))]);
};
/** A PNG with this header and data, whatever they say. */
const pngWith = (width: number, height: number, data: Uint8Array, ...others: Uint8Array[]) =>
	joinBytes([Uint8Array.from([0x89, 80, 78, 71, 13, 10, 26, 10]), piece('IHDR', joinBytes([big(width), big(height), Uint8Array.from([8, 2, 0, 0, 0])])), ...others, piece('IDAT', data), piece('IEND', new Uint8Array(0))]);
/** Puts bytes into the lowest bits. */
const put = (raster: Raster, bytes: Uint8Array) => {
	for (let bit = 0; bit < bytes.length * 8; bit++) raster.samples[bit] = (raster.samples[bit]! & ~1) | ((bytes[bit >> 3]! >> (7 - (bit & 7))) & 1);
	return raster;
};
const only = async <K extends Extra['kind']>(bytes: Uint8Array<ArrayBuffer>, kind: K) => (await lookInto(bytes)).extras.filter((extra): extra is Extract<Extra, { kind: K }> => extra.kind === kind);

describe('PNG as it is in the file', () => {
	it('reads the same pixels from both ways of writing them, in every depth', () => {
		for (const name of ['basn0g01', 'basn0g16', 'basn2c08', 'basn2c16', 'basn4a16', 'basn6a08']) {
			const [plain, interlaced] = [pixels(load(`${name}.png`)), pixels(load(`${name}-interlaced.png`))];
			expect([plain.width, plain.height], name).toEqual([32, 32]);
			expect(interlaced, name).toEqual(plain);
		}
		// Pillow: getpixel((31, 0)) and getpixel((5, 20)).
		expect([...pixels(load('basn2c16.png')).samples.subarray(93, 96)].map((value) => value >> 8)).toEqual([0, 255, 0]);
		expect([...pixels(load('basn6a08.png')).samples.subarray(2580, 2584)]).toEqual([3, 255, 127, 41]);
		expect(pixels(load('logo1.png'))).toMatchObject({ width: 192, height: 192, channels: 'p', depth: 8 });
	});

	it('writes exactly the numbers it was given', async () => {
		for (const raster of [picture(37, 23), picture(16, 9, 'rgba'), smooth(200, 50)]) expect(pixels(await writePng(raster))).toEqual(raster);
	});
});

describe('hiding in a picture', () => {
	it('brings back text and files, and changes only the lowest bits', async () => {
		const before = smooth(120, 80);
		const raster = { ...before, samples: before.samples.slice() };
		await hide(raster, { text: 'Grüße an alle. नमस्ते 👋' });
		const saved = pixels(await writePng(raster));
		expect(await reveal(saved)).toEqual({ text: 'Grüße an alle. नमस्ते 👋' });
		expect(Math.max(...saved.samples.map((value, i) => Math.abs(value - before.samples[i]!)))).toBe(1);
		expect(await reveal(before)).toBeNull();
		// Other programs read it as b1,rgb,lsb,xy.
		expect(new TextDecoder().decode(bitsOut(saved, { bits: 1, channels: 'rgb', order: 'lsb', path: 'xy' }, 4))).toBe('Tifn');

		const data = noise(900);
		await hide(raster, { name: '../secret plans/map.bin', data });
		expect(await reveal(raster)).toEqual({ name: 'map.bin', data });
	});

	it('uses all the room there is, and no more', async () => {
		const raster = picture(40, 30);
		const room = roomIn(raster, false);
		expect(room).toBe(450 - 15);
		await hide(raster, { text: 'x' });
		// Random bytes can't be packed. A file also needs room for its name.
		const data = noise(room - 2 - 'a.bin'.length);
		await hide(raster, { name: 'a.bin', data });
		expect(await reveal(raster)).toEqual({ name: 'a.bin', data });
		await expect(hide(raster, { name: 'a.bin', data: noise(data.length + 1) })).rejects.toThrow('too much for the picture');
		expect(roomIn(picture(2, 2), false)).toBe(0);
	});

	it('leaves pixels alone that nobody can see', async () => {
		const raster = picture(20, 40, 'rgba');
		for (let i = 3; i < raster.samples.length; i += 8) raster.samples[i] = 0;
		for (let i = 7; i < raster.samples.length; i += 8) raster.samples[i] = 255;
		const before = raster.samples.slice();
		await hide(raster, { text: 'only where it shows' });
		expect(await reveal(raster)).toEqual({ text: 'only where it shows' });
		for (let i = 0; i < before.length; i += 8) expect([...raster.samples.subarray(i, i + 4)]).toEqual([...before.subarray(i, i + 4)]);
	});

	it('opens with the right passphrase only, and never says what’s inside without it', async () => {
		const raster = smooth(90, 60);
		await hide(raster, { text: 'The key is under the mat.' }, 'correct horse battery');
		expect(await reveal(raster)).toBe('locked');
		expect(await reveal(raster, 'correct horse battery')).toEqual({ text: 'The key is under the mat.' });
		await expect(reveal(raster, 'Correct horse battery')).rejects.toThrow('passphrase');
		// The same text looks different each time.
		const again = smooth(90, 60);
		await hide(again, { text: 'The key is under the mat.' }, 'correct horse battery');
		const way = { bits: 1, channels: 'rgb', order: 'lsb', path: 'xy' } as const;
		expect(bitsOut(again, way, 90).subarray(38)).not.toEqual(bitsOut(raster, way, 90).subarray(38));
	});

	it('shows only the start of a long text, and gives all of it as a file', async () => {
		const raster = picture(60, 60);
		await hide(raster, { text: 'ल'.repeat(20_000) });
		expect(await reveal(raster)).toEqual({ text: 'ल'.repeat(20_000) });
		await hide(raster, { text: 'ल'.repeat(50_000) });
		expect(await reveal(raster)).toEqual({ text: 'ल'.repeat(20_000), data: encode('ल'.repeat(50_000)) });
	});

	it('stops when a few bytes become too much', { timeout: 20_000 }, async () => {
		// 10 MB of zeros a hundred times, in 1 MB.
		const zeros = deflateRawSync(new Uint8Array(10_000_000), { finishFlush: constants.Z_FULL_FLUSH });
		const content = joinBytes([Uint8Array.from([3, 0, 1, 97]), ...Array.from({ length: 100 }, () => zeros), Uint8Array.from([3, 0])]);
		const raster = put(picture(1800, 1600), joinBytes([encode('Tifn'), Uint8Array.from([1, 0]), big(content.length), big(crc32(content)), content]));
		await expect(reveal(raster)).rejects.toThrow('damaged');
	});

	it('notices when the picture was changed afterwards', async () => {
		const raster = picture(50, 50);
		await hide(raster, { text: 'a text that is long enough to be hit by the change' });
		raster.samples[200]! ^= 1;
		await expect(reveal(raster)).rejects.toThrow('damaged');
		// A length that no picture has room for.
		const other = picture(50, 50);
		await hide(other, { text: 'x' });
		for (let bit = 48; bit < 80; bit++) other.samples[bit]! |= 1;
		await expect(reveal(other)).rejects.toThrow('damaged');
	});
});

describe('looking for what others hid', () => {
	it('finds text from other programs in the lowest bits', async () => {
		for (const [name, way, text] of [
			['mouse2.png', 'b2,rgb,lsb,xy', 'Hello, world!'], ['mouse4.png', 'b4,r,lsb,xy', 'Hello, world!'], ['logo1.png', 'b1,p,lsb,xy', 'Hello, world!'],
			['stegano.png', 'b1,rgb,lsb,xy', '16:Meet me at nine.'], ['stepic.png', 'b1,rgb,lsb,xy,8/9', 'The second message is here.']
		] as const) {
			const finds = await searchBits(pixels(load(name)));
			expect(finds.find((find) => wayName(find.way) === way)?.text, name).toContain(text);
			expect(finds.length, name).toBeLessThan(3);
		}
	});

	it('finds whole files, codes and flags there', async () => {
		const search = (content: Uint8Array) => searchBits(put(smooth(120, 90), content));
		expect((await search(load('plte1.png')))[0]!.format).toEqual({ name: 'PNG', ext: 'png', length: 246, exact: true });
		for (const text of ['practice{th3_f1rst_one}', 'SGVsbG8gZnJvbSBhIHBpY3R1cmUsIGluIEJhc2U2NC4=', '01001000 01101001 00100001', 'गुप्त संदेश यहाँ है']) expect((await search(encode(`${text}\0`)))[0]?.text, text).toBe(text);
	});

	it('takes the bits of an ordinary picture for what they are', async () => {
		// An alpha channel that fades out makes long rows of letters, with braces among them.
		const fading = smooth(270, 180);
		const faded: Raster = { ...fading, channels: 'rgba', samples: Uint8Array.from({ length: 270 * 180 * 4 }, (_, i) => (i % 4 === 3 ? Math.floor(i / 1080 / 0.71) : fading.samples[Math.floor(i / 4) * 3 + (i % 4)]!)) };
		for (const raster of [faded, smooth(300, 200), picture(200, 150), pixels(load('basn2c08.png')), pixels(load('basn4a16.png'))]) expect((await searchBits(raster)).map(({ way, text }) => [wayName(way), text])).toEqual([]);
	});

	it('draws single bits, and every kind of picture as it is', () => {
		const raster: Raster = { width: 2, height: 1, channels: 'rgba', depth: 8, samples: Uint8Array.from([1, 2, 255, 255, 4, 3, 0, 0]) };
		expect([...bitPlane(raster, 'g', 1)]).toEqual([255, 255, 255, 255, 255, 255, 255, 255]);
		expect([...bitPlane(raster, 'r', 0)]).toEqual([255, 255, 255, 255, 0, 0, 0, 255]);
		expect([...asPicture(raster)]).toEqual([...raster.samples]);
		// Pillow: the first two pixels of each. In a palette, colours that are see-through show as well.
		expect([...asPicture(pixels(load('basn0g01.png'))).subarray(0, 8)]).toEqual([255, 255, 255, 255, 255, 255, 255, 255]);
		expect([...asPicture(pixels(load('logo1.png'))).subarray(0, 8)]).toEqual([0, 0, 0, 255, 100, 218, 251, 255]);
	});

	it('shows text and files that viewers don’t', async () => {
		expect((await only(load('texts.png'), 'text')).map(({ where, title, text }) => [where, title, text.slice(0, 20)])).toEqual([['tEXt', 'Author', 'Asha'], ['zTXt', 'Comment', 'Packed: lunch lunch '], ['iTXt', 'Title', 'नमस्ते']]);
		expect((await only(load('extradata.png'), 'after'))[0]).toMatchObject({ at: 237, length: 7, name: '', text: 'foobar3' });
		expect((await only(load('plte1.png'), 'inside'))[0]).toMatchObject({ at: 41, length: 137, name: 'ZIP' });
		const behind = await lookInto(load('behind.jpg'));
		expect(behind.extras).toMatchObject([{ kind: 'after', name: 'ZIP', ext: 'zip' }, { kind: 'text', where: 'COM', text: 'Look behind the picture' }]);
		expect((await only(load('comment.gif'), 'text'))[0]).toMatchObject({ where: 'Comment', text: 'A GIF can talk' });
		expect((await lookInto(load('basn2c08.png'))).extras).toEqual([]);
	});

	it('brings back rows that the header leaves out', async () => {
		const whole = smooth(60, 50);
		const bytes = await writePng(whole);
		const shorter = bytes.slice();
		shorter.set(big(20), 20);
		// The checksum is still the one of the real size.
		for (const [name, file] of [['old checksum', shorter], ['new checksum', joinBytes([shorter.subarray(0, 29), big(crc32(shorter.subarray(12, 29))), shorter.subarray(33)])]] as const) {
			const [found] = await only(file, 'size');
			expect(found, name).toMatchObject({ was: { width: 60, height: 20 }, is: { width: 60, height: 50 } });
			expect(found!.file, name).toEqual(bytes);
		}
		const narrower = bytes.slice();
		for (const width of [33, 4_000_000_000]) {
			narrower.set(big(width), 16);
			expect((await only(narrower, 'size'))[0]!.is, `${width}`).toEqual({ width: 60, height: 50 });
			expect((await lookInto(narrower)).raster, `${width}`).toEqual(whole);
		}
	});

	it('repairs wrong checksums and first bytes', async () => {
		const bytes = await writePng(picture(8, 8));
		const broken = bytes.slice();
		broken[broken.length - 1]! ^= 1;
		expect((await only(broken, 'checksum'))[0]).toMatchObject({ where: ['IEND'], file: bytes });
		const unsigned = bytes.slice();
		unsigned.set([0, 0, 0, 0]);
		expect((await only(unsigned, 'start'))[0]!.file).toEqual(bytes);
	});

	it('stays calm with pictures that lie', async () => {
		const rows = deflateSync(new Uint8Array(3000));
		expect((await lookInto(pngWith(4_000_000_000, 4_000_000_000, rows))).raster).toBeUndefined();
		expect((await lookInto(pngWith(10, 10, Uint8Array.from([1, 2, 3])))).raster?.samples.length).toBe(300);
		// 100 MB of zeros in 100 KB.
		const bomb = pngWith(16, 16, deflateSync(new Uint8Array(100_000_000)));
		const { extras } = await lookInto(bomb);
		expect(extras.map(({ kind }) => kind)).toEqual(['size']);
		// Four times the rows that it should have, and 4,096 more. What's unpacked beyond that is less than a megabyte.
		const png = readPng(bomb)!;
		const data = pictureData(bomb, png);
		expect([data.length, data.buffer.byteLength < 1_300_000]).toEqual([49 * (16 * 4 + 4096) + 64, true]);
		for (const [width, height] of [[4_000_000_000, 1], [4_000_000_000, 0], [1, 4_000_000_000], [9000, 9000]] as const) expect(pictureData(bomb, { ...png, header: { ...png.header, width, height } }), `${width} × ${height}`).toHaveLength(0);
		for (const name of ['comment.gif', 'behind.jpg', 'texts.png']) for (let cut = 1; cut < load(name).length; cut += 97) await lookInto(load(name).slice(0, cut));
		expect((await lookInto(new Uint8Array(0))).format).toBe('');
	});

	it('lists so many pieces and no more, in every format', { timeout: 20_000 }, async () => {
		const many = <T>(one: T, count = 1500) => Array.from({ length: count }, () => one);
		const note = (sign: number[]) => Uint8Array.from([...sign, ...encode('a note'), 0]);
		const rows = deflateSync(new Uint8Array(310));
		const riff = (type: string, ...parts: Uint8Array[]) => joinBytes([encode(type), big(joinBytes(parts).length).reverse(), ...parts]);
		const files = {
			PNG: pngWith(10, 10, rows, ...many(piece('abCd', encode('a note')), 750), ...many(piece('tEXt', encode('a\0note')), 750)),
			'PNG with nothing to say': pngWith(10, 10, rows, ...many(piece('eXIf', new Uint8Array(0)))),
			JPEG: joinBytes([Uint8Array.from([0xff, 0xd8]), ...many(note([0xff, 0xfe, 0, 9])), ...many(note([0xff, 0xec, 0, 9])), Uint8Array.from([0xff, 0xda, 0, 2, 0xff, 0xd9])]),
			GIF: joinBytes([encode('GIF89a'), Uint8Array.from([1, 0, 1, 0, 0, 0, 0]), ...many(note([0x21, 0xfe, 6])), Uint8Array.from([0x3b])]),
			WebP: riff('RIFF', encode('WEBP'), ...many(riff('note', encode('a note'))))
		};
		for (const [name, file] of Object.entries(files)) {
			const { extras, more } = await lookInto(file);
			expect([extras.length, more], name).toEqual([name.startsWith('PNG with') ? 0 : 200, true]);
		}
		expect((await lookInto(load('texts.png'))).more).toBe(false);
	});

	it('leaves out what’s only chance in many parts of a picture', { timeout: 20_000 }, async () => {
		const both = joinBytes([piece('IDAT', encode('\0by chance\0')), piece('tIME', encode('\0on purpose\0'))]);
		const { words } = await lookInto(pngWith(10, 10, new Uint8Array(0), ...Array.from({ length: 30_000 }, () => both)));
		expect([words.length, [...new Set(words.map(({ text }) => text))]]).toEqual([2000, ['on purpose']]);
	});
});
