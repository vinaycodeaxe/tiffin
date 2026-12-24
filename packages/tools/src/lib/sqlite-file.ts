/**
 * A SQLite database file, opened read-only. SQLite asks for the pages it needs and gets them straight from the
 * picked file, so a large database never has to fit in memory, and nothing here can write to it.
 */
import { phrase, sniffMime, ToolError, uiLabel } from '@tiffin/core';
import { loadSqlite, quote, type Sqlite } from './sqlite';
import { safeCell } from './table';

/** Synchronous reads: SQLite can't wait. In a worker, see blobPages(). */
export interface PageSource {
	size: number;
	read(start: number, length: number): Uint8Array;
}

const BLOCK = 64 * 1024;
const BLOCKS = 512;

/** Reads a Blob in blocks, keeping the last 32 MB. For workers: only they have synchronous file readers. */
export function blobPages(blob: Blob): PageSource {
	const reader = new (globalThis as unknown as { FileReaderSync: new () => { readAsArrayBuffer(blob: Blob): ArrayBuffer } }).FileReaderSync();
	return cachedPages(blob.size, (start, end) => new Uint8Array(reader.readAsArrayBuffer(blob.slice(start, end))));
}

export function cachedPages(size: number, load: (start: number, end: number) => Uint8Array): PageSource {
	const blocks = new Map<number, Uint8Array>();
	const block = (index: number) => {
		let data = blocks.get(index);
		if (data) blocks.delete(index);
		else {
			data = load(index * BLOCK, Math.min(size, (index + 1) * BLOCK));
			if (blocks.size >= BLOCKS) blocks.delete(blocks.keys().next().value!);
		}
		blocks.set(index, data);
		return data;
	};
	return {
		size,
		read(start, length) {
			const out = new Uint8Array(Math.max(0, Math.min(length, size - start)));
			for (let done = 0; done < out.length; ) {
				const at = start + done;
				const piece = block(Math.floor(at / BLOCK)).subarray(at % BLOCK, (at % BLOCK) + out.length - done);
				if (!piece.length) throw new Error('The file ended early.');
				out.set(piece, done);
				done += piece.length;
			}
			return out;
		}
	};
}

const MAGIC = 'SQLite format 3\0';
const u16 = (b: Uint8Array, o: number) => (b[o]! << 8) | b[o + 1]!;
const u32 = (b: Uint8Array, o: number) => ((b[o]! << 24) | (b[o + 1]! << 16) | (b[o + 2]! << 8) | b[o + 3]!) >>> 0;

export interface DatabaseHeader {
	pageSize: number;
	/** Recent changes go to a separate -wal file first. */
	wal: boolean;
}

export function readHeader(file: PageSource, name: string): DatabaseHeader {
	if (!file.size) throw new ToolError(phrase('“{name}” is empty.', { name }));
	const head = file.read(0, 512);
	if (String.fromCharCode(...head.subarray(0, 16)) !== MAGIC) {
		// Encrypted files start with random bytes, though some leave bytes 21–23 of the header readable.
		const known = !['application/octet-stream', 'text/plain'].includes(sniffMime(head));
		const text = !head.includes(0) && !/[^\x09\x0a\x0d\x20-\x7e]/.test(String.fromCharCode(...head.subarray(0, 64)));
		const visible = head[21] === 64 && head[22] === 32 && head[23] === 32;
		if (visible || (!known && !text && file.size >= 512 && file.size % 512 === 0 && new Set(head.subarray(0, 16)).size > 10))
			throw new ToolError(phrase('“{name}” looks encrypted, for example with SQLCipher. It can’t be opened here.', { name }), 'Use the app that made it to save or export an unencrypted copy.');
		throw new ToolError(phrase('“{name}” isn’t a SQLite database.', { name }), 'Database files usually end in .db, .sqlite or .sqlite3.');
	}
	const size = u16(head, 16);
	const pageSize = size === 1 ? 65_536 : size;
	if (pageSize < 512 || pageSize & (pageSize - 1)) throw new ToolError(phrase('“{name}” is damaged: its first page can’t be read.', { name }));
	// The official WebAssembly build of SQLite leaves UTF-16 out, and would call these files malformed.
	if (u32(head, 56) > 1)
		throw new ToolError(phrase('“{name}” stores its text as UTF-16, which can’t be opened here.', { name }), 'Copy it into a new database with the sqlite3 command line (.dump, then .read). New databases use UTF-8.');
	return { pageSize, wal: head[18] === 2 || head[19] === 2 };
}

export interface WalPages {
	/** Page number → where its newest committed version starts in the -wal file. */
	pages: Map<number, number>;
	/** Pages in the database once these changes are in. */
	size: number;
}

/** Committed changes in a write-ahead log. Frames after the last commit, or that fail a checksum, don't count. */
export function readWal(wal: PageSource, pageSize: number): WalPages | null {
	if (wal.size < 32) return wal.size ? null : { pages: new Map(), size: 0 };
	const head = wal.read(0, 32);
	const magic = u32(head, 0);
	const walPage = u32(head, 8);
	if ((magic !== 0x377f0682 && magic !== 0x377f0683) || (walPage === 1 ? 65_536 : walPage) !== pageSize) return null;
	const little = magic === 0x377f0682;
	let s0 = 0;
	let s1 = 0;
	const sum = (bytes: Uint8Array) => {
		const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
		for (let i = 0; i < bytes.length; i += 8) {
			s0 = (s0 + view.getUint32(i, little) + s1) >>> 0;
			s1 = (s1 + view.getUint32(i + 4, little) + s0) >>> 0;
		}
	};
	sum(head.subarray(0, 24));
	if (s0 !== u32(head, 24) || s1 !== u32(head, 28)) return null;
	const result: WalPages = { pages: new Map(), size: 0 };
	let pending: [number, number][] = [];
	for (let at = 32; at + 24 + pageSize <= wal.size; at += 24 + pageSize) {
		const frame = wal.read(at, 24 + pageSize);
		// A log is reused from the start: frames with an older salt are left over from before.
		if (u32(frame, 8) !== u32(head, 16) || u32(frame, 12) !== u32(head, 20)) break;
		sum(frame.subarray(0, 8));
		sum(frame.subarray(24));
		if (s0 !== u32(frame, 16) || s1 !== u32(frame, 20)) break;
		pending.push([u32(frame, 0), at + 24]);
		const commit = u32(frame, 4);
		if (!commit) continue;
		for (const [page, offset] of pending) result.pages.set(page, offset);
		pending = [];
		result.size = commit;
	}
	return result;
}

/** The database as SQLite should see it: committed log pages on top, and marked as having no log to look for. */
function merged(file: PageSource, header: DatabaseHeader, wal: PageSource | undefined, log: WalPages | null): PageSource {
	const { pageSize } = header;
	return {
		size: log?.size ? log.size * pageSize : file.size,
		read(start, length) {
			const out = new Uint8Array(length);
			let filled = 0;
			for (let at = start; at < start + length; ) {
				const page = Math.floor(at / pageSize);
				const within = at - page * pageSize;
				const take = Math.min(pageSize - within, start + length - at);
				const from = log?.pages.get(page + 1);
				const data = from !== undefined && wal ? wal.read(from + within, take) : file.read(at, take);
				out.set(data, at - start);
				filled += data.length;
				if (data.length < take) break;
				at += take;
			}
			if (header.wal || log?.pages.size) for (const at of [18, 19]) if (at >= start && at < start + filled) out[at - start] = 1;
			return out.subarray(0, filled);
		}
	};
}

type Pointer = number;
interface Stmt {
	pointer: Pointer;
	columnCount: number;
	bind(values: unknown[]): Stmt;
	step(): boolean;
	get(into: unknown[]): unknown[];
	getColumnNames(into: string[]): string[];
	finalize(): void;
}
interface OpenDb {
	pointer: Pointer;
	prepare(sql: string): Stmt;
	close(): void;
}
/** The parts of the official WASM build used here, which its own types leave as `any`. */
interface Api extends Sqlite {
	oo1: { DB: new (options: string | { filename: string; flags: string; vfs: string }, mode?: string) => OpenDb } & Sqlite['oo1'];
	capi: Record<string, number> & {
		sqlite3_io_methods: new () => Struct;
		sqlite3_vfs: { new (pointer?: Pointer): Struct };
		sqlite3_file: { new (pointer: Pointer): Struct; structInfo: { sizeof: number } };
		sqlite3_vfs_find(name: string | null): Pointer;
		sqlite3_sql(stmt: Stmt): string;
		sqlite3_stmt_readonly(stmt: Stmt): number;
		sqlite3_set_authorizer(db: OpenDb, check: (context: Pointer, action: number, a: string | null, b: string | null) => number, context: Pointer): number;
		sqlite3_progress_handler(db: OpenDb, steps: number, stop: ((context: Pointer) => number) | 0, context: Pointer): void;
	};
	wasm: {
		heap8u(): Uint8Array;
		poke32(at: Pointer, value: number): void;
		poke64(at: Pointer, value: bigint): void;
		poke(at: Pointer, value: number | bigint, type: string): void;
		cstrToJs(at: Pointer): string;
		cstrncpy(to: Pointer, from: Pointer, max: number): number;
	};
	vfs: { installVfs(options: object): void };
}
interface Struct {
	pointer: Pointer;
	dispose(): void;
	[member: string]: unknown;
}

const VFS = 'tiffin-readonly';
/** Files SQLite can open by name through the read-only VFS. Only open databases are in it. */
const mounted = new Map<string, PageSource>();
const open = new Map<Pointer, PageSource>();
let installed = false;

/** Files that can only be read. Everything that would write, lock or delete says no. */
function installReadOnly(sqlite3: Api): void {
	if (installed) return;
	installed = true;
	const { capi, wasm } = sqlite3;
	const io = new capi.sqlite3_io_methods();
	io.$iVersion = 1;
	const refuse = () => capi.SQLITE_READONLY!;
	const accept = () => 0;
	sqlite3.vfs.installVfs({
		io: {
			struct: io,
			methods: {
				xClose: (file: Pointer) => (open.delete(file), 0),
				xRead(file: Pointer, to: Pointer, length: number, offset: bigint) {
					try {
						const data = open.get(file)!.read(Number(offset), length);
						const heap = wasm.heap8u();
						heap.set(data, Number(to));
						if (data.length === length) return 0;
						heap.fill(0, Number(to) + data.length, Number(to) + length);
						return capi.SQLITE_IOERR_SHORT_READ!;
					} catch {
						return capi.SQLITE_IOERR!;
					}
				},
				xFileSize: (file: Pointer, to: Pointer) => (wasm.poke64(to, BigInt(open.get(file)!.size)), 0),
				xWrite: refuse, xTruncate: refuse, xSync: accept, xLock: accept, xUnlock: accept,
				xCheckReservedLock: (_file: Pointer, to: Pointer) => (wasm.poke32(to, 0), 0),
				xFileControl: () => capi.SQLITE_NOTFOUND!,
				xSectorSize: () => 4096,
				// Immutable: no locks and no looking for journals.
				xDeviceCharacteristics: () => 0x2000
			}
		}
	});
	const vfs = new capi.sqlite3_vfs();
	const standard = new capi.sqlite3_vfs(capi.sqlite3_vfs_find(null));
	vfs.$iVersion = 2;
	vfs.$szOsFile = capi.sqlite3_file.structInfo.sizeof;
	vfs.$mxPathname = 512;
	vfs.$xRandomness = standard.$xRandomness;
	vfs.$xSleep = standard.$xSleep;
	standard.dispose();
	sqlite3.vfs.installVfs({
		vfs: {
			struct: vfs,
			name: VFS,
			methods: {
				xOpen(_vfs: Pointer, name: Pointer, file: Pointer, flags: number, outFlags: Pointer) {
					const source = name ? mounted.get(wasm.cstrToJs(name)) : undefined;
					if (!source) return capi.SQLITE_CANTOPEN!;
					open.set(file, source);
					const handle = new capi.sqlite3_file(file);
					handle.$pMethods = io.pointer;
					handle.dispose();
					if (outFlags) wasm.poke32(outFlags, flags);
					return 0;
				},
				xAccess: (_vfs: Pointer, _name: Pointer, _flags: number, to: Pointer) => (wasm.poke32(to, 0), 0),
				xDelete: () => capi.SQLITE_IOERR_DELETE!,
				xFullPathname: (_vfs: Pointer, name: Pointer, max: number, to: Pointer) => (wasm.cstrncpy(to, name, max) < max ? 0 : capi.SQLITE_CANTOPEN!),
				xCurrentTime: (_vfs: Pointer, to: Pointer) => (wasm.poke(to, 2_440_587.5 + Date.now() / 86_400_000, 'double'), 0),
				xCurrentTimeInt64: (_vfs: Pointer, to: Pointer) => (wasm.poke(to, BigInt(210_866_760_000_000 + Date.now()), 'i64'), 0),
				xGetLastError: () => 0
			}
		}
	});
}

/** A value as the page shows it. Big integers stay exact as text, and binary data is only described. */
export type SqlValue = string | number | null | { bytes: number };

export interface ColumnInfo {
	name: string;
	type: string;
	notNull: boolean;
	/** Position in the primary key, from 1, or 0. */
	key: number;
	/** The default, as SQL. */
	fallback: string | null;
	generated: boolean;
}

export interface TableInfo {
	name: string;
	kind: 'table' | 'view' | 'virtual' | 'shadow';
	columns: ColumnInfo[];
	/** Why the table can't be read, such as a missing extension. */
	problem?: string;
}

export interface SchemaItem {
	type: 'table' | 'view' | 'index' | 'trigger';
	name: string;
	/** The table an index or trigger belongs to. */
	table: string;
	/** Empty for indexes SQLite made itself, for UNIQUE and PRIMARY KEY. */
	sql: string;
}

export interface DatabaseInfo {
	tables: TableInfo[];
	schema: SchemaItem[];
	pageSize: number;
	version: string;
	/** 'none': not in that mode. 'missing': its log wasn't given, so recent changes may be. */
	log: 'none' | 'missing' | 'empty' | 'applied';
	/** Pages taken from the log. */
	logPages: number;
}

export interface Rows {
	columns: string[];
	rows: SqlValue[][];
	more: boolean;
}

/** Longer text is cut for display only. Exports always have all of it. */
const SHOWN = 1000;
const MAX_EXPORT = 500 * 1024 * 1024;

// SQLITE_READ, SELECT, FUNCTION and RECURSIVE. Then DELETE, INSERT and UPDATE, which full-text and R-Tree tables
// prepare for themselves just to be read: check() refuses them in a query, and the file can't be written anyway.
const READS = new Set([20, 21, 31, 33, 9, 18, 23]);
const PRAGMAS = /^(?:data_version|table_x?info|table_list|index_(?:list|x?info)|foreign_key_(?:list|check)|database_list|collation_list|function_list|module_list|pragma_list|compile_options|quick_check|integrity_check|encoding|page_(?:size|count)|freelist_count|user_version|application_id|schema_version|journal_mode|auto_vacuum)$/i;

export const readOnlyMessage = uiLabel('Only queries that read run here, such as SELECT. The file never changes.');

function friendly(error: unknown): Error {
	if (error instanceof ToolError) return error;
	const message = (error as Error).message.replace(/^SQLITE_\w+: sqlite3 result code \d+: /, '');
	if (/not authorized|authorization denied|readonly database|attempt to write/i.test(message)) return new ToolError(readOnlyMessage);
	if (/disk image is malformed|SQLITE_CORRUPT|malformed database schema|disk I\/O error|not a database/i.test(message))
		return new ToolError('Part of this database is damaged, so that can’t be read.', 'Other tables may still open. The recovery tool that comes with SQLite can save more.');
	const module = /no such module: (\S+)/.exec(message);
	if (module) return new ToolError(phrase('This table needs the SQLite extension “{name}”, which isn’t included here.', { name: module[1]! }), 'Other tables still work.');
	if (/interrupted/i.test(message)) return new ToolError('Stopped: this was taking too long.');
	if (/prepare empty SQL/i.test(message)) return new ToolError('Write a query first.');
	return new Error(message);
}

export class DatabaseFile {
	private constructor(
		private readonly sqlite3: Api,
		private readonly db: OpenDb,
		private readonly path: string,
		private readonly facts: Pick<DatabaseInfo, 'pageSize' | 'log' | 'logPages'>
	) {}

	static async open(name: string, file: PageSource, wal?: PageSource): Promise<DatabaseFile> {
		const header = readHeader(file, name);
		const log = wal ? readWal(wal, header.pageSize) : null;
		if (wal && !log) throw new ToolError(phrase('The log file doesn’t belong to “{name}”, or it’s damaged.', { name }), 'Choose the file with the same name and -wal at the end, copied at the same moment.');
		const sqlite3 = (await loadSqlite()) as unknown as Api;
		installReadOnly(sqlite3);
		const path = `/${crypto.randomUUID()}`;
		mounted.set(path, merged(file, header, wal, log));
		try {
			const db = new sqlite3.oo1.DB({ filename: path, flags: 'r', vfs: VFS });
			const opened = new DatabaseFile(sqlite3, db, path, {
				pageSize: header.pageSize,
				log: wal ? (log?.pages.size ? 'applied' : 'empty') : header.wal ? 'missing' : 'none',
				logPages: log?.pages.size ?? 0
			});
			// Sorting large results mustn't look for a disk to spill to.
			for (const sql of ['PRAGMA temp_store = MEMORY', 'PRAGMA cache_size = -16384', 'PRAGMA trusted_schema = OFF']) opened.each(sql, [], () => true);
			sqlite3.capi.sqlite3_set_authorizer(db, (_context, action, first, second) => {
				if (READS.has(action)) return 0;
				// Reading a setting has no second value; changing one does.
				if (action === 19 && first && PRAGMAS.test(first) && (!second || /_|check|info|list/.test(first))) return 0;
				return 1;
			}, 0);
			return opened;
		} catch (error) {
			mounted.delete(path);
			throw friendly(error);
		}
	}

	close(): void {
		this.db.close();
		mounted.delete(this.path);
	}

	/** Step through a statement's rows until `row` returns false. */
	private each(sql: string, bind: unknown[], row: (values: unknown[], statement: Stmt) => boolean, start?: (statement: Stmt) => void): void {
		let statement: Stmt | undefined;
		try {
			statement = this.db.prepare(sql);
			if (bind.length) statement.bind(bind);
			start?.(statement);
			while (statement.step()) if (!row(statement.columnCount ? statement.get([]) : [], statement)) break;
		} catch (error) {
			throw friendly(error);
		} finally {
			statement?.finalize();
		}
	}

	private all(sql: string, bind: unknown[] = []): unknown[][] {
		const rows: unknown[][] = [];
		this.each(sql, bind, (values) => (rows.push(values), true));
		return rows;
	}

	info(): DatabaseInfo {
		const schema = this.all(`SELECT type, name, tbl_name, coalesce(sql, '') FROM sqlite_schema ORDER BY name COLLATE NOCASE`)
			.map(([type, name, table, sql]) => ({ type, name, table, sql }) as SchemaItem);
		const kinds = new Map(this.all(`SELECT name, type FROM pragma_table_list WHERE schema = 'main'`).map(([name, type]) => [String(name), String(type)]));
		const tables = schema.filter((item) => item.type === 'table' || item.type === 'view').map((item): TableInfo => {
			const kind = (kinds.get(item.name) ?? item.type) as TableInfo['kind'];
			try {
				const columns = this.all('SELECT name, type, "notnull", pk, dflt_value, hidden FROM pragma_table_xinfo(?)', [item.name])
					.filter((row) => row[5] !== 1)
					.map(([name, type, notNull, key, fallback, hidden]): ColumnInfo => ({
						name: String(name), type: String(type ?? ''), notNull: !!notNull, key: Number(key), fallback: fallback === null ? null : String(fallback), generated: Number(hidden) > 1
					}));
				return { name: item.name, kind, columns };
			} catch (error) {
				return { name: item.name, kind, columns: [], problem: (error as Error).message };
			}
		});
		return { tables, schema, version: this.sqlite3.version.libVersion, ...this.facts };
	}

	private source(table: TableInfo, search: string): { from: string; bind: unknown[] } {
		const text = search.trim();
		if (!text || !table.columns.length) return { from: `FROM ${quote(table.name)}`, bind: [] };
		// Halves, so that a table with 2,000 columns stays within SQLite's limit on nesting.
		const any = (tests: string[]): string => (tests.length < 3 ? tests.join(' OR ') : `(${any(tests.slice(0, tests.length >> 1))}) OR (${any(tests.slice(tests.length >> 1))})`);
		const tests = table.columns.map(({ name }) => `(typeof(${quote(name)}) <> 'blob' AND ${quote(name)} LIKE ?1 ESCAPE '\\')`);
		return { from: `FROM ${quote(table.name)} WHERE ${any(tests)}`, bind: [`%${text.replace(/[\\%_]/g, '\\$&')}%`] };
	}

	browse(table: TableInfo, offset: number, limit: number, search = ''): Rows {
		const { from, bind } = this.source(table, search);
		return this.collect(`SELECT ${table.columns.map(({ name }) => quote(name)).join(', ') || '*'} ${from} LIMIT ${limit + 1} OFFSET ${offset}`, bind, limit);
	}

	/** Null when counting takes longer than `budget` milliseconds. */
	count(table: TableInfo, search = '', budget = Infinity): number | null {
		const { from, bind } = this.source(table, search);
		const end = performance.now() + budget;
		const { capi } = this.sqlite3;
		if (Number.isFinite(budget)) capi.sqlite3_progress_handler(this.db, 10_000, () => (performance.now() > end ? 1 : 0), 0);
		try {
			return Number(this.all(`SELECT count(*) ${from}`, bind)[0]?.[0] ?? 0);
		} catch (error) {
			if (performance.now() > end) return null;
			throw error;
		} finally {
			capi.sqlite3_progress_handler(this.db, 0, 0, 0);
		}
	}

	private collect(sql: string, bind: unknown[], limit: number): Rows {
		const result: Rows = { columns: [], rows: [], more: false };
		this.each(sql, bind, (values) => {
			if (result.rows.length === limit) {
				result.more = true;
				return false;
			}
			result.rows.push(values.map(shown));
			return true;
		}, (statement) => (result.columns = names(statement)));
		return result;
	}

	/** One statement that reads. The authorizer refuses anything that would write, before it runs. */
	private check(sql: string): void {
		let statement: Stmt | undefined;
		try {
			statement = this.db.prepare(sql);
			const { capi } = this.sqlite3;
			const first = statement.pointer ? capi.sqlite3_sql(statement) : '';
			if (!first || !statement.columnCount) throw new ToolError(readOnlyMessage);
			if (sql.slice(first.length).replace(/--[^\n]*|\/\*[\s\S]*?\*\/|[;\s]/g, '')) throw new ToolError('Run one query at a time.');
			if (!capi.sqlite3_stmt_readonly(statement)) throw new ToolError(readOnlyMessage);
		} catch (error) {
			throw friendly(error);
		} finally {
			statement?.finalize();
		}
	}

	query(sql: string, limit: number): Rows & { ms: number } {
		if (!sql.trim()) throw new ToolError('Write a query first.');
		this.check(sql);
		const start = performance.now();
		return { ...this.collect(sql, [], limit), ms: performance.now() - start };
	}

	/** All rows of a table (or of those that match a search), or of a query. Built in pieces, never as one string. */
	export(what: { table: TableInfo; search?: string } | { sql: string }, format: 'csv' | 'json', progress: (rows: number) => void): { blob: Blob; rows: number } {
		let sql: string;
		let bind: unknown[] = [];
		if ('sql' in what) this.check((sql = what.sql));
		else {
			const source = this.source(what.table, what.search ?? '');
			bind = source.bind;
			sql = `SELECT ${what.table.columns.map(({ name }) => quote(name)).join(', ') || '*'} ${source.from}`;
		}
		const writer = rowWriter(format);
		this.each(sql, bind, (values) => {
			writer.row(values);
			if (writer.rows % 20_000 === 0) progress(writer.rows);
			return true;
		}, (statement) => writer.head(names(statement)));
		return { blob: writer.end(), rows: writer.rows };
	}
}

/** Two columns of a join can share a name. JSON needs them apart. */
function names(statement: Stmt): string[] {
	const taken = new Set<string>();
	return (statement.columnCount ? statement.getColumnNames([]) : []).map((name) => {
		let unique = name;
		for (let n = 2; taken.has(unique); n++) unique = `${name}_${n}`;
		taken.add(unique);
		return unique;
	});
}

function shown(value: unknown): SqlValue {
	if (value === null || value === undefined) return null;
	if (typeof value === 'number') return value;
	if (typeof value === 'bigint') return value.toString();
	if (value instanceof Uint8Array) return { bytes: value.length };
	const text = String(value);
	return text.length > SHOWN ? `${text.slice(0, SHOWN)}…` : text;
}

function base64(bytes: Uint8Array): string {
	let text = '';
	for (let i = 0; i < bytes.length; i += 0x6000) text += btoa(String.fromCharCode(...bytes.subarray(i, i + 0x6000)));
	return text;
}

/** CSV or JSON, a slice at a time. Integers beyond 15–16 digits are text in JSON, and binary data is Base64. */
export function rowWriter(format: 'csv' | 'json', maxBytes = MAX_EXPORT) {
	const parts: string[] = [];
	let buffer = '';
	let size = 0;
	let columns: string[] = [];
	let keys: string[] = [];
	const writer = {
		rows: 0,
		head(list: string[]) {
			columns = list;
			keys = list.map((name) => JSON.stringify(name));
			if (format === 'csv') buffer += columns.map((name) => csvField(safeCell(name))).join(',') + '\r\n';
			else buffer += '[';
		},
		row(values: readonly unknown[]) {
			const plain = values.map((value) => (value instanceof Uint8Array ? base64(value) : typeof value === 'bigint' ? value.toString() : (value ?? null)));
			if (format === 'csv') buffer += plain.map((value) => csvField(safeCell(value))).join(',') + '\r\n';
			else buffer += `${writer.rows ? ',' : ''}\n\t{${plain.map((value, i) => `${keys[i]}: ${JSON.stringify(value)}`).join(', ')}}`;
			writer.rows++;
			if (buffer.length > 1 << 20) writer.flush();
		},
		flush() {
			parts.push(buffer);
			size += buffer.length;
			buffer = '';
			if (size > maxBytes)
				throw new ToolError(phrase('This export is larger than {count} MB, the most this page can make at once.', { count: Math.round(maxBytes / 1048576) }), 'Export fewer columns or rows.');
		},
		end(): Blob {
			if (format === 'json') buffer += writer.rows ? '\n]\n' : ']\n';
			writer.flush();
			return new Blob(parts, { type: format === 'csv' ? 'text/csv' : 'application/json' });
		}
	};
	return writer;
}

const csvField = (text: string) => (/[",\r\n]|^\s|\s$/.test(text) ? `"${text.replace(/"/g, '""')}"` : text);
