/** In-memory SQLite (official WASM build) for the SQL studio. */
import type { Row } from './table';

export interface QueryResult {
	columns: string[];
	rows: unknown[][];
	ms: number;
}

interface Db {
	exec(opts: { sql: string; bind?: unknown[]; rowMode?: 'array'; columnNames?: string[]; returnValue?: 'resultRows'; callback?: (row: unknown[]) => void }): unknown;
	close(): void;
}

export interface Sqlite {
	oo1: { DB: new (name: string, mode?: string) => Db };
	version: { libVersion: string };
}

let sqlitePromise: Promise<Sqlite> | null = null;

export async function loadSqlite(): Promise<Sqlite> {
	sqlitePromise ??= import('@sqlite.org/sqlite-wasm').then((m) =>
		(m.default as unknown as (o: object) => Promise<Sqlite>)({ print: () => {}, printErr: () => {} })
	);
	return sqlitePromise;
}

export function tableName(file: string, taken: Set<string>): string {
	let base = file.replace(/\.[^.]+$/, '').toLowerCase().replace(/[^a-z0-9_]+/g, '_').replace(/^_+|_+$/g, '') || 'data';
	if (/^\d/.test(base)) base = `t_${base}`;
	let name = base;
	for (let i = 2; taken.has(name); i++) name = `${base}_${i}`;
	taken.add(name);
	return name;
}

export const quote = (id: string) => `"${id.replace(/"/g, '""')}"`;

/** SQLite names a write-ahead log after its database, and nothing inside the log says whose it is. */
export const isLogOf = (log: string, database: string): boolean => log.toLowerCase() === `${database}-wal`.toLowerCase();

export class SqlSession {
	private constructor(
		private db: Db,
		readonly version: string
	) {}

	static async create(): Promise<SqlSession> {
		const sqlite = await loadSqlite();
		return new SqlSession(new sqlite.oo1.DB(':memory:', 'c'), sqlite.version.libVersion);
	}

	/** Create a table from rows, inferring INTEGER/REAL/TEXT per column. */
	load(name: string, rows: Row[], headers: string[]): void {
		const types = headers.map((h) => {
			let t: 'INTEGER' | 'REAL' | 'TEXT' = 'INTEGER';
			for (const r of rows) {
				const v = r[h];
				if (v === null || v === undefined || v === '') continue;
				if (typeof v === 'number') {
					if (!Number.isInteger(v)) t = t === 'TEXT' ? 'TEXT' : 'REAL';
				} else if (typeof v === 'boolean') continue;
				else {
					t = 'TEXT';
					break;
				}
			}
			return t;
		});
		this.db.exec({ sql: `DROP TABLE IF EXISTS ${quote(name)}` });
		this.db.exec({ sql: `CREATE TABLE ${quote(name)} (${headers.map((h, i) => `${quote(h)} ${types[i]}`).join(', ')})` });
		const insert = `INSERT INTO ${quote(name)} VALUES (${headers.map(() => '?').join(', ')})`;
		this.db.exec({ sql: 'BEGIN' });
		try {
			for (const r of rows) {
				this.db.exec({
					sql: insert,
					bind: headers.map((h) => {
						const v = r[h];
						if (v === undefined || v === '') return null;
						if (typeof v === 'boolean') return v ? 1 : 0;
						if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v.toISOString();
						if (v !== null && typeof v === 'object') return JSON.stringify(v);
						return v;
					})
				});
			}
			this.db.exec({ sql: 'COMMIT' });
		} catch (e) {
			this.db.exec({ sql: 'ROLLBACK' });
			throw e;
		}
	}

	/** `values` are for the placeholders in `sql`. */
	query(sql: string, limit = 5000, values?: string[]): QueryResult & { truncated: boolean } {
		const t0 = performance.now();
		const columns: string[] = [];
		const rows: unknown[][] = [];
		let truncated = false;
		this.db.exec({
			sql,
			...(values && { bind: values }),
			rowMode: 'array',
			columnNames: columns,
			callback: (row) => {
				if (rows.length < limit) rows.push(row);
				else truncated = true;
			}
		});
		return { columns, rows, ms: performance.now() - t0, truncated };
	}

	close(): void {
		this.db.close();
	}
}
