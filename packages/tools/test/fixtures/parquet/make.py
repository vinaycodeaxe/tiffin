# Makes the Parquet fixtures: python make.py, with pyarrow 21.0.0 and duckdb 1.4.5.
import datetime as dt
from decimal import Decimal
import uuid

import duckdb
import pyarrow as pa
import pyarrow.parquet as pq

UTC = dt.timezone.utc
table = pa.table({
    'id': pa.array([1, 9007199254740993, None, -5], pa.int64()),
    'u64': pa.array([18446744073709551615, 0, 7, None], pa.uint64()),
    'u32': pa.array([4294967295, 1, None, 2], pa.uint32()),
    'price': pa.array([Decimal('1.50'), Decimal('-0.05'), None, Decimal('99999999.99')], pa.decimal128(10, 2)),
    'exact': pa.array([Decimal('12345678901234567890.0123456789'), Decimal('-1'), None, Decimal('0')], pa.decimal128(38, 10)),
    'day': pa.array([dt.date(2025, 3, 15), dt.date(1899, 12, 31), None, dt.date(1970, 1, 1)], pa.date32()),
    'at': pa.array([1742049000123456, -1, None, 0], pa.timestamp('us', 'UTC')),
    'local': pa.array([1742049000123456789, -1, None, 0], pa.timestamp('ns')),
    'clock': pa.array([dt.time(9, 5, 0, 250000), dt.time(23, 59, 59), None, dt.time(0, 0)], pa.time64('us')),
    'f32': pa.array([0.1, 1.5, None, -2.25], pa.float32()),
    'f64': pa.array([0.1, float('nan'), None, float('-inf')], pa.float64()),
    'ok': pa.array([True, False, None, True]),
    'name': pa.array(['अनीता', 'Ravi, "K"', None, '=1+1']),
    'raw': pa.array([b'\x00\xff\x10', b'plain text', None, b''], pa.binary()),
    'key': pa.array([uuid.UUID(int=1).bytes, uuid.UUID('550e8400-e29b-41d4-a716-446655440000').bytes, None, uuid.UUID(int=0).bytes], pa.uuid()),
    'tags': pa.array([['a', None, 'b'], [], None, ['c']], pa.list_(pa.string())),
    'deep': pa.array([{'n': 9007199254740993, 'amounts': [Decimal('1.10')], 'when': dt.datetime(2025, 1, 2, tzinfo=UTC)}, {'n': None, 'amounts': None, 'when': None}, None, {'n': 1, 'amounts': [], 'when': None}],
                     pa.struct([('n', pa.int64()), ('amounts', pa.list_(pa.decimal128(6, 2))), ('when', pa.timestamp('ms', 'UTC'))])),
    'scores': pa.array([[('maths', 9), ('हिंदी', None)], [], None, [('art', 1)]], pa.map_(pa.string(), pa.int32())),
})
codecs = {'id': 'snappy', 'u64': 'gzip', 'u32': 'none', 'price': 'brotli', 'exact': 'zstd', 'name': 'lz4', 'raw': 'zstd', 'f64': 'snappy'}
pq.write_table(table, 'types.parquet', row_group_size=3, write_page_index=True,
               compression={c: codecs.get(c, 'snappy') for c in table.column_names}, store_schema=False)

# How older tools (Hive, Impala, Spark) write: INT96 times and text that isn't marked as text.
pq.write_table(pa.table({
    'seen': pa.array([1742049000123456789, None], pa.timestamp('ns')),
    'city': pa.array(['पुणे'.encode(), b'Leh'], pa.binary()),
}), 'legacy.parquet', use_deprecated_int96_timestamps=True, version='1.0', compression='gzip', store_schema=False)

# One name for several columns, which PyArrow allows.
pq.write_table(pa.Table.from_arrays([
    pa.array([1, 2]), pa.array(['a', 'b']), pa.array([True, False]),
    pa.StructArray.from_arrays([pa.array([10, 20]), pa.array(['c', 'd'])], names=['n', 'n']),
], names=['x', 'x', 'x 2', 's']), 'repeated.parquet', row_group_size=1, store_schema=False)

duckdb.sql("""COPY (SELECT i AS n, 'row ' || i AS label, INTERVAL (i) DAY AS span, (i % 3 = 0) AS third, [i, i + 1] AS pair,
    {'a': i, 'b': CASE WHEN i % 2 = 0 THEN 'x' END} AS s, TIMESTAMP '2025-01-01' + INTERVAL (i) MINUTE AS t,
    (CASE WHEN i % 2 = 0 THEN 'low' ELSE 'high' END)::ENUM('low', 'high') AS level
    FROM range(2100) r(i)) TO 'duckdb.parquet' (FORMAT parquet, COMPRESSION zstd, ROW_GROUP_SIZE 2048)""")

# The viewer's own example, small enough to ship as text: a week of made-up trips in three row groups.
import base64
import io

cities = ['Pune', 'Mumbai', 'Nashik', 'नागपुर']
trips = pa.table({
    'trip_id': pa.array([f'{n:05d}' for n in range(1, 301)]),
    'started_at': pa.array([1767225600000 + n * 1_980_000 for n in range(300)], pa.timestamp('ms', 'UTC')),
    'city': pa.array([cities[n * 7 % 4] for n in range(300)]).dictionary_encode(),
    'distance_km': pa.array([round(1.5 + (n * 37 % 211) / 10, 1) for n in range(300)], pa.float32()),
    'fare': pa.array([None if n % 41 == 40 else Decimal(4000 + n * 53 % 9000) / 100 for n in range(300)], pa.decimal128(8, 2)),
    'stops': pa.array([[cities[(n + k) % 4] for k in range(n % 3)] for n in range(300)], pa.list_(pa.string())),
    'rider': pa.array([{'rating': 3 + n % 3, 'member': n % 4 == 0} for n in range(300)], pa.struct([('rating', pa.int8()), ('member', pa.bool_())])),
})
buffer = io.BytesIO()
pq.write_table(trips, buffer, row_group_size=100, compression='zstd', store_schema=False)
text = base64.b64encode(buffer.getvalue()).decode()
with open('../../../src/lib/parquet-sample.ts', 'w') as file:
    file.write('/** A small made-up Parquet file for trying the viewer. Made by test/fixtures/parquet/make.py. */\n')
    file.write(f"const DATA =\n\t'{text}';\n\n")
    file.write("export const sampleParquet = (): Blob => new Blob([Uint8Array.from(atob(DATA), (ch) => ch.charCodeAt(0))], { type: 'application/vnd.apache.parquet' });\n")
print('example:', len(buffer.getvalue()), 'bytes')
