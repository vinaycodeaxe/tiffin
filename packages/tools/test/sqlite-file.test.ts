import { copyFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterAll, describe, expect, it } from 'vitest';
import { rowWriter } from '../src/lib/row-export';
import { isLogOf } from '../src/lib/sqlite';
import { cachedPages, DatabaseFile, readHeader, readWal, type PageSource, type TableInfo } from '../src/lib/sqlite-file';

const dir = mkdtempSync(join(tmpdir(), 'tiffin-sqlite-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const pages = (bytes: Uint8Array): PageSource & { reads: number } => {
	let reads = 0;
	const source = cachedPages(bytes.length, (a, b) => {
		reads++;
		return bytes.subarray(a, b);
	});
	return { ...source, get reads() { return reads; } };
};

let made = 0;
/** A database made by Node's own SQLite, and its log if `keepLog`, copied while it is open as a phone backup would be. */
function database(sql: string, { keepLog = false } = {}) {
	const path = join(dir, `${++made}.db`);
	const db = new DatabaseSync(path);
	db.exec(sql);
	if (keepLog) for (const end of ['', '-wal']) copyFileSync(path + end, `${path}.copy${end}`);
	db.close();
	const from = keepLog ? `${path}.copy` : path;
	return { bytes: new Uint8Array(readFileSync(from)), wal: keepLog ? new Uint8Array(readFileSync(`${from}-wal`)) : undefined };
}

const table = (file: DatabaseFile, name: string): TableInfo => file.info().tables.find((t) => t.name === name)!;

const PEOPLE = `CREATE TABLE people(id INTEGER PRIMARY KEY, name TEXT NOT NULL, pin TEXT DEFAULT '000', big INTEGER, pic BLOB, half REAL AS (big / 2.0));
	INSERT INTO people(name, pin, big, pic) VALUES ('अनीता', '0042', 9007199254740993, x'00ff10'), ('Ravi_K', '007', 5, NULL), ('Meera 50%', '=1+1', -3, NULL);
	CREATE INDEX by_name ON people(name); CREATE UNIQUE INDEX by_pin ON people(pin);
	CREATE VIEW "odd ""view""" AS SELECT name AS n, name AS n2 FROM people;
	CREATE TRIGGER keep AFTER DELETE ON people BEGIN SELECT 1; END;`;

describe('a database opened from its file', () => {
	it('lists tables, views, indexes and schema, and pages and searches rows exactly', async () => {
		const file = await DatabaseFile.open('people.db', pages(database(PEOPLE).bytes));
		const info = file.info();
		expect(info).toMatchObject({ log: 'none', pageSize: 4096 });
		expect(info.tables.map((t) => [t.name, t.kind])).toEqual([['odd "view"', 'view'], ['people', 'table']]);
		expect(table(file, 'people').columns.map((c) => [c.name, c.type, c.key, c.notNull, c.fallback, c.generated])).toEqual([
			['id', 'INTEGER', 1, false, null, false], ['name', 'TEXT', 0, true, null, false], ['pin', 'TEXT', 0, false, "'000'", false],
			['big', 'INTEGER', 0, false, null, false], ['pic', 'BLOB', 0, false, null, false], ['half', 'REAL', 0, false, null, true]
		]);
		expect(info.schema.map((s) => `${s.type} ${s.name} ${s.table}`)).toEqual(['index by_name people', 'index by_pin people', 'trigger keep people', 'view odd "view" odd "view"', 'table people people']);

		const people = table(file, 'people');
		const first = file.browse(people, 0, 2);
		expect(first.more).toBe(true);
		// Past 2^53 a JavaScript number would be off by one, so it stays text.
		expect(first.rows[0]).toEqual([1, 'अनीता', '0042', '9007199254740993', { bytes: 3 }, 4503599627370496]);
		expect(file.browse(people, 2, 2)).toMatchObject({ more: false, rows: [[3, 'Meera 50%', '=1+1', -3, null, -1.5]] });
		const found = (text: string) => file.browse(people, 0, 10, text).rows.map((r) => r[0]);
		expect([found('अनी'), found('ravi_k'), found('%'), found('_'), found('740993'), found('nobody')]).toEqual([[1], [2], [3], [2], [1], []]);
		expect([file.count(people), file.count(people, '00')]).toEqual([3, 2]);
		expect(file.browse(table(file, 'odd "view"'), 0, 1).columns).toEqual(['n', 'n2']);
		file.close();
	});

	it('runs one reading query and refuses every kind of write', async () => {
		const { bytes } = database(PEOPLE);
		const before = bytes.slice();
		const file = await DatabaseFile.open('people.db', pages(bytes));
		expect(file.query('SELECT count(*) AS n, max(name) AS n FROM people; -- done', 10)).toMatchObject({ columns: ['n', 'n_2'], rows: [[3, 'अनीता']] });
		expect(file.query('WITH RECURSIVE c(x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM c WHERE x < 9) SELECT x FROM c', 5)).toMatchObject({ more: true, rows: [[1], [2], [3], [4], [5]] });
		expect(file.query('PRAGMA table_info(people)', 1).rows[0]).toContain('id');
		expect(file.query('PRAGMA user_version', 1).rows).toEqual([[0]]);
		for (const sql of [
			'DELETE FROM people', "INSERT INTO people(name) VALUES ('x')", "UPDATE people SET name = 'x'", 'DROP TABLE people', 'CREATE TEMP TABLE t(a)', 'VACUUM', "ATTACH ':memory:' AS m",
			'PRAGMA user_version = 4', 'PRAGMA writable_schema = ON', 'BEGIN IMMEDIATE', "WITH x AS (SELECT 1) INSERT INTO people(name) SELECT 'y'", 'REINDEX', 'ANALYZE'
		])
			expect(() => file.query(sql, 5), sql).toThrow(/Only queries that read/);
		expect(() => file.query('SELECT 1; SELECT 2', 5)).toThrow(/one query at a time/);
		for (const sql of ['  ', '-- nothing']) expect(() => file.query(sql, 5)).toThrow(/Write a query/);
		expect(() => file.query('SELECT nope FROM people', 5)).toThrow(/^no such column: nope$/);
		file.close();
		expect(bytes).toEqual(before);
	});

	it('reads full-text and spatial tables, and names an extension it lacks', async () => {
		const file = await DatabaseFile.open('x.db', pages(database(`CREATE VIRTUAL TABLE docs USING fts5(t); INSERT INTO docs VALUES ('hello world');
			CREATE VIRTUAL TABLE box USING rtree(id, x0, x1); INSERT INTO box VALUES (1, 0, 5); CREATE VIRTUAL TABLE old USING fts4(t);
			CREATE TABLE pair(a, b, PRIMARY KEY(a, b)) WITHOUT ROWID; INSERT INTO pair VALUES ('x', 2);`).bytes));
		expect(file.query("SELECT snippet(docs, 0, '[', ']', '', 5) AS s FROM docs WHERE docs MATCH 'world'", 5).rows).toEqual([['hello [world]']]);
		expect(file.query('SELECT id FROM box WHERE x0 < 3', 5).rows).toEqual([[1]]);
		expect(file.browse(table(file, 'pair'), 0, 5).rows).toEqual([['x', 2]]);
		expect(table(file, 'docs_content').kind).toBe('shadow');
		expect(table(file, 'old')).toMatchObject({ kind: 'virtual', columns: [], problem: expect.stringMatching(/extension “fts4”/) as string });
		expect(() => file.query('INSERT INTO docs VALUES (1) RETURNING rowid', 5)).toThrow(/Only queries that read/);
		file.close();
	});

	it('reads only the parts it needs of a large file', async () => {
		const { bytes } = database(`CREATE TABLE log(id INTEGER PRIMARY KEY, body TEXT);
			WITH RECURSIVE c(x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM c WHERE x < 60000) INSERT INTO log SELECT x, hex(randomblob(100)) FROM c;`);
		expect(bytes.length).toBeGreaterThan(12_000_000);
		const source = pages(bytes);
		const file = await DatabaseFile.open('log.db', source);
		expect(file.browse(table(file, 'log'), 0, 100).rows).toHaveLength(100);
		expect(file.query('SELECT id FROM log WHERE id = 59999', 1).rows).toEqual([[59_999]]);
		expect(source.reads).toBeLessThan(12);
		// A count that would take too long gives up instead of holding the page.
		expect(file.count(table(file, 'log'), 'zzz', 0)).toBeNull();
		expect(file.count(table(file, 'log'))).toBe(60_000);
		file.close();
	});
});

describe('databases with a write-ahead log', () => {
	const sql = `PRAGMA journal_mode = WAL; PRAGMA wal_autocheckpoint = 0; CREATE TABLE t(id INTEGER PRIMARY KEY, v); INSERT INTO t VALUES (1, 'saved'); PRAGMA wal_checkpoint(TRUNCATE);
		INSERT INTO t VALUES (2, 'in the log'); UPDATE t SET v = 'changed' WHERE id = 1;`;

	it('opens without the log and says so, or applies its committed changes', async () => {
		const { bytes, wal } = database(sql, { keepLog: true });
		const alone = await DatabaseFile.open('t.db', pages(bytes));
		expect(alone.info().log).toBe('missing');
		expect(alone.query('SELECT v FROM t', 9).rows).toEqual([['saved']]);
		alone.close();
		const both = await DatabaseFile.open('t.db', pages(bytes), pages(wal!));
		expect(both.info()).toMatchObject({ log: 'applied', logPages: 1 });
		expect(both.query('SELECT v FROM t', 9).rows).toEqual([['changed'], ['in the log']]);
		both.close();
		const empty = await DatabaseFile.open('t.db', pages(bytes), pages(new Uint8Array()));
		expect(empty.info().log).toBe('empty');
		empty.close();
	});

	it('stops at a cut or damaged frame and refuses a log from another database', async () => {
		const { bytes, wal } = database(sql, { keepLog: true });
		const { pageSize } = readHeader(pages(bytes), 't.db');
		const frame = 24 + pageSize;
		expect(wal!.length).toBe(32 + 2 * frame);
		const rows = async (log: Uint8Array) => {
			const file = await DatabaseFile.open('t.db', pages(bytes), pages(log));
			try {
				return file.query('SELECT v FROM t', 9).rows.flat();
			} finally {
				file.close();
			}
		};
		expect(await rows(wal!.slice(0, -10))).toEqual(['saved', 'in the log']);
		const flipped = wal!.slice();
		flipped[32 + frame + 24 + 2000]! ^= 1;
		expect(await rows(flipped)).toEqual(['saved', 'in the log']);
		expect(readWal(pages(wal!), pageSize * 2)).toBeNull();
		await expect(rows(wal!.slice(1))).rejects.toThrow(/doesn’t belong/);
	});

	it('knows whose log it is by its name only', () => {
		expect(isLogOf('Pune.DB-wal', 'pune.db')).toBe(true);
		for (const other of ['leh.db-wal', 'pune.db', 'pune-wal', 'pune (1).db-wal']) expect(isLogOf(other, 'pune.db')).toBe(false);
	});
});

describe('files that cannot be opened', () => {
	it('tells encrypted databases from other files and damaged ones', async () => {
		const random = (n: number, start = [0x91]) => {
			const bytes = crypto.getRandomValues(new Uint8Array(n));
			bytes.set(start);
			return bytes;
		};
		const open = (bytes: Uint8Array) => DatabaseFile.open('x.db', pages(bytes));
		// The second and third begin like JSON, and the last one like an MP3.
		for (const start of [[0x91], [0x7b], [0x0a, 0x5b], [0xff, 0xfb]])
			await expect(open(random(4096, start))).rejects.toThrow(/looks encrypted/);
		const partly = database(PEOPLE).bytes.slice();
		partly.set(random(16));
		partly.set(random(4000), 32);
		await expect(open(partly)).rejects.toThrow(/looks encrypted/);
		for (const text of ['id,name\n1,Asha\n', '{"नाम":"आशा","शहर":"पुणे"}\n'])
			await expect(open(new TextEncoder().encode(text.repeat(400)).slice(0, 4096))).rejects.toThrow(/isn’t a SQLite database/);
		await expect(open(new Uint8Array([0x50, 0x4b, 3, 4, ...random(508)]))).rejects.toThrow(/isn’t a SQLite database/);
		await expect(open(new Uint8Array())).rejects.toThrow(/is empty/);
		const broken = database(PEOPLE).bytes.slice();
		broken[16] = 3;
		await expect(open(broken)).rejects.toThrow(/first page/);
		await expect(open(database(`PRAGMA encoding = 'UTF-16'; ${PEOPLE}`).bytes)).rejects.toThrow(/as UTF-16/);
	});

	it('keeps the healthy tables of a damaged file and explains the rest', async () => {
		const bytes = database(`CREATE TABLE a(x); INSERT INTO a VALUES (1); CREATE TABLE b(x); INSERT INTO b VALUES (2);`).bytes.slice();
		bytes.fill(0xff, 4096, 8192);
		const file = await DatabaseFile.open('x.db', pages(bytes));
		expect(file.browse(table(file, 'b'), 0, 5).rows).toEqual([[2]]);
		expect(() => file.browse(table(file, 'a'), 0, 5)).toThrow(/damaged/);
		file.close();
	});

	it('doesn’t call a database damaged when its app has changed the file since', async () => {
		const { bytes } = database(`CREATE TABLE log(id INTEGER PRIMARY KEY, body TEXT);
			WITH RECURSIVE c(x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM c WHERE x < 3000) INSERT INTO log SELECT x, hex(randomblob(50)) FROM c;`);
		let changed = false;
		const file = await DatabaseFile.open('log.db', cachedPages(bytes.length, (start, end) => {
			if (changed) throw new DOMException('The requested file could not be read.', 'NotReadableError');
			return bytes.subarray(start, end);
		}));
		const log = table(file, 'log');
		changed = true;
		expect(() => file.browse(log, 2900, 10)).toThrow(/changed or moved/);
		file.close();
	});
});

describe('exporting', () => {
	it('writes every value in full, guards CSV and keeps JSON valid', async () => {
		const file = await DatabaseFile.open('people.db', pages(database(PEOPLE + `INSERT INTO people(name) VALUES ('${'long '.repeat(1000)}');`).bytes));
		const people = table(file, 'people');
		const csv = file.export({ table: people }, 'csv', () => {});
		expect(csv.rows).toBe(4);
		const lines = (await csv.blob.text()).split('\r\n');
		expect(lines[0]).toBe('id,name,pin,big,pic,half');
		expect(lines[1]).toBe('1,अनीता,0042,9007199254740993,AP8Q,4503599627370496');
		expect(lines[3]).toBe("3,Meera 50%,'=1+1,-3,,-1.5");
		const json = JSON.parse(await file.export({ table: people, search: 'ravi' }, 'json', () => {}).blob.text()) as unknown;
		expect(json).toEqual([{ id: 2, name: 'Ravi_K', pin: '007', big: 5, pic: null, half: 2.5 }]);
		const long = JSON.parse(await file.export({ sql: 'SELECT name FROM people WHERE id = 4' }, 'json', () => {}).blob.text()) as { name: string }[];
		expect(long[0]!.name).toHaveLength(5000);
		expect(file.browse(people, 3, 1).rows[0]![1]).toHaveLength(1001);
		expect(await file.export({ sql: 'SELECT 1 AS a WHERE 0' }, 'json', () => {}).blob.text()).toBe('[]\n');
		expect(() => file.export({ sql: 'DELETE FROM people' }, 'csv', () => {})).toThrow(/Only queries that read/);
		file.close();
	});

	it('keeps phone numbers and infinity, and guards formulas unless told not to', async () => {
		const file = await DatabaseFile.open('x.db', pages(database('CREATE TABLE t(a)').bytes));
		const sql = `SELECT '+91 98765 43210' AS phone, -1e-7 AS small, '=1+1' AS sum, -9e999 AS low`;
		const text = (format: 'csv' | 'json', safe?: boolean) => file.export({ sql }, format, () => {}, safe).blob.text();
		expect(await text('csv')).toBe("phone,small,sum,low\r\n+91 98765 43210,-1e-7,'=1+1,'-Infinity\r\n");
		expect(await text('csv', false)).toBe('phone,small,sum,low\r\n+91 98765 43210,-1e-7,=1+1,-Infinity\r\n');
		expect(JSON.parse(await text('json'))).toEqual([{ phone: '+91 98765 43210', small: -1e-7, sum: '=1+1', low: '-Infinity' }]);
		file.close();
	});

	it('stops at its size limit instead of filling memory', () => {
		const writer = rowWriter('csv', { maxBytes: 1000 });
		writer.head(['a']);
		expect(() => {
			for (let i = 0; i < 10; i++) writer.row(['x'.repeat(400_000)]);
		}).toThrow(/larger than/);
	});
});
