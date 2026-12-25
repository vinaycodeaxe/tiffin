import { readFileSync } from 'node:fs';
import type { AsyncBuffer } from 'hyparquet';
import { describe, expect, it } from 'vitest';
import { decimalText, floatValue, ParquetFile, timestampText } from '../src/lib/parquet';

const fixture = (name: string) => new Uint8Array(readFileSync(new URL(`fixtures/parquet/${name}.parquet`, import.meta.url)));
const buffer = (bytes: Uint8Array): AsyncBuffer & { read: number } => {
	const file = { byteLength: bytes.length, read: 0, slice: (start: number, end = bytes.length) => ((file.read += end - start), bytes.slice(start, end).buffer) };
	return file;
};
const open = (name: string) => ParquetFile.open(name, buffer(fixture(name)));

async function column(file: ParquetFile, name: string, count = 10) {
	return (await file.rows([name], 0, count)).rows.map((row) => row[0]);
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
		expect(file.read - footer).toBeLessThan(1000);
		expect((await parquet.rows(['n'], 5000, 10)).rows).toEqual([]);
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
	});

	it('reports damaged rows without giving up on the rest', async () => {
		const bytes = fixture('duckdb').slice();
		bytes.fill(0xff, 40, 2000);
		const file = await ParquetFile.open('x', buffer(bytes));
		await expect(file.rows(['n'], 0, 10)).rejects.toThrow(/Couldn’t read rows 1 to 10/);
		expect((await file.rows(['n'], 2048, 2)).rows).toEqual([[2048], [2049]]);
	});
});
