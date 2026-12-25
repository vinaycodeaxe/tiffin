import { readFileSync } from 'node:fs';
import { brotliCompressSync, zstdCompressSync } from 'node:zlib';
import type { AsyncBuffer } from 'hyparquet';
import { describe, expect, it } from 'vitest';
import { blobBuffer, decimalText, floatValue, ParquetFile, timestampText } from '../src/lib/parquet';
import { checkLists } from '../src/lib/parquet-pages';

const fixture = (name: string) => new Uint8Array(readFileSync(new URL(`fixtures/parquet/${name}.parquet`, import.meta.url)));
const buffer = (bytes: Uint8Array): AsyncBuffer & { read: number } => {
	const file = { byteLength: bytes.length, read: 0, slice: (start: number, end = bytes.length) => ((file.read += end - start), bytes.slice(start, end).buffer) };
	return file;
};
const open = (name: string) => ParquetFile.open(name, buffer(fixture(name)));

async function column(file: ParquetFile, name: string, count = 10) {
	return (await file.rows([name], 0, count)).rows.map((row) => row[0]);
}

// Parquet written by hand, for pages that no real program makes. Its lists and structs are in Thrift's compact form.
type Field = [type: number, bytes: number[]];
type Fields = Record<string, Field>;
const varint = (n: number): number[] => (n < 128 ? [n] : [(n % 128) + 128, ...varint(Math.floor(n / 128))]);
const int = (n: number): Field => [5, varint(n < 0 ? -2 * n - 1 : 2 * n)];
const long = (n: number): Field => [6, int(n)[1]];
const text = (s: string): Field => [8, [s.length, ...Buffer.from(s)]];
const list = (items: Field[]): Field => [9, [items.length * 16 + items[0]![0], ...items.flatMap(([, bytes]) => bytes)]];
function struct(fields: Fields): Field {
	let last = 0;
	const parts = Object.entries(fields).flatMap(([id, [type, bytes]]) => {
		const step = Number(id) - last;
		last += step;
		return [...(step < 16 ? [step * 16 + type] : [type, ...int(Number(id))[1]]), ...bytes];
	});
	return [12, [...parts, 0]];
}
const PLAIN = 0, DELTA = 5, DELTA_TEXT = 7, DICTIONARY = 8, SPLIT = 9;
const page = (values: number, encoding: number, bytes: number[], size = bytes.length) =>
	[...struct({ 1: int(0), 2: int(size), 3: int(bytes.length), 5: struct({ 1: int(values), 2: int(encoding), 3: int(3), 4: int(3) }) })[1], ...bytes];
const u32 = (n: number) => [n % 256, (n >> 8) % 256, (n >> 16) % 256, n >>> 24];
/** A page packed with zstd, which is codec 6. */
function packed(values: number, parts: (number[] | Uint8Array)[], encoding = PLAIN) {
	const bytes = Buffer.concat(parts.map((part) => Buffer.from(part)));
	return page(values, encoding, [...zstdCompressSync(bytes)], bytes.length);
}
/** Version 2, which keeps its levels apart and says how many values are missing. */
const page2 = (values: number, encoding: number, levels: number[], bytes: number[], nulls = 0) =>
	[...struct({ 1: int(3), 2: int(levels.length + bytes.length), 3: int(levels.length + bytes.length), 8: struct({ 1: int(values), 2: int(nulls), 3: int(values), 4: int(encoding), 5: int(levels.length), 6: int(0) }) })[1], ...levels, ...bytes];
const dictionaryOf = (values: number, bytes: number[], size = bytes.length) => [...struct({ 1: int(2), 2: int(size), 3: int(bytes.length), 7: struct({ 1: int(values), 2: int(PLAIN) }) })[1], ...bytes];
const dictionary = (...values: number[]) => dictionaryOf(values.length, values.flatMap(u32));
const run = (count: number, value: number) => [...varint(count * 2), value];
const INT32 = { 1: int(1), 3: int(0), 4: text('a') };
/** Lists in lists, and the levels that say where each of them starts. */
const lists = (depth: number, type = 1) => ({
	type,
	schema: [...Array.from({ length: depth }, (_, i): Fields[] => [{ 3: int(0), 4: text(i ? 'item' : 'a'), 5: int(1), 6: int(3) }, { 3: int(2), 4: text('list'), 5: int(1) }]).flat(), { ...INT32, 1: int(type), 4: text('item') }],
	path: ['a', ...Array.from({ length: depth }, () => ['list', 'item']).flat()]
});
const levels = (repeated: number[], defined: number[]) => [repeated, defined].flatMap((bytes) => [...u32(bytes.length), ...bytes]);
/** One column in one row group. `schema` is for one with levels of its own. */
function byHand(rows: number, pages: number[][], { codec = 0, type = 1, hasDictionary = false, schema = [{ ...INT32, 1: int(type) }] as Fields[], path = ['a'], columns = 1 } = {}) {
	const size = pages.flat().length;
	const about = struct({ 1: int(type), 2: list([int(0)]), 3: list(path.map(text)), 4: int(codec), 5: long(rows), 6: long(size), 7: long(size), 9: long(4 + (hasDictionary ? pages[0]!.length : 0)), ...(hasDictionary && { 11: long(4) }) });
	const footer = struct({ 1: int(2), 2: list([struct({ 4: text('root'), 5: int(columns) }), ...schema.map(struct)]), 3: long(rows), 4: list([struct({ 1: list([struct({ 2: long(4), 3: about })]), 2: long(size), 3: long(rows) })]) })[1];
	const length = [footer.length % 256, Math.floor(footer.length / 256), 0, 0];
	return ParquetFile.open('x', buffer(new Uint8Array([...Buffer.from('PAR1'), ...pages.flat(), ...footer, ...length, ...Buffer.from('PAR1')])));
}

describe('exact values', () => {
	it('shows integers, decimals and times that a JavaScript number or Date would change', async () => {
		const file = await open('types');
		expect(await column(file, 'id')).toEqual([1, '9007199254740993', null, -5]);
		expect(await column(file, 'u64')).toEqual(['18446744073709551615', 0, 7, null]);
		expect(await column(file, 'u32')).toEqual([4294967295, 1, null, 2]);
		expect(await column(file, 'price')).toEqual(['1.50', '-0.05', null, '99999999.99']);
		expect(await column(file, 'exact')).toEqual(['12345678901234567890.0123456789', '-1.0000000000', null, '0.0000000000']);
		expect(await column(file, 'day')).toEqual(['2025-03-15', '1899-12-31', null, '1970-01-01']);
		expect(await column(file, 'at')).toEqual(['2025-03-15T14:30:00.123456Z', '1969-12-31T23:59:59.999999Z', null, '1970-01-01T00:00:00Z']);
		// Not marked as UTC, so not shown as if it were.
		expect(await column(file, 'local')).toEqual(['2025-03-15 14:30:00.123456789', '1969-12-31 23:59:59.999999999', null, '1970-01-01 00:00:00']);
		expect(await column(file, 'clock')).toEqual(['09:05:00.25', '23:59:59', null, '00:00:00']);
		expect(await column(file, 'f32')).toEqual([0.1, 1.5, null, -2.25]);
		expect(await column(file, 'f64')).toEqual([0.1, 'NaN', null, '-Infinity']);
		expect(await column(file, 'ok')).toEqual(['true', 'false', null, 'true']);
		expect(await column(file, 'name')).toEqual(['अनीता', 'Ravi, "K"', null, '=1+1']);
		expect(await column(file, 'raw')).toEqual([{ bytes: 3 }, 'plain text', null, '']);
		expect(await column(file, 'key')).toEqual(['00000000-0000-0000-0000-000000000001', '550e8400-e29b-41d4-a716-446655440000', null, '00000000-0000-0000-0000-000000000000']);
	});

	it('tells columns with the same name apart, also inside a struct', async () => {
		const file = await open('repeated');
		const { columns, schema, stored } = file.info();
		expect(columns).toEqual(['x', 'x 2', 'x 2 2', 's']);
		expect(schema.map((row) => row.name)).toEqual(['x', 'x 2', 'x 2 2', 's', 'n', 'n 2']);
		expect(stored.map((column) => column.path)).toEqual(['x', 'x 2', 'x 2 2', 's.n', 's.n 2']);
		expect((await file.rows(columns, 0, 5)).rows).toEqual([[1, 'a', 'true', '{"n":10,"n 2":"c"}'], [2, 'b', 'false', '{"n":20,"n 2":"d"}']]);
	});

	it('keeps lists, maps and structs with the same exact values inside', async () => {
		const file = await open('types');
		expect(await column(file, 'tags')).toEqual(['["a",null,"b"]', '[]', null, '["c"]']);
		expect(await column(file, 'deep')).toEqual(['{"n":"9007199254740993","amounts":["1.10"],"when":"2025-01-02T00:00:00Z"}', '{"n":null,"amounts":null,"when":null}', null, '{"n":1,"amounts":[],"when":null}']);
		expect(await column(file, 'scores')).toEqual(['{"maths":9,"हिंदी":null}', '{}', null, '{"art":1}']);
	});

	it('reads what older tools and DuckDB write', async () => {
		const legacy = await open('legacy');
		expect((await legacy.rows(['seen', 'city'], 0, 5)).rows).toEqual([['2025-03-15 14:30:00.123456789', 'पुणे'], [null, 'Leh']]);
		const duck = await open('duckdb');
		expect((await duck.rows(['n', 'label', 'span', 'pair', 's', 't', 'level'], 2047, 2)).rows).toEqual([
			[2047, 'row 2047', 'P0M2047DT0S', '[2047,2048]', '{"a":2047,"b":null}', '2025-01-02 10:07:00', 'high'],
			[2048, 'row 2048', 'P0M2048DT0S', '[2048,2049]', '{"a":2048,"b":"x"}', '2025-01-02 10:08:00', 'low']
		]);
	});

	it('formats extremes', () => {
		expect([decimalText(-5n, 3), decimalText(5n, 0), decimalText(5n, -2)]).toEqual(['-0.005', '5', '500']);
		expect(timestampText(-62167219200000n, 3, true)).toBe('0000-01-01T00:00:00Z');
		expect(timestampText(253402300800000000n, 6, false)).toBe('+010000-01-01 00:00:00');
		expect([floatValue(Math.fround(16777216)), floatValue(Math.fround(1e-10)), floatValue(0.1)]).toEqual([16777216, 1e-10, 0.1]);
	});
});

describe('pages', () => {
	it('reads version 2 pages, and a list that goes on in the next page', async () => {
		const optional = { schema: [{ ...INT32, 3: int(1) }] };
		// Of eight values, the first and last are missing.
		const file = await byHand(10, [page2(8, PLAIN, [3, 0b01111110], [1, 2, 3, 4, 5, 6].flatMap((n) => [n, 0, 0, 0]), 2), page2(2, PLAIN, run(2, 0), [], 2)], optional);
		expect(await column(file, 'a')).toEqual([null, 1, 2, 3, 4, 5, 6, null, null, null]);
		const nested = await byHand(3, [
			page(3, PLAIN, [...levels([...run(2, 0), ...run(1, 1)], run(3, 1)), 1, 0, 0, 0, 2, 0, 0, 0, 3, 0, 0, 0]),
			page(3, PLAIN, [...levels([...run(1, 1), ...run(1, 0), ...run(1, 1)], run(3, 1)), 4, 0, 0, 0, 5, 0, 0, 0, 6, 0, 0, 0])
		], lists(1));
		expect(await column(nested, 'a')).toEqual(['[1]', '[2,3,4]', '[5,6]']);
		expect((await nested.rows(['a'], 1, 1)).rows).toEqual([['[2,3,4]']]);
	});

	it('refuses to make room for what a page only claims to have', async () => {
		const zeros = (length: number) => new Uint8Array(length);
		const most = 40_000_000;
		// A run longer than its page, in both versions. Then more values, more text and longer ones than can be meant.
		const lengths = (first: number, step: number, count: number) => [...varint(2 ** 20), 1, ...varint(count), ...int(first)[1], ...int(step)[1], 0];
		const growing = [...lengths(0, 2000, 600), ...lengths(2000, 0, 600), ...zeros(600 * 2000)];
		const files: [says: RegExp, file: Promise<ParquetFile>][] = [
			[/may be damaged/, byHand(1, [dictionary(7, 8), page(1, DICTIONARY, [1, ...run(most, 1)])], { hasDictionary: true })],
			[/may be damaged/, byHand(1, [dictionary(7, 8), page2(1, DICTIONARY, [], [1, ...run(most, 1)])], { hasDictionary: true })],
			[/too large/, byHand(1, [dictionary(7, 8), page(most, DICTIONARY, [1, ...run(most, 1)])], { hasDictionary: true })],
			[/too large/, byHand(1, [page(600, DELTA_TEXT, [...zstdCompressSync(new Uint8Array(growing))], growing.length)], { codec: 6, type: 6 })],
			[/too large/, byHand(1000, [page(1000, SPLIT, [0])], { type: 7, schema: [{ ...INT32, 1: int(7), 2: int(1_000_000) }] })],
			// One row with two million lists of one number in it.
			[/too large/, byHand(1, [dictionary(7, 8), page(2_000_000, DICTIONARY, [...levels([...run(1, 0), ...run(1_999_999, 1)], run(2_000_000, 2)), 1, ...run(2_000_000, 1)])], { ...lists(2), hasDictionary: true })],
			// Differences in minus three groups, which hyparquet would go round for ever.
			[/may be damaged/, byHand(100, [page(100, DELTA, [...varint(128), ...varint(2 ** 32 - 3), ...varint(100), ...zeros(8)])])],
			// 3 values take 12 bytes, but these unpack to more.
			[/may be damaged/, byHand(3, [page(3, PLAIN, [...brotliCompressSync(zeros(100_000))], 12)], { codec: 4 })],
			[/may be damaged/, byHand(3, [page(3, PLAIN, [...zstdCompressSync(zeros(100_000))], 12)], { codec: 6 })]
		];
		for (const [i, [says, file]] of files.entries()) await expect((await file).rows(['a'], 0, 100), `file ${i}`).rejects.toThrow(says);
		// A list of 20 million items at the end of the file.
		expect(() => checkLists(new DataView(new Uint8Array([0x19, 0xf9, ...varint(20_000_000)]).buffer))).toThrow(/thrift length of 20000000/);
		// The same pages with nothing wrong.
		expect(await column(await byHand(3, [dictionary(7, 8), page(3, DICTIONARY, [1, ...run(3, 1)])], { hasDictionary: true }), 'a')).toEqual([8, 8, 8]);
		for (const [codec, pack] of [[4, brotliCompressSync], [6, zstdCompressSync]] as const)
			expect(await column(await byHand(3, [page(3, PLAIN, [...pack(new Uint8Array([1, 0, 0, 0, 2, 0, 0, 0, 3, 0, 0, 0]))], 12)], { codec }), 'a')).toEqual([1, 2, 3]);
	});

	it('reads rows late in a long row group, which has no index of its pages', async () => {
		// 25 pages with a letter each, which would take 360 MB together. Their odd length splits every other row of two.
		const count = 99_999;
		const letters = (k: number) => Buffer.alloc(5 * count, Buffer.from([1, 0, 0, 0, 65 + k]));
		const pages = (above: (k: number) => number[]) => Array.from({ length: 25 }, (_, k) => packed(count, [above(k), letters(k)]));
		const inLists = await byHand(1_249_988, pages((k) => levels([...varint(25_001), ...Array<number>(12_500).fill(k % 2 ? 0b01010101 : 0b10101010)], run(count, 1))), { ...lists(1, 6), codec: 6 });
		expect((await inLists.rows(['a'], 1_149_988, 2)).rows).toEqual([['["W","X"]'], ['["X","X"]']]);
		expect((await inLists.rows(['a'], 1_149_989, 1)).rows).toEqual([['["X","X"]']]);
		expect((await inLists.rows(['a'], 1_249_987, 5)).rows).toEqual([['["Y"]']]);
		const inStructs = await byHand(25 * count, pages(() => []), { type: 6, codec: 6, schema: [{ 3: int(0), 4: text('a'), 5: int(1) }, { ...INT32, 1: int(6), 4: text('name') }], path: ['a', 'name'] });
		expect((await inStructs.rows(['a'], 24 * count - 1, 2)).rows).toEqual([['{"name":"X"}'], ['{"name":"Y"}']]);
	});

	it('reads a page with two million texts, unless the file is too small to be genuine', async () => {
		const count = 2_000_000;
		const texts = packed(count, [Buffer.alloc(5 * count, Buffer.from([1, 0, 0, 0, 65]))]);
		const others = Array<number>(400_000).fill(0);
		expect((await (await byHand(count, [texts, others], { type: 6, codec: 6 })).rows(['a'], count - 1, 5)).rows).toEqual([['A']]);
		await expect((await byHand(count, [texts], { type: 6, codec: 6 })).rows(['a'], 0, 5)).rejects.toThrow(/too large/);
	});
});

describe('long values', () => {
	it('makes only as much of them as a cell shows', async () => {
		const megabyte = Buffer.concat([Buffer.from(u32(1_000_000)), Buffer.alloc(1_000_000, 'a')]);
		// 600 MB if all of it were written.
		const often = packed(600, [levels([...run(1, 0), ...run(599, 1)], run(600, 1)), [1, ...run(600, 0)]], DICTIONARY);
		const file = await byHand(1, [dictionaryOf(1, [...zstdCompressSync(megabyte)], megabyte.length), often], { ...lists(1, 6), codec: 6, hasDictionary: true });
		expect(await column(file, 'a')).toEqual([`["${'a'.repeat(998)}…`]);
	});

	it('shows the size of a geometry or decimal that would take too long, and of one that can’t be read', async () => {
		const [point, other, rings] = [Buffer.alloc(21), Buffer.from([1, 99, 0, 0, 0]), Buffer.alloc(9 + 4 * 300_000)];
		point.set([1, 1]);
		point.writeDoubleLE(73.5, 5);
		point.writeDoubleLE(18.25, 13);
		rings.set([1, 3, 0, 0, 0, ...u32(300_000)]);
		const shapes = await byHand(3, [packed(3, [point, other, rings].flatMap((bytes) => [u32(bytes.length), bytes]))], { type: 6, codec: 6, schema: [{ ...INT32, 1: int(6), 10: struct({ 17: struct({}) }) }] });
		expect(await column(shapes, 'a')).toEqual(['{"type":"Point","coordinates":[73.5,18.25]}', { bytes: 5 }, { bytes: 1_200_009 }]);
		const decimals = await byHand(2, [packed(2, [u32(2), [1, 0], u32(2000), Buffer.alloc(2000, 1)])], { type: 6, codec: 6, schema: [{ ...INT32, 1: int(6), 6: int(5), 7: int(2), 8: int(38) }] });
		expect(await column(decimals, 'a')).toEqual(['2.56', { bytes: 2000 }]);
	});
});

describe('a file’s description', () => {
	it('lists the schema without wrapper levels, and where the bytes go', async () => {
		const info = (await open('types')).info();
		expect([info.rows, info.groups.map((g) => g.rows)]).toEqual([4, [3, 1]]);
		expect(info.createdBy).toMatch(/parquet-cpp-arrow/);
		const lines = info.schema.map((row) => `${'  '.repeat(row.depth)}${row.name}: ${row.type}${row.required ? '' : '?'}`);
		expect(lines.slice(0, 9)).toEqual(['id: int64?', 'u64: uint64?', 'u32: uint32?', 'price: decimal(10, 2)?', 'exact: decimal(38, 10)?', 'day: date?', 'at: timestamp (µs, UTC)?', 'local: timestamp (ns)?', 'clock: time (µs)?']);
		expect(lines.slice(15)).toEqual(['tags: list?', '  element: string?', 'deep: struct?', '  n: int64?', '  amounts: list?', '    element: decimal(6, 2)?', '  when: timestamp (ms, UTC)?', 'scores: map?', '  key: string', '  value: int32?']);
		expect(info.stored.find((c) => c.path === 'price')).toMatchObject({ codecs: ['BROTLI'], nulls: 1 });
		expect(info.stored.find((c) => c.path === 'exact')!.codecs).toEqual(['ZSTD']);
		expect(info.stored).toHaveLength(21);
	});

	it('reads only the columns and row groups it shows', async () => {
		const bytes = fixture('duckdb');
		const file = buffer(bytes);
		const parquet = await ParquetFile.open('x', file);
		const footer = file.read;
		await parquet.rows(['third'], 2090, 5);
		const once = file.read - footer;
		expect(once).toBeLessThan(1000);
		// The same rows again, which a page asks for when another column is ticked.
		await parquet.rows(['third'], 2090, 5);
		expect(file.read - footer).toBe(once);
		expect((await parquet.rows(['n'], 5000, 10)).rows).toEqual([]);
	});

	it('reads one column at a time, as the pages of many could fill the memory', async () => {
		const bytes = fixture('duckdb');
		let waiting = 0, most = 0;
		const file = await ParquetFile.open('x', {
			byteLength: bytes.length,
			slice: async (start, end) => {
				most = Math.max(most, ++waiting);
				await Promise.resolve();
				waiting--;
				return bytes.slice(start, end).buffer;
			}
		});
		const columns = ['n', 'label', 'third'];
		for (const read of [() => file.rows(columns, 0, 5), () => file.export(columns, 'csv', () => {})]) {
			most = 0;
			await read();
			expect(most).toBe(1);
		}
	});
});

describe('exports', () => {
	it('writes every row group as CSV and as valid JSON', async () => {
		const file = await open('types');
		const csv = await file.export(['id', 'price', 'name', 'raw', 'deep'], 'csv', () => {});
		expect((await csv.blob.text()).split('\r\n')).toEqual([
			'id,price,name,raw,deep',
			'1,1.50,अनीता,AP8Q,"{""n"":""9007199254740993"",""amounts"":[""1.10""],""when"":""2025-01-02T00:00:00Z""}"',
			'9007199254740993,-0.05,"Ravi, ""K""",plain text,"{""n"":null,""amounts"":null,""when"":null}"',
			',,,,',
			`-5,99999999.99,'=1+1,,"{""n"":1,""amounts"":[],""when"":null}"`,
			''
		]);
		const json = await file.export(['id', 'price', 'exact', 'f64', 'deep'], 'json', () => {});
		expect(JSON.parse(await json.blob.text())).toEqual([
			{ id: 1, price: 1.5, exact: '12345678901234567890.0123456789', f64: 0.1, deep: { n: '9007199254740993', amounts: [1.1], when: '2025-01-02T00:00:00Z' } },
			{ id: '9007199254740993', price: -0.05, exact: -1, f64: 'NaN', deep: { n: null, amounts: null, when: null } },
			{ id: null, price: null, exact: null, f64: null, deep: null },
			{ id: -5, price: 99999999.99, exact: 0, f64: '-Infinity', deep: { n: 1, amounts: [], when: null } }
		]);
		const seen: number[] = [];
		const duck = await (await open('duckdb')).export(['n'], 'csv', (rows) => seen.push(rows));
		expect([duck.rows, seen]).toEqual([2100, [2048, 2100]]);
		expect((await duck.blob.text()).trimEnd().split('\r\n').at(-1)).toBe('2099');
		await expect((await open('duckdb')).export([], 'csv', () => {})).rejects.toThrow(/at least one column/);
	});
});

describe('files that cannot be opened', () => {
	it('says what is wrong with them', async () => {
		const bytes = fixture('types');
		const fails = async (data: Uint8Array) => ParquetFile.open('x.parquet', buffer(data)).then(() => 'opened', (e: Error) => e.message);
		expect(await fails(new Uint8Array(4))).toMatch(/isn’t a Parquet file/);
		expect(await fails(new TextEncoder().encode('id,name\n1,Asha and more text'))).toMatch(/isn’t a Parquet file/);
		expect(await fails(bytes.slice(0, -400))).toMatch(/is cut short/);
		const sealed = bytes.slice();
		sealed.set(new TextEncoder().encode('PARE'), sealed.length - 4);
		expect(await fails(sealed)).toMatch(/is encrypted/);
		const broken = bytes.slice();
		broken.fill(0xff, broken.length - 200, broken.length - 8);
		expect(await fails(broken)).toMatch(/is damaged/);
		// A list of what's inside that can be read, but promises more columns than it has.
		await expect(byHand(1, [page(1, PLAIN, [1, 0, 0, 0])], { columns: 2 })).rejects.toThrow(/is damaged/);
		// A decimal with 500 million digits after its point.
		await expect(byHand(1, [page(1, PLAIN, [1, 0, 0, 0])], { schema: [{ ...INT32, 6: int(5), 7: int(500_000_000), 8: int(9) }] })).rejects.toThrow(/is damaged/);
	});

	it('doesn’t call a file damaged that another app has changed since', async () => {
		const blob = new Blob([fixture('duckdb')]);
		const file = await ParquetFile.open('x', blobBuffer(blob));
		blob.slice = () => ({ arrayBuffer: () => Promise.reject(new DOMException('The requested file could not be read.', 'NotReadableError')) }) as unknown as Blob;
		await expect(file.rows(['n'], 0, 10)).rejects.toThrow(/changed or moved/);
	});

	it('reports damaged rows without giving up on the rest', async () => {
		const bytes = fixture('duckdb').slice();
		bytes.fill(0xff, 40, 2000);
		const file = await ParquetFile.open('x', buffer(bytes));
		// In our own words only.
		await expect(file.rows(['n'], 0, 10)).rejects.toMatchObject({ message: expect.stringMatching(/^Couldn’t read rows 1 to 10\. .+ yet\.$/) as string, hint: undefined });
		expect((await file.rows(['n'], 2048, 2)).rows).toEqual([[2048], [2049]]);
	});
});
