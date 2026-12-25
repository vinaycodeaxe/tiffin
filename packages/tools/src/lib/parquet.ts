/**
 * Parquet files: their schema, row groups and compression, and rows a page at a time. Only the footer and the
 * parts that hold the wanted rows and columns are read. hyparquet decodes pages and nesting. Single values are
 * converted here, because decimals, 64-bit integers and microseconds don't survive JavaScript's own types.
 */
import { phrase, ToolError } from '@tiffin/core';
import { parquetMetadataAsync, parquetScan, parquetSchema, type AsyncBuffer, type DecodedArray, type FileMetaData, type SchemaElement, type SchemaTree } from 'hyparquet';
import { base64, cut, rowWriter, type ShownValue } from './row-export';

export interface SchemaRow {
	name: string;
	depth: number;
	type: string;
	required: boolean;
}

export interface StoredColumn {
	path: string;
	type: string;
	codecs: string[];
	encodings: string[];
	compressed: number;
	uncompressed: number;
	/** Null when a row group doesn't say. */
	nulls: number | null;
}

export interface ParquetInfo {
	rows: number;
	/** Top-level columns: what can be shown, chosen and exported. */
	columns: string[];
	schema: SchemaRow[];
	stored: StoredColumn[];
	groups: { rows: number; compressed: number; uncompressed: number }[];
	createdBy: string;
	version: number;
	metadata: { key: string; value: string }[];
}

export interface ParquetRows {
	columns: string[];
	rows: ShownValue[][];
}

type Json = string | number | boolean | null | Json[] | { [key: string]: Json };
type Convert = (value: unknown) => Json;
/** 'text' keeps 1.50 as written. 'json' makes numbers of decimals that fit. */
type Mode = 'text' | 'json';

const kindOf = (e: SchemaElement) => e.logical_type?.type ?? e.converted_type;

/** Two's complement, most significant byte first, as Parquet stores decimals in bytes. */
function bigEndian(bytes: Uint8Array): bigint {
	let value = 0n;
	for (const byte of bytes) value = (value << 8n) | BigInt(byte);
	return bytes.length && bytes[0]! & 0x80 ? value - (1n << BigInt(8 * bytes.length)) : value;
}

export function decimalText(unscaled: bigint, scale: number): string {
	const digits = (unscaled < 0n ? -unscaled : unscaled).toString().padStart(scale + 1, '0');
	const sign = unscaled < 0n ? '-' : '';
	return scale > 0 ? `${sign}${digits.slice(0, -scale)}.${digits.slice(-scale)}` : sign + digits + '0'.repeat(-scale);
}

const pad = (n: number | bigint, width = 2) => String(n).padStart(width, '0');

function dayText(days: number): string {
	const date = new Date(days * 86_400_000);
	if (Number.isNaN(date.getTime())) return `${days} days from 1970-01-01`;
	const year = date.getUTCFullYear();
	return `${year < 0 ? `-${pad(-year, 6)}` : year > 9999 ? `+${pad(year, 6)}` : pad(year, 4)}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;
}

/** `digits`: 3 for milliseconds, 6 for microseconds, 9 for nanoseconds. All of them are kept. */
function timeText(ticks: bigint, digits: number): string {
	const perSecond = 10n ** BigInt(digits);
	const seconds = ticks / perSecond;
	const fraction = pad(ticks % perSecond, digits).replace(/0+$/, '');
	return `${pad(seconds / 3600n)}:${pad((seconds / 60n) % 60n)}:${pad(seconds % 60n)}${fraction ? `.${fraction}` : ''}`;
}

export function timestampText(ticks: bigint, digits: number, utc: boolean): string {
	const perDay = 86_400n * 10n ** BigInt(digits);
	let days = ticks / perDay;
	let rest = ticks % perDay;
	if (rest < 0n) {
		rest += perDay;
		days--;
	}
	return `${dayText(Number(days))}${utc ? 'T' : ' '}${timeText(rest, digits)}${utc ? 'Z' : ''}`;
}

/** The shortest decimal that is this 32-bit float: 0.1, not 0.10000000149011612. */
export function floatValue(value: number): number {
	if (!Number.isFinite(value) || Math.fround(value) !== value) return value;
	for (let digits = 1; digits < 10; digits++) {
		const short = Number(value.toPrecision(digits));
		if (Math.fround(short) === value) return short;
	}
	return value;
}

const strict = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
const lenient = new TextDecoder('utf-8', { ignoreBOM: true });

/** Marks bytes that are shown as a size and exported as Base64. */
class Binary {
	constructor(readonly bytes: Uint8Array) {}
	toJSON() {
		return base64(this.bytes);
	}
}

const integer = (value: bigint | number): string | number => (typeof value === 'number' ? value : value >= -9007199254740991n && value <= 9007199254740991n ? Number(value) : value.toString());

const UNITS = { MILLIS: 3, MICROS: 6, NANOS: 9 } as const;
const UNIT_NAMES = { 3: 'ms', 6: 'µs', 9: 'ns' } as const;

function unitOf(e: SchemaElement): 3 | 6 | 9 {
	const logical = e.logical_type;
	if (logical && 'unit' in logical) return UNITS[logical.unit];
	return e.converted_type?.endsWith('MICROS') ? 6 : 3;
}

const utcOf = (e: SchemaElement) => (e.logical_type && 'isAdjustedToUTC' in e.logical_type ? e.logical_type.isAdjustedToUTC : true);
const decimalOf = (e: SchemaElement) => {
	const logical = e.logical_type?.type === 'DECIMAL' ? e.logical_type : undefined;
	return { precision: logical?.precision ?? e.precision ?? 0, scale: logical?.scale ?? e.scale ?? 0 };
};

function leafType(e: SchemaElement): string {
	switch (kindOf(e)) {
		case 'STRING': case 'UTF8': return 'string';
		case 'DECIMAL': return `decimal(${decimalOf(e).precision}, ${decimalOf(e).scale})`;
		case 'DATE': return 'date';
		case 'TIME': case 'TIME_MILLIS': case 'TIME_MICROS': return `time (${UNIT_NAMES[unitOf(e)]})`;
		case 'TIMESTAMP': case 'TIMESTAMP_MILLIS': case 'TIMESTAMP_MICROS': return `timestamp (${UNIT_NAMES[unitOf(e)]}${utcOf(e) ? ', UTC' : ''})`;
		case 'INTEGER': return e.logical_type?.type === 'INTEGER' ? `${e.logical_type.isSigned ? 'int' : 'uint'}${e.logical_type.bitWidth}` : 'int';
		case undefined: break;
		default: return kindOf(e)!.toLowerCase().replace(/^(u?int)_/, '$1');
	}
	switch (e.type) {
		case 'BYTE_ARRAY': return 'binary';
		case 'FIXED_LEN_BYTE_ARRAY': return `binary(${e.type_length ?? '?'})`;
		case 'INT96': return 'timestamp (ns)';
		default: return (e.type ?? 'unknown').toLowerCase();
	}
}

/** Annotations taken off before decoding, so the raw number or bytes arrive here. */
const RAW = new Set(['DECIMAL', 'DATE', 'TIME', 'TIME_MILLIS', 'TIME_MICROS', 'TIMESTAMP', 'TIMESTAMP_MILLIS', 'TIMESTAMP_MICROS', 'INTEGER', 'UINT_64', 'UINT_32', 'INTERVAL', 'BSON', 'UUID', 'ENUM']);

function leaf(e: SchemaElement, mode: Mode): Convert {
	const big = (value: unknown) => BigInt(value as number | bigint);
	const wrap = (convert: (value: never) => unknown): Convert => (value) => (value === null || value === undefined ? null : (convert(value as never) as Json));
	const bytes = (value: Uint8Array | string) => {
		if (typeof value === 'string') return value;
		// Older writers leave text unmarked. Bytes that read as text are text.
		if (e.type === 'BYTE_ARRAY' && kindOf(e) === undefined) {
			try {
				const text = strict.decode(value);
				if (!/[\0-\x08\x0e-\x1f\x7f]/.test(text)) return text;
			} catch {
				// Binary after all.
			}
		}
		return new Binary(value);
	};
	switch (kindOf(e)) {
		case 'DECIMAL': {
			const { scale } = decimalOf(e);
			return wrap((value: number | bigint | Uint8Array) => {
				const text = decimalText(value instanceof Uint8Array ? bigEndian(value) : big(value), scale);
				return mode === 'json' && text.replace(/^-?0*\.?0*|\./g, '').length <= 15 ? Number(text) : text;
			});
		}
		case 'DATE': return wrap((value: number) => dayText(value));
		case 'TIME': case 'TIME_MILLIS': case 'TIME_MICROS': return wrap((value: number | bigint) => timeText(big(value), unitOf(e)));
		case 'TIMESTAMP': case 'TIMESTAMP_MILLIS': case 'TIMESTAMP_MICROS': return wrap((value: number | bigint) => timestampText(big(value), unitOf(e), utcOf(e)));
		case 'INTEGER': case 'UINT_64': case 'UINT_32': {
			const signed = e.logical_type?.type === 'INTEGER' && e.logical_type.isSigned;
			return wrap((value: number | bigint) => integer(signed ? value : typeof value === 'bigint' ? BigInt.asUintN(64, value) : value < 0 ? value + 2 ** 32 : value));
		}
		case 'UUID':
			return wrap((value: Uint8Array) => Array.from(value, (b) => b.toString(16).padStart(2, '0')).join('').replace(/^(.{8})(.{4})(.{4})(.{4})/, '$1-$2-$3-$4-'));
		case 'INTERVAL':
			return wrap((value: Uint8Array) => {
				const view = new DataView(value.buffer, value.byteOffset, value.byteLength);
				return `P${view.getUint32(0, true)}M${view.getUint32(4, true)}DT${view.getUint32(8, true) / 1000}S`;
			});
		case 'ENUM': return wrap((value: Uint8Array | string) => (typeof value === 'string' ? value : lenient.decode(value)));
	}
	return wrap((value: unknown) => {
		if (value instanceof Uint8Array) return bytes(value);
		if (typeof value === 'bigint') return integer(value);
		// JSON has no NaN or Infinity, and would turn them into null.
		if (typeof value === 'number') return Number.isFinite(value) ? (e.type === 'FLOAT' ? floatValue(value) : value) : String(value);
		return value;
	});
}

/** The shapes hyparquet assembles nested values in: arrays for lists, objects for maps and structs. */
function shapeOf(node: SchemaTree): 'leaf' | 'list' | 'map' | 'variant' | 'struct' {
	const { children } = node;
	if (!children.length) return 'leaf';
	if (kindOf(node.element) === 'VARIANT') return 'variant';
	const [inner] = children;
	const repeated = children.length === 1 && inner!.element.repetition_type === 'REPEATED';
	if (repeated && kindOf(node.element) === 'LIST' && inner!.children.length < 2) return 'list';
	if (repeated && kindOf(node.element) === 'MAP' && inner!.children.length === 2 && inner!.children.every((child) => child.element.repetition_type !== 'REPEATED')) return 'map';
	return 'struct';
}

const itemOf = (list: SchemaTree) => list.children[0]!.children[0] ?? { ...list.children[0]!, element: { ...list.children[0]!.element, repetition_type: 'REQUIRED' as const } };

function converter(node: SchemaTree, mode: Mode): Convert {
	const shape = shapeOf(node);
	const empty = (value: unknown) => value === null || value === undefined;
	let one: Convert;
	if (shape === 'leaf') one = leaf(node.element, mode);
	else if (shape === 'variant') one = generic;
	else if (shape === 'list') {
		const item = converter(itemOf(node), mode);
		one = (value) => (empty(value) ? null : Array.from(value as ArrayLike<unknown>, item));
	} else if (shape === 'map') {
		const item = converter(node.children[0]!.children[1]!, mode);
		one = (value) => (empty(value) ? null : Object.fromEntries(Object.entries(value as object).map(([key, v]) => [key, item(v)])));
	} else {
		const fields = node.children.map((child) => [child.element.name, converter(child, mode)] as const);
		one = (value) => (empty(value) ? null : Object.fromEntries(fields.map(([name, convert]) => [name, convert((value as Record<string, unknown>)[name])])));
	}
	return node.element.repetition_type === 'REPEATED' ? (value) => (empty(value) ? null : Array.from(value as ArrayLike<unknown>, one)) : one;
}

/** Values with a type of their own in every row (Variant), or that hyparquet has already converted (GeoJSON). */
function generic(value: unknown): Json {
	if (value === null || value === undefined) return null;
	if (typeof value === 'bigint') return integer(value);
	if (value instanceof Date) return value.toISOString();
	if (value instanceof Uint8Array) return new Binary(value) as unknown as Json;
	if (Array.isArray(value)) return value.map(generic);
	if (typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, v]) => [key, generic(v)]));
	return value as Json;
}

/**
 * A file can use one name for several columns, and hyparquet finds columns by name: it would read the first one
 * every time. A number after the name tells them apart. Stored columns come in the order of the schema's leaves.
 */
function distinctNames(metadata: FileMetaData): FileMetaData {
	const names = new Map<SchemaElement, string>();
	const paths: string[][] = [];
	let repeated = false;
	const visit = (node: SchemaTree, path: string[]) => {
		const taken = new Set<string>();
		for (const child of node.children) {
			const { name } = child.element;
			let own = name;
			for (let n = 2; taken.has(own); n++) own = `${name} ${n}`;
			repeated ||= own !== name;
			taken.add(own);
			names.set(child.element, own);
			if (child.element.type) paths.push([...path, own]);
			else visit(child, [...path, own]);
		}
	};
	visit(parquetSchema(metadata), []);
	if (!repeated) return metadata;
	return {
		...metadata,
		schema: metadata.schema.map((e) => ({ ...e, name: names.get(e) ?? e.name })),
		row_groups: metadata.row_groups.map((group) => ({
			...group, columns: group.columns.map((column, i) => (column.meta_data && paths[i] ? { ...column, meta_data: { ...column.meta_data, path_in_schema: paths[i] } } : column))
		}))
	};
}

/** The same schema without the annotations in RAW, except on map keys, which must already be text. */
function rawSchema(metadata: FileMetaData): FileMetaData {
	const keep = new Set<SchemaElement>();
	const text = new Set<SchemaElement>();
	const visit = (node: SchemaTree, inside: boolean) => {
		if (inside) keep.add(node.element);
		const shape = shapeOf(node);
		if (shape === 'map') {
			const [key, value] = node.children[0]!.children;
			visit(key!, true);
			if (key!.element.type === 'BYTE_ARRAY' && kindOf(key!.element) !== 'DECIMAL') text.add(key!.element);
			visit(value!, inside);
		} else for (const child of node.children) visit(child, inside || shape === 'variant');
	};
	visit(parquetSchema(metadata), false);
	return {
		...metadata,
		schema: metadata.schema.map((e) => {
			if (text.has(e)) return { ...e, converted_type: 'UTF8' as const };
			if (keep.has(e) || !e.type || !RAW.has(kindOf(e) ?? '')) return e;
			return { ...e, converted_type: undefined, logical_type: undefined };
		})
	};
}

const parsers = {
	timestampFromMilliseconds: (ticks: bigint) => (ticks === undefined ? undefined : timestampText(ticks, 3, true)),
	timestampFromMicroseconds: (ticks: bigint) => (ticks === undefined ? undefined : timestampText(ticks, 6, true)),
	timestampFromNanoseconds: (ticks: bigint) => (ticks === undefined ? undefined : timestampText(ticks, 9, false)),
	dateFromDays: (days: number) => (days === undefined ? undefined : dayText(days)),
	stringFromBytes: (bytes: Uint8Array) => bytes && lenient.decode(bytes),
	// The text as stored, rather than parsed and printed again with rounded numbers.
	jsonFromBytes: (bytes: Uint8Array) => bytes && lenient.decode(bytes)
};

const MAGIC = 0x31524150; // PAR1
const ENCRYPTED = 0x45524150; // PARE

async function checkFile(name: string, file: AsyncBuffer): Promise<void> {
	const other = () => new ToolError(phrase('“{name}” isn’t a Parquet file.', { name }));
	if (file.byteLength < 12) throw other();
	const word = async (at: number) => new DataView(await file.slice(at, at + 4)).getUint32(0, true);
	const [start, end] = [await word(0), await word(file.byteLength - 4)];
	if (start === ENCRYPTED || end === ENCRYPTED)
		throw new ToolError(phrase('“{name}” is encrypted, so it can’t be opened here.', { name }), 'Save an unencrypted copy with the tool that holds its keys.');
	if (start !== MAGIC) throw other();
	if (end !== MAGIC) throw new ToolError(phrase('“{name}” is cut short: the end, which lists what’s inside, is missing.', { name }), 'Download or copy the file again.');
}

/** Cells decoded at once in an export. Row groups larger than this are read in parts. */
const CELLS = 4_000_000;

export class ParquetFile {
	private constructor(
		private readonly metadata: FileMetaData,
		private readonly tree: SchemaTree,
		private readonly scan: Awaited<ReturnType<typeof parquetScan>>
	) {}

	static async open(name: string, file: AsyncBuffer): Promise<ParquetFile> {
		await checkFile(name, file);
		let metadata: FileMetaData;
		try {
			metadata = await parquetMetadataAsync(file, { parsers });
		} catch {
			throw new ToolError(phrase('“{name}” is damaged: the list of what’s inside can’t be read.', { name }), 'Download or copy the file again.');
		}
		const hidden = metadata.row_groups.flatMap((group) => group.columns).filter((column) => !column.meta_data);
		if (hidden.length) throw new ToolError(phrase('Some columns of “{name}” are encrypted, so it can’t be opened here.', { name }), 'Save an unencrypted copy with the tool that holds its keys.');
		metadata = distinctNames(metadata);
		const { compressors } = await import('hyparquet-compressors');
		const scan = await parquetScan({ file, metadata: rawSchema(metadata), compressors, parsers, utf8: false });
		return new ParquetFile(metadata, parquetSchema(metadata), scan);
	}

	info(): ParquetInfo {
		const { metadata, tree } = this;
		const schema: SchemaRow[] = [];
		const list = (node: SchemaTree, depth: number) => {
			const shape = shapeOf(node);
			const repeated = node.element.repetition_type === 'REPEATED';
			const type = shape === 'leaf' ? leafType(node.element) : shape;
			schema.push({ name: node.element.name, depth, type: repeated ? `list of ${type}` : type, required: node.element.repetition_type === 'REQUIRED' });
			// Lists and maps have wrapper levels that say nothing to a reader.
			const inside = shape === 'list' ? [itemOf(node)] : shape === 'map' ? node.children[0]!.children : shape === 'variant' ? [] : node.children;
			for (const child of inside) list(child, depth + 1);
		};
		for (const child of tree.children) list(child, 0);

		const stored = new Map<string, StoredColumn>();
		const leaves = metadata.schema.filter((e) => e.type);
		for (const group of metadata.row_groups)
			group.columns.forEach(({ meta_data: column }, i) => {
				if (!column) return;
				const path = column.path_in_schema.join('.');
				let entry = stored.get(path);
				if (!entry) stored.set(path, (entry = { path, type: leaves[i] ? leafType(leaves[i]) : '', codecs: [], encodings: [], compressed: 0, uncompressed: 0, nulls: 0 }));
				if (!entry.codecs.includes(column.codec)) entry.codecs.push(column.codec);
				for (const encoding of column.encodings) if (!entry.encodings.includes(encoding)) entry.encodings.push(encoding);
				entry.compressed += Number(column.total_compressed_size);
				entry.uncompressed += Number(column.total_uncompressed_size);
				const nulls = column.statistics?.null_count;
				entry.nulls = entry.nulls === null || nulls === undefined ? null : entry.nulls + Number(nulls);
			});
		const total = (group: FileMetaData['row_groups'][number], of: 'total_compressed_size' | 'total_uncompressed_size') => group.columns.reduce((sum, c) => sum + Number(c.meta_data?.[of] ?? 0), 0);
		return {
			rows: Number(metadata.num_rows),
			columns: tree.children.map((child) => child.element.name),
			schema,
			stored: [...stored.values()],
			groups: metadata.row_groups.map((group) => ({ rows: Number(group.num_rows), compressed: total(group, 'total_compressed_size'), uncompressed: total(group, 'total_uncompressed_size') })),
			createdBy: metadata.created_by ?? '',
			version: metadata.version,
			metadata: (metadata.key_value_metadata ?? []).map(({ key, value }) => ({ key, value: value ?? '' }))
		};
	}

	private node(column: string): SchemaTree {
		const node = this.tree.children.find((child) => child.element.name === column);
		if (!node) throw new ToolError(phrase('There is no column “{column}”.', { column }));
		return node;
	}

	/** One array for each column. The range must stay inside a row group. */
	private async read(columns: string[], rowStart: number, rowEnd: number): Promise<DecodedArray[]> {
		try {
			return await Promise.all(columns.map((column) => this.scan.readColumn({ column, rowStart, rowEnd })));
		} catch (error) {
			const message = (error as Error).message;
			const codec = /unsupported compression codec: (\w+)/.exec(message)?.[1];
			if (codec) throw new ToolError(phrase('This file is compressed with {codec}, which can’t be opened here.', { codec }));
			throw new ToolError(
				phrase('Couldn’t read rows {from} to {to}. The file may be damaged, or use a Parquet feature that isn’t supported yet.', { from: (rowStart + 1).toLocaleString('en-US'), to: rowEnd.toLocaleString('en-US') }),
				message
			);
		}
	}

	/** The parts of a range that fall in each row group. */
	private *spans(start: number, end: number): Generator<[number, number]> {
		let first = 0;
		for (const group of this.metadata.row_groups) {
			const last = first + Number(group.num_rows);
			const from = Math.max(start, first);
			const to = Math.min(end, last);
			if (from < to) yield [from, to];
			first = last;
		}
	}

	async rows(columns: string[], start: number, count: number): Promise<ParquetRows> {
		const convert = columns.map((column) => converter(this.node(column), 'text'));
		const rows: ShownValue[][] = [];
		for (const [from, to] of this.spans(start, start + count)) {
			const data = await this.read(columns, from, to);
			for (let r = 0; r < to - from; r++)
				rows.push(columns.map((_, c): ShownValue => {
					const value: unknown = convert[c]!(data[c]![r]);
					if (value === null || typeof value === 'number') return value;
					if (value instanceof Binary) return { bytes: value.bytes.length };
					return cut(typeof value === 'object' ? JSON.stringify(value) : String(value));
				}));
		}
		return { columns, rows };
	}

	async export(columns: string[], format: 'csv' | 'json', progress: (rows: number) => void, signal?: AbortSignal): Promise<{ blob: Blob; rows: number }> {
		if (!columns.length) throw new ToolError('Choose at least one column.');
		const convert = columns.map((column) => converter(this.node(column), format === 'json' ? 'json' : 'text'));
		const writer = rowWriter(format);
		writer.head(columns);
		const most = Math.max(1000, Math.floor(CELLS / columns.length));
		for (const [first, last] of this.spans(0, Number(this.metadata.num_rows))) {
			for (let from = first; from < last; from += most) {
				signal?.throwIfAborted();
				const to = Math.min(last, from + most);
				const data = await this.read(columns, from, to);
				for (let r = 0; r < to - from; r++) {
					writer.row(columns.map((_, c) => {
						const value: unknown = convert[c]!(data[c]![r]);
						return value instanceof Binary ? value.bytes : value;
					}));
				}
				progress(writer.rows);
			}
		}
		return { blob: writer.end(), rows: writer.rows };
	}
}

export const blobBuffer = (blob: Blob): AsyncBuffer => ({ byteLength: blob.size, slice: (start, end) => blob.slice(start, end).arrayBuffer() });
