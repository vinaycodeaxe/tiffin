/// <reference lib="webworker" />
// SQLite (official WASM build) in a worker, so a runaway query can be cancelled by
// terminating the worker without freezing the page.
import { loadSqlite, SqlSession } from '@tiffin/tools/lib/sqlite';
import type { Row } from '@tiffin/tools/lib/table';
import { work, type WorkMessage } from '#lib/engine/work.js';

export type SqlRequest =
	| { id: number; type: 'load'; name: string; headers: string[]; rows: Row[] }
	| { id: number; type: 'drop'; name: string }
	| { id: number; type: 'query'; sql: string; limit: number; values?: string[] }
	| { id: number; type: 'schema' };

export interface SchemaTable {
	name: string;
	rows: number;
	columns: { name: string; type: string }[];
}

export type SqlResponse =
	{ id: number; ok: true; result?: unknown } | { id: number; ok: false; error: string };

// Tiffin keeps databases in memory or reads the chosen file. Hide OPFS so sqlite-wasm doesn't try to start its OPFS
// helper worker (not shipped), which fails noisily in some browsers.
for (const api of ['FileSystemHandle', 'FileSystemDirectoryHandle', 'FileSystemFileHandle'])
	Reflect.deleteProperty(globalThis, api);

/** SQLite logs that it can't use OPFS here, which nothing needs. */
async function quietly<T>(load: () => Promise<T>): Promise<T> {
	const warn = console.warn;
	console.warn = () => {};
	try {
		return await load();
	} finally {
		console.warn = warn;
	}
}

let session: Promise<SqlSession> | undefined;
/** The SQLite viewer's jobs, which open files instead of keeping tables in memory. */
const database = () =>
	quietly(async () => {
		await loadSqlite();
		return import('#lib/engine/jobs/database.js');
	});
const lit = (s: string) => `'${s.replace(/'/g, "''")}'`;
const ident = (s: string) => `"${s.replace(/"/g, '""')}"`;

self.onmessage = async (e: MessageEvent<SqlRequest | WorkMessage>) => {
	const msg = e.data;
	if (msg.type === 'work') return work(msg, database);
	try {
		const db = await (session ??= quietly(() => SqlSession.create()));
		let result: unknown;
		if (msg.type === 'load') db.load(msg.name, msg.rows, msg.headers);
		else if (msg.type === 'drop') db.query(`DROP TABLE IF EXISTS ${ident(msg.name)}`);
		else if (msg.type === 'query') result = db.query(msg.sql, msg.limit, msg.values);
		else {
			const names = db
				.query(
					`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name`
				)
				.rows.map((r) => String(r[0]));
			const tables: SchemaTable[] = names.map((name) => ({
				name,
				rows: Number(db.query(`SELECT COUNT(*) FROM ${ident(name)}`).rows[0]?.[0] ?? 0),
				columns: db
					.query(`SELECT name, type FROM pragma_table_info(${lit(name)})`)
					.rows.map(([n, t]) => ({ name: String(n), type: String(t) }))
			}));
			result = { version: db.version, tables };
		}
		const res: SqlResponse = { id: msg.id, ok: true, result };
		postMessage(res);
	} catch (err) {
		const message = (err as Error).message.replace(/^SQLITE_\w+: sqlite3 result code \d+: /, '');
		const res: SqlResponse = { id: msg.id, ok: false, error: message };
		postMessage(res);
	}
};
