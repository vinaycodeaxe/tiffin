import { readFileSync } from 'node:fs';
import { gunzipSync, gzipSync, strToU8 } from 'fflate';
import { describe, expect, it } from 'vitest';
import { cachedPages } from '../src/lib/file-pages';
import { fileParts, PARTS_MOST } from '../src/lib/file-parts';

type Piece = Uint8Array | string | number[];
const bytesOf = (piece: Piece) => (typeof piece === 'string' ? Uint8Array.from(piece, (c) => c.charCodeAt(0)) : Uint8Array.from(piece));
const join = (...pieces: Piece[]) => new Uint8Array(Buffer.concat(pieces.map(bytesOf)));
let seed = 3;
/** Bytes that look like chance, and are the same in each run. */
const noise = (length: number) => {
	const out = new Uint8Array(length);
	for (let i = 0; i < length; i++) out[i] = (seed = Math.imul(seed, 48_271) + 11) >> 15;
	return out;
};
const find = async (...pieces: Piece[]) => {
	const bytes = join(...pieces);
	const { parts, more } = await fileParts(new Blob([bytes]), cachedPages(bytes.length, (from, to) => bytes.slice(from, to)));
	return { more, parts, list: parts.map(({ name, at, length, exact, depth }) => `${'> '.repeat(depth)}${name || 'rest'} ${at}+${exact ? '' : 'up to '}${length}`) };
};
/** A block of `size` bytes with numbers and letters at some places. Negative lengths have their higher byte first. */
const block = (size: number, ...fields: [at: number, value: number | string, length?: number][]) => {
	const out = new Uint8Array(size);
	for (const [at, value, length = 4] of fields) {
		if (typeof value === 'string') out.set(bytesOf(value), at);
		else for (let i = 0; i < Math.abs(length); i++) out[at + (length < 0 ? -length - 1 - i : i)] = Math.floor(value / 256 ** i) % 256;
	}
	return out;
};

const FIXTURE: [string, number, number][] = [
	['PNG', 56, 797], ['JPEG', 902, 862], ['GIF', 1816, 514], ['GIF', 2400, 1086], ['BMP', 3571, 3654], ['TIFF', 7300, 766], ['WebP', 8136, 244], ['AVIF', 8447, 456], ['HEIC', 8976, 843],
	['ICO', 9860, 1095], ['JPEG 2000', 11025, 2662], ['PSD', 13769, 5514], ['WAV', 19357, 2444], ['AIFF', 21854, 6496], ['M4A', 28434, 4583], ['ZIP', 33106, 1039], ['7z', 34232, 184],
	['xz', 34495, 104], ['Zstandard', 34660, 52], ['LZ4', 34791, 70], ['TAR', 34925, 10240], ['CPIO', 45239, 1256], ['CPIO', 46584, 769], ['AR', 47432, 1028], ['OLE', 48514, 19968],
	['RTF', 68566, 917], ['SQLite', 69548, 3072], ['PCAP', 72684, 378], ['X.509', 73145, 415], ['PEM (CERTIFICATE)', 73609, 619]
];
const fixture = gunzipSync(readFileSync(new URL('./fixtures/parts/parts.bin.gz', import.meta.url)));
const fromFixture = (name: string) => {
	const [, at, length] = FIXTURE.find(([n]) => n === name)!;
	return fixture.slice(at, at + length);
};

describe('files inside a file', () => {
	it('finds files of other programs, each with its place and length', async () => {
		const { parts } = await find(fixture);
		expect(parts.filter(({ depth }) => !depth).map(({ name, at, length, exact }) => [name, at, length, exact])).toEqual(FIXTURE.map((part) => [...part, true]));
		// The picture that's stored in the ZIP as it is, the one in the icon, and details in the Photoshop file.
		expect(new Set(parts.filter(({ depth }) => depth).map(({ name }) => name))).toEqual(new Set(['PNG']));
	});

	it('finds archives of RAR and 7-Zip', async () => {
		for (const [file, name] of [['rar4.rar', 'RAR'], ['rar5.rar', 'RAR'], ['lzma2.7z', '7z']] as const) {
			const data = new Uint8Array(readFileSync(new URL(`./fixtures/archives/${file}`, import.meta.url)));
			expect((await find(noise(50), data, noise(50))).list, file).toEqual([`${name} 50+${data.length}`]);
		}
	});

	it('measures programs and disks by the tables in them', async () => {
		const wide = block(900, [0, '\x7fELF\x02\x01\x01'], [16, 3, 2], [18, 62, 2], [20, 1], [32, 64, 8], [40, 772, 8], [52, 64, 2], [54, 56, 2], [56, 1, 2], [58, 64, 2], [60, 2, 2], [64, 1], [72, 0, 8], [96, 500, 8], [840, 8, 4], [860, 99_999, 8]);
		const windows = block(3000, [0, 'MZ'], [60, 128], [128, 'PE\0\0'], [132, 0x8664, 2], [134, 2, 2], [148, 240, 2], [150, 0x2022, 2], [152, 0x20b, 2], [212, 1024], [296, 2500], [300, 500], [392, '.text'], [408, 512], [412, 1024], [448, 512], [452, 1536]);
		const mac = block(2000, [0, 0xfeedfacf], [4, 0x0100000c], [12, 2], [16, 1], [20, 72], [32, 0x19], [36, 72], [72, 1000, 8], [80, 1000, 8]);
		const code = join('\0asm\x01\0\0\0', [1, 4, 1, 0x60, 0, 0], [3, 2, 1, 0], [10, 4, 1, 2, 0, 0x0b], [0, 5, 4, 110, 97, 109, 101]);
		expect((await find(noise(64), wide, noise(64), windows, noise(64), mac, noise(64), code, [200], noise(64))).list).toEqual(['ELF 64+900', 'PE (DLL) 1028+3000', 'Mach-O 4092+2000', 'WebAssembly 6156+31']);
		const boot = (kind: string, at: number) => block(512, [0, '\xebX\x90MSDOS5.0'], [11, 512, 2], [32, 20], [at, kind], [510, '\x55\xaa']);
		const table = block(512, [446, 0x80, 1], [450, 12, 1], [454, 2], [458, 20], [510, '\x55\xaa']);
		expect((await find(table, new Uint8Array(512), boot('FAT32   ', 82), new Uint8Array(19 * 512))).list).toEqual(['MBR 0+11264', '> FAT32 1024+10240']);
		const linux = block(4096, [1024, 16], [1028, 4], [1044, 1], [1056, 8192], [1080, '\x53\xef'], [1082, 1, 2], [1120, 0x40]);
		expect((await find(linux)).list).toEqual(['ext4 0+4096']);
	});

	it('follows sound and video from one piece to the next', async () => {
		// Frames of 128 kbit/s at 44.1 kHz have 417 bytes.
		const frame = join('\xff\xfb\x90\x00', new Uint8Array(413));
		const page = join('OggS\0\x02', new Uint8Array(20), [2, 255, 10], noise(265));
		const film = join('\x1aE\xdf\xa3', [0x87, 0x42, 0x82, 0x84], 'webm', '\x18S\x80g', [0x40, 100], noise(100));
		const song = join('MThd\0\0\0\x06\0\x01\0\x02\0\x60', 'MTrk\0\0\0\x04', [0, 255, 47, 0], 'MTrk\0\0\0\x04', [0, 255, 47, 0]);
		expect((await find(...Array(9).fill(frame) as Uint8Array[], noise(10), page, page, noise(10), film, noise(10), song)).list).toEqual(['MP3 0+3753', 'rest 3753+10', 'Ogg 3763+588', 'rest 4351+10', 'WebM 4361+118', 'rest 4479+10', 'MIDI 4489+38']);
		expect((await find(...Array(5).fill(frame) as Uint8Array[])).list).toEqual([]);
	});

	it('says which ends aren’t known, and what comes after the file itself', async () => {
		const packed = gzipSync(strToU8('hello hello hello'), { mtime: 1_700_000_000_000 });
		const picture = fromFixture('PNG');
		expect((await find(packed, noise(30), picture, 'a secret')).list).toEqual([`gzip 0+up to ${packed.length + 30}`, `PNG ${packed.length + 30}+797`]);
		expect((await find(picture, 'a secret')).list).toEqual(['PNG 0+797', 'rest 797+8']);
		expect((await find(picture, 'a secret', picture, new Uint8Array(50), picture, '\n\n', picture)).list).toEqual(['PNG 0+797', 'rest 797+8', 'PNG 805+797', 'PNG 1652+797', 'PNG 2451+797']);
		expect((await find(picture, new Uint8Array(3000))).list).toEqual(['PNG 0+797']);
		// A program that can write such files has only the first bytes of them.
		expect((await find(noise(9), packed.slice(0, 10), new Uint8Array(300))).list).toEqual([]);
		const pdf = '%PDF-1.7\n1 0 obj\n%%EOF\nmore\n%%EOF\r\n';
		expect((await find(pdf, 'x', pdf)).list).toEqual([`PDF 0+${pdf.length}`, `PDF ${pdf.length + 1}+${pdf.length}`]);
	});

	it('keeps files that are cut short', async () => {
		for (const name of ['PNG', 'JPEG', 'GIF', 'ZIP', 'WAV', '7z', 'RTF']) {
			const half = fromFixture(name).slice(0, name === 'JPEG' ? 800 : 60);
			expect((await find(noise(20), half)).list.at(0), name).toBe(`${name} 20+up to ${half.length}`);
		}
		// This one is whole.
		for (const rest of ['', 'x']) expect((await find(noise(20), fromFixture('JPEG'), rest)).list).toEqual(['JPEG 20+862']);
	});

	it('sees nothing in random bytes', async () => {
		expect((await find(noise(3_000_000))).list).toEqual([]);
	});

	it('finds what comes after something that keeps one format busy', { timeout: 20_000 }, async () => {
		const zip = fromFixture('ZIP');
		const start = '\0\0\0\x10ftypisom\0\0\0\0';
		// A box whose length is 0, and numbers that all look like the start of a font or an icon.
		expect((await find(start, '\0\0\0\x01free\0\0\0\0\0\0\0\0', zip)).list).toEqual(['MP4 0+16', 'rest 16+16', 'ZIP 32+1039', '> PNG 141+797']);
		const numbers = await find('\0\x01\0\0'.repeat(600_000), zip);
		expect([numbers.list[0], numbers.more]).toEqual(['ZIP 2400000+1039', false]);
		// So many boxes that it gives up, and says so.
		const boxes = await find(start, '\0\0\0\x08free'.repeat(300_000), zip);
		expect([boxes.list.slice(0, 2), boxes.more]).toEqual([['MP4 0+up to 2400016', 'ZIP 2400016+1039'], true]);
	});

	it('comes to an end with files made to keep it busy', { timeout: 60_000 }, async () => {
		const many = (text: string, count = 8000) => text.repeat(count);
		for (const [name, hostile] of Object.entries({
			'open brackets': many('{\\rtf'), 'picture starts': many('\xff\xd8\xff\xe0\0\x04ab\xff\xda\0\x02'), 'chained pictures': `${many('\x89PNG\r\n\x1a\n\0\0\0\rIHDR', 1500)}${many('\0\0\0\0tEXt\0\0\0\0', 20_000)}`,
			'directories in a circle': many('II*\0\x08\0\0\0\x01\0\0\x01\x03\0\x01\0\0\0\x01\0\0\0\x08\0\0\0', 3000), 'endless numbers': `Rar!\x1a\x07\x01\0${many('\x80', 50_000)}`,
			'lists without an end': many('PK\x05\x06\0\0\0\0\0\0\0\0\0\0\0\0\0\0\0\0\xff\0', 3000), 'zip entries': many('PK\x03\x04\x14\0\0\0\0\0\0\0\0\0\0\0\0\0\0\0\0\0\0\0\0\0\x01\0', 3000)
		})) {
			const { parts } = await find(hostile);
			expect(parts.length, name).toBeLessThanOrEqual(PARTS_MOST + 1);
			for (const { at, length } of parts) expect(at >= 0 && length > 0 && at + length <= hostile.length, name).toBe(true);
		}
	});
});
