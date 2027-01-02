import { describe, expect, it } from 'vitest';
import { readHex, readPattern, writeBytes, type ByteFormat } from '../src/lib/hex-text';
import { numberBytes, valuesAt } from '../src/lib/hex-values';

const bytes = (hex: string) => Uint8Array.from(hex.match(/../g) ?? [], (pair) => parseInt(pair, 16));
const hex = (data: Uint8Array | null) => data && Array.from(data, (b) => b.toString(16).padStart(2, '0')).join('');
/** What one line says, from the lowest byte and from the highest. */
const value = (data: string, name: string) => {
	const { little, big, single } = valuesAt(bytes(data)).find((v) => v.name === name)!;
	return single ? little : [little, big];
};

// The expected values come from Python's struct, uuid, datetime and zipfile modules.
describe('what bytes mean', () => {
	it('reads whole numbers from either end', () => {
		const data = '0102030405060708090a0b0c0d0e0f10';
		expect(value(data, 'uint16')).toEqual(['513', '258']);
		expect(value(data, 'uint32')).toEqual(['67305985', '16909060']);
		expect(value(data, 'int64')).toEqual(['578437695752307201', '72623859790382856']);
		expect(value('ffc0ffff80000000', 'int16')).toEqual(['-16129', '-64']);
		expect(value('ffc0ffff80000000', 'int32')[0]).toBe('-16129');
		expect(value('ffc0ffff80000000', 'int64')[1]).toBe('-17732925680254976');
		expect([value('4d', 'binary'), value('4d', 'uint8'), value('ff', 'int8')]).toEqual(['0100 1101', '77', '-1']);
		expect([value('e58e26', 'LEB128'), value('80808080808080808001', 'LEB128')]).toEqual(['624485', '9223372036854775808']);
	});

	it('writes decimal numbers as short as they were', () => {
		for (const [data, text] of [['cdcccc3d', '0.1'], ['d00f4940', '3.14159'], ['95bfd633', '1e-7'], ['0000804b', '16777216'], ['abaaaa3e', '0.33333334'], ['00000080', '-0'], ['0000c07f', 'NaN']] as const)
			expect(value(data, 'float32')[0], data).toBe(text);
		expect(value('9a9999999999b93f', 'float64')[0]).toBe('0.1');
		expect(value('555555555555d53f', 'float64')[0]).toBe('0.3333333333333333');
		for (const [data, text] of [['662e', '0.1'], ['4842', '3.14'], ['0200', '1e-7'], ['007c', 'Infinity'], ['0080', '-0'], ['ff7b', '65500']] as const)
			expect(value(data, 'float16')[0], data).toBe(text);
	});

	it('reads dates as Unix, Windows and MS-DOS store them', () => {
		expect(value('f471386b', 'Unix (s)')[0]).toBe('2027-01-02 03:41:40 UTC');
		expect(value('1a227dd4a2010000', 'Unix (ms)')[0]).toBe('2027-01-02 03:41:40.250 UTC');
		expect(value('87482f2d6b9add01', 'FILETIME')[0]).toBe('2027-01-02 03:41:40.123 UTC');
		expect(value('7949225e', 'MS-DOS')).toBe('2027-01-02 09:11:50');
		// Not dates: month 15, 30 February and a year far away.
		expect([value('0000e05f', 'MS-DOS'), value('00005e5a', 'MS-DOS'), value('ffffffffffffff7f', 'Unix (ms)')[0]]).toEqual(['', '', '']);
	});

	it('reads IDs and letters, and nothing where there are too few bytes', () => {
		const data = '0102030405060708090a0b0c0d0e0f10';
		expect(value(data, 'UUID')).toEqual(['04030201-0605-0807-090a-0b0c0d0e0f10', '01020304-0506-0708-090a-0b0c0d0e0f10']);
		expect([value('e0a495', 'UTF-8'), value('41', 'UTF-8'), value('0a', 'UTF-8'), value('ff', 'UTF-8'), value('e0a4', 'UTF-8'), value('cc81', 'UTF-8')]).toEqual(['क U+0915', 'A U+0041', 'U+000A', '', '', '◌́ U+0301']);
		expect(value('3dd800de', 'UTF-16')[0]).toBe('😀 U+1F600');
		expect(value('3dd8', 'UTF-16')[0]).toBe('');
		for (const { little, big } of valuesAt(new Uint8Array(0))) expect([little, big]).toEqual(['', '']);
		expect(value('4d5a90', 'uint32')).toEqual(['', '']);
	});

	it('turns typed numbers into bytes, and refuses what doesn’t fit', () => {
		expect(hex(numberBytes('-64', 'int16', false))).toBe('ffc0');
		expect(hex(numberBytes('65535', 'int16', true))).toBe('ffff');
		expect(hex(numberBytes(' 0x1234 ', 'int32', true))).toBe('34120000');
		expect(hex(numberBytes('18446744073709551615', 'int64', true))).toBe('ffffffffffffffff');
		expect(hex(numberBytes('3.14159', 'float32', true))).toBe('d00f4940');
		expect(hex(numberBytes('0.1', 'float64', true))).toBe('9a9999999999b93f');
		for (const [text, type] of [['256', 'int8'], ['-129', 'int8'], ['18446744073709551616', 'int64'], ['1.5', 'int32'], ['', 'int8'], ['abc', 'float32'], ['0x', 'int8']] as const)
			expect(numberBytes(text, type, true), text).toBeNull();
	});
});

const PNG = '89504e470d0a1a0a0000000d49484452616263647c2271';

describe('bytes as text', () => {
	it('writes what xxd, C and Python take', () => {
		const data = bytes(PNG);
		// From xxd 2023-10-25.
		expect(writeBytes(data, 'dump')).toBe('00000000: 8950 4e47 0d0a 1a0a 0000 000d 4948 4452  .PNG........IHDR\n00000010: 6162 6364 7c22 71                        abcd|"q');
		expect(writeBytes(data.subarray(16), 'dump', 16)).toBe('00000010: 6162 6364 7c22 71                        abcd|"q');
		expect(writeBytes(data.subarray(0, 14), 'c')).toBe('unsigned char data[14] = {\n\t0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,\n\t0x49, 0x48\n};');
		// As Python's repr() has it.
		expect(writeBytes(data.subarray(0, 16), 'python')).toBe("data = b'\\x89PNG\\r\\n\\x1a\\n\\x00\\x00\\x00\\rIHDR'");
		expect(writeBytes(data, 'python')).toBe("data = (\n    b'\\x89PNG\\r\\n\\x1a\\n\\x00\\x00\\x00\\rIHDR'\n    b'abcd|\"q'\n)");
		expect(writeBytes(new TextEncoder().encode("it's \\"), 'python')).toBe("data = b'it\\'s \\\\'");
		expect(writeBytes(data.subarray(0, 4), 'base64')).toBe('iVBORw==');
		expect(writeBytes(data.subarray(0, 4), 'hex')).toBe('89 50 4E 47');
	});

	it('copies text in the encoding it’s in', () => {
		const text = (data: string) => writeBytes(bytes(data), 'text');
		expect(text('e0a495e0a58b')).toBe('को');
		expect(text('41003d2642004300')).toBe('A☽BC');
		expect(text('0041263d00420043')).toBe('A☽BC');
		expect(text('63616e99e900')).toBe('can.é.');
	});

	it('reads hex however it was written', () => {
		for (const text of ['4D5A9000', '4d 5a 90 00', '0x4D, 0x5A, 0x90, 0x00', '\\x4d\\x5a\\x90\\x00', '4D:5A:90:00', '{0x4d,0x5a,\n0x90,0x00};', "b'\\x4d\\x5a\\x90\\x00'", '%4D%5A%90%00', '4D5A\n9000'])
			expect(hex(readHex(text)), text).toBe('4d5a9000');
		for (const text of ['', '4', '4D 5', '4 D', 'hello', '0x', '4D5A 9Z']) expect(readHex(text), text).toBeNull();
	});

	it('reads back what it and other programs write', () => {
		const data = Uint8Array.from({ length: 300 }, (_, i) => (i * 37) & 255);
		for (const format of ['hex', 'dump'] satisfies ByteFormat[]) expect(hex(readHex(writeBytes(data, format)))).toBe(hex(data));
		// From hexdump -C: with two gaps in each line, and a star for lines like the one before.
		expect(hex(readHex('00000000  89 50 4e 47 0d 0a 1a 0a  00 00 00 0d 49 48 44 52  |.PNG........IHDR|\n00000010  61 62 63 64 7c 22 71                              |abcd|"q|\n00000017'))).toBe(PNG);
		expect(hex(readHex('00000000  00 00 00 00 00 00 00 00  00 00 00 00 00 00 00 00  |................|\n*\n00000040  65 6e 64                                          |end|\n00000043'))).toBe(`${'00'.repeat(64)}656e64`);
		const wide = readHex('00001000  01 02 03 04 05 06 07 08  09 0a 0b 0c 0d 0e 0f 10  |................|\n*\n00801000  ff  |.|\n00801001')!;
		expect([wide.length, hex(wide.subarray(0, 18)), hex(wide.subarray(-5))]).toEqual([8 * 1024 * 1024 + 1, '0102030405060708090a0b0c0d0e0f100102', '0d0e0f10ff']);
		// A gigabyte of zeros is too much for the page.
		expect(readHex('00000000  00 00 00 00 00 00 00 00  00 00 00 00 00 00 00 00  |................|\n*\n40000000')).toBeNull();
		// A dump of a part, whose text also looks like hex.
		expect(hex(readHex('00000010: 6162 6364                                abcd'))).toBe('61626364');
		expect(readHex('00000000: 4142\n00000008: 4344')).toBeNull();
	});

	it('reads patterns with digits that can be any', () => {
		const pattern = readPattern('4D 5A ?? 5? 0x00')!;
		expect([hex(pattern.bytes), hex(pattern.mask)]).toEqual(['4d5a005000', 'ffff00f0ff']);
		for (const text of ['', '??', '4', '4D ?', 'xy']) expect(readPattern(text), text).toBeNull();
	});
});
