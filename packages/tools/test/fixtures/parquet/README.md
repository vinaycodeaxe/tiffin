# Parquet fixtures

Used by the unit tests (`../../parquet.test.ts`) and the end-to-end tests (`apps/web/tests/data-files.e2e.ts`).
Made by [`make.py`](make.py), so the reader is checked against files it didn't write.

- `types.parquet` (PyArrow) has every type that JavaScript can't hold exactly, nested columns, empty values,
  two row groups, a page index and Snappy, gzip, Brotli, Zstandard and LZ4 columns.
- `legacy.parquet` (PyArrow) has INT96 times and text that isn't marked as text, as Hive and Impala wrote them.
- `repeated.parquet` (PyArrow) uses one name for several columns, at the top and inside a struct.
- `duckdb.parquet` (DuckDB) has 2,100 rows in two row groups, with intervals, an enum, a list and a struct.

The script also writes the viewer's own example, `packages/tools/src/lib/parquet-sample.ts`.
