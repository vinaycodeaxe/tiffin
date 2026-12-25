/**
 * Parquet files: their schema, row groups and compression, and rows a page at a time. Only the footer and the
 * parts that hold the wanted rows and columns are read. hyparquet decodes pages, once parquet-pages.ts has checked
 * them, and puts nested values together. Single values are converted here, because decimals, 64-bit integers and
 * microseconds don't survive JavaScript's own types.
 */
import { phrase, ToolError } from '@tiffin/core';
import { flatten, parquetMetadata, parquetSchema, type AsyncBuffer, type Compressors, type DecodedArray, type FileMetaData, type RowGroup, type SchemaElement, type SchemaTree } from 'hyparquet';
import { DEFAULT_PARSERS } from 'hyparquet/src/convert.js';
import { markGeoColumns } from 'hyparquet/src/geoparquet.js';
import { assembleAsync } from 'hyparquet/src/rowgroup.js';
import { getTreePath } from 'hyparquet/src/schema.js';
import { checkLists, readPages } from './parquet-pages';
import { base64, cut, goneMessage, rowWriter, SHOWN, type ShownValue } from './row-export';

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

/**
 * What's left of a cell on screen, in characters. Values that wouldn't be seen aren't converted, as a small file can
 * repeat a long text any number of times. It's never less than what's really left, or a value could look complete.
 */
interface Space {
	left: number;
}

/** Bytes that hold more characters than a cell shows, as text and as Base64. */
const ENOUGH = 6 * SHOWN;

/** Marks bytes that are shown as a size and exported as Base64. */
class Binary {
	constructor(readonly bytes: Uint8Array, private readonly space?: Space) {}
	toJSON() {
		return base64(this.space ? this.bytes.subarray(0, ENOUGH) : this.bytes);
	}
}

/** One value for a cell. A long text loses its end, but not all that's too much, so that the cell is still cut. */
function fit(value: Json, space?: Space): Json {
	if (space && value instanceof Binary) space.left -= value.bytes.length;
	if (!space || typeof value !== 'string') return value;
	const start = value.slice(0, SHOWN + 1);
	space.left -= start.length;
	return start;
}

/** Every item converted, or as many as there's space for. Each takes at least one character, besides any text in it. */
function each<T>(items: ArrayLike<T>, convert: (item: T) => Json, space?: Space): Json[] {
	const made: Json[] = [];
	for (let i = 0; i < items.length && !(space && space.left < 0); i++) {
		made.push(convert(items[i]!));
		if (space) space.left--;
	}
	return made;
}

/** The same for an object, whose names have to be in the order that JSON puts them in. */
const parts = (names: string[], convert: (name: string) => Json, space?: Space): Json =>
	Object.fromEntries(each(names, (name) => [fit(name, space), convert(name)], space) as [string, Json][]);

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
const RAW = new Set(['DECIMAL', 'DATE', 'TIME', 'TIME_MILLIS', 'TIME_MICROS', 'TIMESTAMP', 'TIMESTAMP_MILLIS', 'TIMESTAMP_MICROS', 'INTEGER', 'UINT_64', 'UINT_32', 'INTERVAL', 'BSON', 'UUID', 'ENUM', 'GEOMETRY', 'GEOGRAPHY']);

function leaf(e: SchemaElement, mode: Mode, space?: Space): Convert {
	const big = (value: unknown) => BigInt(value as number | bigint);
	const wrap = (convert: (value: never) => unknown): Convert => (value) => (value === null || value === undefined ? null : (convert(value as never) as Json));
	/** On screen, the start of a long text, up to the end of a character. */
	const start = (value: Uint8Array) => {
		if (!space || value.length <= ENOUGH) return value;
		let end = ENOUGH;
		while ((value[end]! & 0xc0) === 0x80) end--;
		return value.subarray(0, end);
	};
	const bytes = (value: Uint8Array | string) => {
		if (typeof value === 'string') return value;
		// Older writers leave text unmarked. Bytes that read as text are text. On screen, their start decides.
		if (e.type === 'BYTE_ARRAY' && kindOf(e) === undefined) {
			try {
				const text = strict.decode(start(value));
				if (!/[\0-\x08\x0e-\x1f\x7f]/.test(text)) return text;
			} catch {
				// Binary after all.
			}
		}
		return new Binary(value, space);
	};
	switch (kindOf(e)) {
		case 'DECIMAL': {
			const { scale } = decimalOf(e);
			return wrap((value: number | bigint | Uint8Array) => {
				// No real decimal is this long, and working out its digits could take minutes.
				if (value instanceof Uint8Array && value.length > 1000) return new Binary(value, space);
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
		case 'ENUM': return wrap((value: Uint8Array | string) => (typeof value === 'string' ? value : lenient.decode(start(value))));
		case 'GEOMETRY': case 'GEOGRAPHY':
			return wrap((value: Uint8Array) => {
				// Four bytes can stand for a ring, which takes 60 bytes of memory.
				if (value.length > (space ? 1_000_000 : 100_000_000)) return new Binary(value, space);
				try {
					return generic(DEFAULT_PARSERS.geometryFromBytes(value), space);
				} catch {
					return new Binary(value, space);
				}
			});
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

/** With `space`, for a cell on screen: only as much as there's space for. */
function converter(node: SchemaTree, mode: Mode, space?: Space): Convert {
	const shape = shapeOf(node);
	const empty = (value: unknown) => value === null || value === undefined;
	const within = (value: unknown) => value as Record<string, unknown>;
	let one: Convert;
	if (shape === 'leaf') {
		const convert = leaf(node.element, mode, space);
		one = (value) => fit(convert(value), space);
	} else if (shape === 'variant') one = (value) => generic(value, space);
	else if (shape === 'list') {
		const item = converter(itemOf(node), mode, space);
		one = (value) => (empty(value) ? null : each(value as ArrayLike<unknown>, item, space));
	} else if (shape === 'map') {
		const item = converter(node.children[0]!.children[1]!, mode, space);
		one = (value) => (empty(value) ? null : parts(Object.keys(within(value)), (key) => item(within(value)[key]), space));
	} else {
		const fields = Object.fromEntries(node.children.map((child) => [child.element.name, converter(child, mode, space)]));
		const names = Object.keys(fields);
		one = (value) => (empty(value) ? null : parts(names, (name) => fields[name]!(within(value)[name]), space));
	}
	return node.element.repetition_type === 'REPEATED' ? (value) => (empty(value) ? null : each(value as ArrayLike<unknown>, one, space)) : one;
}

/** Values with a type of their own in every row (Variant), or that hyparquet has already converted (GeoJSON). */
function generic(value: unknown, space?: Space): Json {
	if (Array.isArray(value)) return each<unknown>(value, (item) => generic(item, space), space);
	if (value instanceof Date) return fit(value.toISOString(), space);
	if (value instanceof Uint8Array) return fit(new Binary(value, space) as unknown as Json, space);
	if (typeof value === 'object' && value !== null) return parts(Object.keys(value), (key) => generic((value as Record<string, unknown>)[key], space), space);
	return fit(typeof value === 'bigint' ? integer(value) : ((value ?? null) as Json), space);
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
		/** The last number tried after each name. A file can have thousands of columns with one name. */
		const taken = new Map<string, number>();
		for (const child of node.children) {
			const { name } = child.element;
			let own = name;
			for (let n = taken.get(name) ?? 1; taken.has(own); taken.set(name, n)) own = `${name} ${++n}`;
			repeated ||= own !== name;
			taken.set(own, 1);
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
	...DEFAULT_PARSERS,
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

/** The list of what's inside, which is at the end. */
async function readFooter(file: AsyncBuffer): Promise<FileMetaData> {
	const end = file.byteLength - 8;
	const start = end - new DataView(await file.slice(end, end + 4)).getUint32(0, true);
	if (start < 4) throw new Error('parquet footer is longer than its file');
	const footer = await file.slice(start, file.byteLength);
	checkLists(new DataView(footer));
	const metadata = parquetMetadata(footer, { parsers, geoparquet: false });
	const { schema, row_groups: groups } = metadata;
	// Damage can take a name away or make a number negative, and looking for map columns would then never end.
	if (schema.some((e) => e.name === undefined || (e.num_children ?? 0) < 0 || !(Math.abs(decimalOf(e).scale) <= 1000)) || [metadata, ...groups].some(({ num_rows: rows }) => !(rows >= 0)))
		throw new Error('parquet footer makes no sense');
	markGeoColumns(schema, metadata.key_value_metadata);
	return metadata;
}

/** Values decoded at once in an export, with those in lists. Row groups larger than this are read in parts. */
const VALUES = 4_000_000;
/**
 * The memory that reading may take, in bytes. A part of an export gets the most. So can a column on screen, as one page
 * can hold millions of rows. But there, a small file gets only the least, or 1,000 times its size: one that needs more
 * was made to fill the memory, and opening it should do no harm.
 */
const ROOM = { least: 300_000_000, most: 1_500_000_000 };

/** Rows `from` to `to` of a row group, and the position of its first row in the file. */
interface Span {
	group: RowGroup;
	first: number;
	from: number;
	to: number;
}

export class ParquetFile {
	private described?: ParquetInfo;
	/** The columns on screen, so that ticking one more reads only that one. */
	private page = { rows: '', cells: new Map<string, ShownValue[]>() };

	private constructor(
		private readonly file: AsyncBuffer,
		private readonly metadata: FileMetaData,
		private readonly tree: SchemaTree,
		/** As hyparquet should see it. */
		private readonly raw: SchemaTree,
		private readonly compressors: Compressors
	) {}

	static async open(name: string, file: AsyncBuffer): Promise<ParquetFile> {
		await checkFile(name, file);
		const { codecs } = await import('./parquet-codecs');
		try {
			let metadata = await readFooter(file);
			const hidden = metadata.row_groups.flatMap((group) => group.columns).filter((column) => !column.meta_data);
			if (hidden.length) throw new ToolError(phrase('Some columns of “{name}” are encrypted, so it can’t be opened here.', { name }), 'Save an unencrypted copy with the tool that holds its keys.');
			metadata = distinctNames(metadata);
			const opened = new ParquetFile(file, metadata, parquetSchema(metadata), parquetSchema(rawSchema(metadata)), codecs);
			// Looks at every part of the list, so that damage shows here.
			opened.info();
			return opened;
		} catch (error) {
			if (error instanceof ToolError) throw error;
			throw new ToolError(phrase('“{name}” is damaged: the list of what’s inside can’t be read.', { name }), 'Download or copy the file again.');
		}
	}

	info(): ParquetInfo {
		return (this.described ??= this.describe());
	}

	private describe(): ParquetInfo {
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

	/** Large files may take more, up to 20 times their size. */
	private room(onScreen = false): { left: number } {
		const size = this.file.byteLength;
		return { left: Math.max(onScreen ? Math.min(Math.max(ROOM.least, 1000 * size), ROOM.most) : ROOM.most, 20 * size) };
	}

	/**
	 * A column's values, as hyparquet gives them. Read one column at a time, as the pages of many can fill the memory.
	 * What this one keeps is taken from `room`.
	 */
	private async read(column: string, { group, first, from, to }: Span, room: { left: number }): Promise<DecodedArray> {
		try {
			const { file, compressors, raw } = this;
			const budget = { left: room.left, kept: 0 };
			const groupRows = Number(group.num_rows);
			const chunks = group.columns.filter(({ meta_data: meta }) => meta!.path_in_schema[0] === column);
			// Before any reading starts, in case one of them doesn't exist.
			const paths = chunks.map(({ meta_data: meta }) => getTreePath(raw, meta!.path_in_schema));
			const asyncColumns = chunks.map((chunk, i) => ({
				pathInSchema: chunk.meta_data!.path_in_schema,
				data: readPages(chunk, paths[i]!, from, to, groupRows, { file, compressors, parsers, budget })
			}));
			const { asyncColumns: [whole] } = assembleAsync({ groupStart: 0, groupRows, selectStart: from, selectEnd: to, asyncColumns }, raw, parsers);
			const { data, skipped } = await whole!.data;
			// A copy, so that the pages these rows came in don't stay in memory.
			const values = flatten(data).slice(from - skipped, to - skipped);
			if (values.length !== to - from) throw new Error(`parquet column has ${values.length} of these rows`);
			room.left -= budget.kept;
			return values;
		} catch (error) {
			if (error instanceof ToolError) throw error;
			const message = (error as Error).message;
			const codec = /unsupported compression codec: ([A-Z]\w+)/.exec(message)?.[1];
			if (codec) throw new ToolError(phrase('This file is compressed with {codec}, which can’t be opened here.', { codec }));
			throw new ToolError(phrase('Couldn’t read rows {from} to {to}. The file may be damaged, or use a Parquet feature that isn’t supported yet.', { from: (first + from + 1).toLocaleString('en-US'), to: (first + to).toLocaleString('en-US') }));
		}
	}

	/** The parts of a range that fall in each row group. */
	private *spans(start: number, end: number): Generator<Span> {
		let first = 0;
		for (const group of this.metadata.row_groups) {
			const rows = Number(group.num_rows);
			const from = Math.max(start - first, 0);
			const to = Math.min(end - first, rows);
			if (from < to) yield { group, first, from, to };
			first += rows;
		}
	}

	async rows(columns: string[], start: number, count: number): Promise<ParquetRows> {
		const spans = [...this.spans(start, start + count)];
		const rows = `${start} ${count}`;
		if (this.page.rows !== rows) this.page = { rows, cells: new Map() };
		const { cells } = this.page;
		for (const column of columns) {
			if (cells.has(column)) continue;
			const space = { left: 0 };
			const convert = converter(this.node(column), 'text', space);
			const values: ShownValue[] = [];
			for (const span of spans)
				for (const value of await this.read(column, span, this.room(true))) {
					space.left = SHOWN;
					values.push(shown(convert(value)));
				}
			cells.set(column, values);
		}
		const total = spans.reduce((sum, { from, to }) => sum + to - from, 0);
		return { columns, rows: Array.from({ length: total }, (_, r) => columns.map((column) => cells.get(column)![r] ?? null)) };
	}

	async export(columns: string[], format: 'csv' | 'json', progress: (rows: number) => void, safe = true): Promise<{ blob: Blob; rows: number }> {
		if (!columns.length) throw new ToolError('Choose at least one column.');
		const convert = columns.map((column) => converter(this.node(column), format === 'json' ? 'json' : 'text'));
		const writer = rowWriter(format, { safe });
		writer.head(columns);
		const chosen = new Set(columns);
		for (const span of this.spans(0, Number(this.metadata.num_rows))) {
			let values = 0;
			for (const { meta_data: meta } of span.group.columns) if (chosen.has(meta!.path_in_schema[0]!)) values += Number(meta!.num_values ?? 0);
			const most = Math.max(1000, Math.floor((VALUES / values) * Number(span.group.num_rows)));
			for (let { from } = span; from < span.to; from += most) {
				const to = Math.min(span.to, from + most);
				const room = this.room();
				const data: DecodedArray[] = [];
				for (const column of columns) data.push(await this.read(column, { ...span, from, to }, room));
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

function shown(value: unknown): ShownValue {
	if (value === null || typeof value === 'number') return value;
	if (value instanceof Binary) return { bytes: value.bytes.length };
	return cut(typeof value === 'object' ? JSON.stringify(value) : String(value));
}

export const blobBuffer = (blob: Blob): AsyncBuffer => ({
	byteLength: blob.size,
	slice: (start, end) => blob.slice(start, end).arrayBuffer().catch((error: Error) => {
		throw /^Not(?:Readable|Found)Error$/.test(error.name) ? new ToolError(goneMessage) : error;
	})
});
