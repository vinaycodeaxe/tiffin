/**
 * Reads the pages of a Parquet column with hyparquet, after checking what each page claims. A few bytes can promise a
 * billion values, or text that unpacks to gigabytes, and hyparquet makes room for whatever a page says.
 */
import { phrase, ToolError } from '@tiffin/core';
import { readOffsetIndex, type AsyncBuffer, type ColumnChunk, type CompressionCodec, type Compressors, type DecodedArray, type PageHeader, type ParquetParsers, type SchemaTree } from 'hyparquet';
import { parquetHeader, readPage, type readColumn } from 'hyparquet/src/column.js';
import { convert } from 'hyparquet/src/convert.js';
import { deltaBinaryUnpack } from 'hyparquet/src/delta.js';
import { readRleBitPackedHybrid } from 'hyparquet/src/encoding.js';
import { getMaxDefinitionLevel, getMaxRepetitionLevel, isFlatColumn, isListLike } from 'hyparquet/src/schema.js';
import { readVarInt } from 'hyparquet/src/thrift.js';

type Pages = ReturnType<typeof readColumn>;
type Levels = NonNullable<Pages['definitionLevels']>;
type Version2 = NonNullable<PageHeader['data_page_header_v2']>;

export interface Reading {
	file: AsyncBuffer;
	compressors: Compressors;
	parsers: ParquetParsers;
	/** Bytes of memory: what decoding may still take, and what text keeps, as it stays in its page. The parts of a nested column share it. */
	budget: { left: number; kept: number };
}

/** Bytes of memory for each decoded value, as measured. Text and 64-bit integers are objects of their own. */
const COST: Record<string, number> = { INT64: 32, INT96: 100, BYTE_ARRAY: 144, FIXED_LEN_BYTE_ARRAY: 144 };
/** Values from a dictionary share its objects, but integers are made again. */
const costOf = (type: string, dictionary: boolean) => (dictionary && type !== 'INT64' ? 8 : (COST[type] ?? 8));

/**
 * Bytes of memory for each value of a nested column that's put together, by its repetition level: its place in a list,
 * and the lists and objects that start with it. All of them start at zero, and none of the lists at the highest level.
 */
function nestedCosts(path: SchemaTree[]): number[] {
	let level = getMaxRepetitionLevel(path);
	const costs = Array.from({ length: level + 1 }, () => 16);
	const add = (levels: number) => {
		for (let i = 0; i < levels; i++) costs[i]! += 140;
	};
	for (let i = path.length - 1; i > 0; i--) {
		const [parent, node] = [path[i - 1]!, path[i]!];
		const inside = node.children.length;
		if (inside && !isListLike(node) && !(inside === 1 && isListLike(parent))) add(level + 1);
		if (node.element.repetition_type === 'REPEATED') add(level--);
		// What holds several columns counts for the first of them only.
		if (parent.children[0] !== node) break;
	}
	return costs;
}

/** What only a version 2 page says about itself. */
const PLAIN_PAGE = { num_nulls: 0, repetition_levels_byte_length: 0, definition_levels_byte_length: 0 };

const bitsFor = (most: number) => 32 - Math.clz32(most);
const isDictionary = (encoding: string) => encoding === 'PLAIN_DICTIONARY' || encoding === 'RLE_DICTIONARY';

/**
 * Goes over Thrift data, the form of a Parquet file's footer and page headers, to see that all it lists is there.
 * hyparquet makes room for as many items as a list says it has before it reads the first.
 */
export function checkLists(view: DataView, offset = 0): void {
	const reader = { view, offset };
	const length = () => {
		const bytes = readVarInt(reader);
		if (bytes < 0 || bytes > view.byteLength - reader.offset) throw new Error(`thrift length of ${bytes} with ${view.byteLength - reader.offset} bytes left`);
		return bytes;
	};
	const pass = (type: number, listed = false): void => {
		if (type === 12) {
			for (let field: number; (field = view.getUint8(reader.offset++)) & 15; pass(field & 15)) if (field < 16) readVarInt(reader);
		} else if (type === 9) {
			const about = view.getUint8(reader.offset++);
			for (let left = about < 240 ? about >> 4 : length(); left > 0; left--) pass(about & 15, true);
		} else if (type === 8) {
			const bytes = length();
			reader.offset += bytes;
		} else if (type === 7) reader.offset += 8;
		else if (type > 3) while (view.getUint8(reader.offset++) & 128);
		// A field's own type says whether it's true or false. In a list, that takes a byte.
		else if (type === 3 || listed) reader.offset++;
	};
	pass(12);
}

/** The bytes that hold rows `from` to `to`, with the column's dictionary first, and the row its other pages start at. */
async function bytesFor(file: AsyncBuffer, chunk: ColumnChunk, from: number, to: number, rows: number): Promise<[bytes: ArrayBuffer, first: number]> {
	const meta = chunk.meta_data!;
	const start = Number(meta.dictionary_page_offset || meta.data_page_offset);
	if (!chunk.offset_index_offset || !chunk.offset_index_length || to - from === rows) return [await file.slice(start, start + Number(meta.total_compressed_size)), 0];
	const at = Number(chunk.offset_index_offset);
	const index = new DataView(await file.slice(at, at + chunk.offset_index_length));
	checkLists(index);
	const { page_locations: pages } = readOffsetIndex({ view: index, offset: 0 });
	const holding = (row: number) => pages.findLast((page) => Number(page.first_row_index) <= row) ?? pages[0]!;
	const [a, b] = [holding(from), holding(to - 1)];
	const parts = await Promise.all([file.slice(start, Number(pages[0]!.offset)), file.slice(Number(a.offset), Number(b.offset) + b.compressed_page_size)]);
	return [await new Blob(parts).arrayBuffer(), Number(a.first_row_index)];
}

/** A page's bytes without their compression, which a version 2 page starts after its levels. */
function unpack(bytes: Uint8Array, size: number, levels: number, codec: CompressionCodec, compressors: Compressors): Uint8Array {
	if (codec === 'UNCOMPRESSED') return bytes;
	if (size === levels) return bytes.subarray(0, size);
	const decompress = compressors[codec];
	if (!decompress) throw new Error(`parquet unsupported compression codec: ${codec}`);
	const values = decompress(bytes.subarray(levels), size - levels);
	if (values.length !== size - levels) throw new Error(`parquet page of ${values.length} bytes says it has ${size - levels}`);
	if (!levels) return values;
	const page = new Uint8Array(size);
	page.set(bytes.subarray(0, levels));
	page.set(values, levels);
	return page;
}

/** The levels that start at `offset` in a page. They say where rows and lists start, and which values are missing. */
function levelsAt(view: DataView, offset: number, most: number, values: number, length?: number): Levels {
	const levels = most > 255 ? new Uint32Array(values) : new Uint8Array(values);
	readRleBitPackedHybrid({ view, offset }, bitsFor(most), levels, length);
	return levels;
}

/** Integers stored as differences say how those are grouped. If that's a negative number, hyparquet never ends. */
function checkGroups({ view, offset }: { view: DataView; offset: number }): void {
	const reader = { view, offset };
	if (readVarInt(reader) < 0 || readVarInt(reader) < 0) throw new Error('parquet differences in groups that make no sense');
}

/**
 * Goes over a page as hyparquet will, and refuses a run of repeated values that's longer than the page: hyparquet would
 * write all of it. Gives the bytes that text takes when each value only says how it differs from the one before.
 */
function checkRuns(page: Uint8Array, header: PageHeader, v2: Version2 | undefined, type: string, path: SchemaTree[]): number {
	const { num_values: values, encoding } = (v2 ?? header.data_page_header)!;
	const view = new DataView(page.buffer, page.byteOffset, page.byteLength);
	const reader = { view, offset: 0 };
	const runs = (bits: number, length?: number) => {
		if (length === undefined) {
			length = view.getUint32(reader.offset, true);
			reader.offset += 4;
		}
		const end = reader.offset + length;
		for (let left = values; left > 0 && reader.offset < end; ) {
			const run = readVarInt(reader);
			const packed = run & 1;
			const count = (run >>> 1) * (packed ? 8 : 1);
			// Packed values come in eights, and take room in the file unless they have no bits.
			if (packed ? !bits && count > left + 7 : count > left) throw new Error(`parquet run of ${count} values in a page with ${left} left`);
			reader.offset += packed ? (count / 8) * bits : (bits + 7) >> 3;
			left -= count;
		}
		reader.offset = end;
	};
	const [repeats, depth] = [getMaxRepetitionLevel(path), getMaxDefinitionLevel(path)];
	if (repeats) runs(bitsFor(repeats), v2?.repetition_levels_byte_length);
	const levels = (reader.offset = v2?.repetition_levels_byte_length ?? reader.offset);
	if (depth) runs(bitsFor(depth), v2?.definition_levels_byte_length);

	if (encoding === 'RLE' || isDictionary(encoding)) {
		if (v2 ? encoding === 'RLE' : type === 'BOOLEAN') runs(1);
		else {
			const bits = view.getUint8(reader.offset++);
			if (bits || v2) runs(bits, page.length - reader.offset);
		}
	}
	if (encoding.startsWith('DELTA')) checkGroups(reader);
	if (encoding !== 'DELTA_BYTE_ARRAY') return 0;

	let present = values;
	if (v2 && isFlatColumn(path)) present -= v2.num_nulls;
	else if (depth) {
		present = 0;
		for (const level of levelsAt(view, levels, depth, values, v2?.definition_levels_byte_length)) if (level === depth) present++;
	}
	let text = 0;
	const lengths = new Int32Array(present);
	for (const part of ['repeated', 'own']) {
		checkGroups(reader);
		deltaBinaryUnpack(reader, present, lengths);
		for (const length of lengths) {
			if (length < 0) throw new Error(`parquet ${part} text of ${length} bytes`);
			text += length;
		}
	}
	return text;
}

function joined(parts: Levels[]): Levels {
	if (parts.length === 1) return parts[0]!;
	const length = parts.reduce((sum, part) => sum + part.length, 0);
	const all = parts[0] instanceof Uint32Array ? new Uint32Array(length) : new Uint8Array(length);
	let at = 0;
	for (const part of parts) {
		all.set(part, at);
		at += part.length;
	}
	return all;
}

/** The pages of one stored column that hold rows `from` to `to` of its row group, which has `rows`. */
export async function readPages(chunk: ColumnChunk, path: SchemaTree[], from: number, to: number, rows: number, { file, compressors, parsers, budget }: Reading): Promise<Pages> {
	const { type, codec, path_in_schema: pathInSchema } = chunk.meta_data!;
	if (chunk.file_path) throw new Error('parquet file_path not supported');
	const take = (bytes: number) => {
		budget.left -= bytes;
		if (!(budget.left >= 0)) throw new ToolError(phrase('“{name}” is too large to open safely on this device.', { name: path[1]!.element.name }));
	};
	// Pages are unpacked here, so hyparquet only ever sees plain ones.
	const decoder = { pathInSchema, schemaPath: path, element: path.at(-1)!.element, type, codec: 'UNCOMPRESSED' as const, parsers, utf8: false };
	const flat = isFlatColumn(path);
	const most = getMaxRepetitionLevel(path);
	const nested = nestedCosts(path);
	const [bytes, first] = await bytesFor(file, chunk, from, to, rows);
	const reader = { view: new DataView(bytes), offset: 0 };
	const data: DecodedArray[] = [];
	const definitions: Levels[] = [];
	const repetitions: Levels[] = [];
	let dictionary: DecodedArray | undefined;
	let skipped = first;
	let row = first;
	// With lists, the last row can go on in the next page, until another one starts.
	while (reader.offset < bytes.byteLength - 1 && (most ? row <= to : row < to)) {
		checkLists(reader.view, reader.offset);
		const header = parquetHeader(reader);
		const stored = new Uint8Array(bytes, reader.offset, header.compressed_page_size);
		reader.offset += stored.length;
		const v2 = header.type === 'DATA_PAGE_V2' ? header.data_page_header_v2 : undefined;
		const isData = header.type === 'DATA_PAGE' || !!v2;
		const about = isData ? (v2 ?? header.data_page_header) : header.type === 'DICTIONARY_PAGE' ? header.dictionary_page_header : undefined;
		if (!about) throw new Error(`parquet unsupported page type: ${header.type}`);
		const { num_values: values } = about;
		const size = header.uncompressed_page_size;
		const { num_nulls: nulls, repetition_levels_byte_length: repeated, definition_levels_byte_length: defined } = v2 ?? PLAIN_PAGE;
		const levels = repeated + defined;
		// A damaged header can leave one of these out, or make it negative.
		if (![values, size, nulls, values - nulls, repeated, defined, size - levels].every((count) => count >= 0)) throw new Error('parquet page header makes no sense');
		if (!most && isData && row + values <= from) {
			skipped = row += values;
			continue;
		}
		const { left } = budget;
		take(2 * size + values * costOf(type, isData && isDictionary(about.encoding)));
		// hyparquet makes room for these values as long as the footer says they are.
		if (about.encoding === 'BYTE_STREAM_SPLIT') take(values * (decoder.element.type_length ?? 0));
		const plain = unpack(stored, size, levels, v2?.is_compressed === false ? 'UNCOMPRESSED' : codec, compressors);
		const grown = isData ? checkRuns(plain, header, v2, type, path) : 0;
		take(2 * grown);
		const view = new DataView(plain.buffer, plain.byteOffset, plain.byteLength);
		if (isData && !flat) {
			const start = row;
			const repeats = most ? levelsAt(view, 0, most, values, v2?.repetition_levels_byte_length) : [];
			let cost = 0;
			for (let i = 0; i < values; i++) {
				// Zero starts a new row. There are no levels if nothing repeats.
				const level = repeats[i] ?? 0;
				if (!level) row++;
				if (row > from && row <= to) cost += nested[level] ?? 0;
			}
			// The whole page belongs to rows before the wanted ones, so nothing of it is kept.
			if (row <= from) {
				budget.left = left;
				continue;
			}
			take(cost);
			// After such pages, the first row left can be the end of one.
			if (!data.length && start > first) skipped = repeats[0] ? start - 1 : start;
		}
		if (type.endsWith('BYTE_ARRAY')) budget.kept += size + grown;
		const page = readPage(
			{ view, offset: 0 },
			{ ...header, compressed_page_size: plain.length, data_page_header_v2: v2 && { ...v2, is_compressed: false } },
			decoder, dictionary, 0
		);
		const found = page.data!;
		if (!isData) dictionary = convert(found, decoder);
		else {
			data.push(found);
			if (flat) row += found.length;
			else {
				definitions.push(page.definitionLevels!);
				repetitions.push(page.repetitionLevels!);
			}
		}
	}
	return flat ? { data, skipped } : { data, skipped, numRows: row - skipped, definitionLevels: joined(definitions), repetitionLevels: joined(repetitions) };
}
