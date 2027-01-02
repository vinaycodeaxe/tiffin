import type { Row } from '@tiffin/tools/lib/table';
import type { SchemaTable, SqlRequest, SqlResponse } from './sql.worker';

type Pending = { resolve: (v: unknown) => void; reject: (e: Error) => void };
type Load = { name: string; headers: string[]; rows: Row[] };
type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
type Body = DistributiveOmit<SqlRequest, 'id'>;

export interface QueryOutput {
	columns: string[];
	rows: unknown[][];
	ms: number;
	truncated: boolean;
}

export const createSqlWorker = () =>
	new Worker(new URL('./sql.worker.ts', import.meta.url), { type: 'module', name: 'tiffin-sql' });

/** Main-thread handle to the SQLite worker. Cancelling replays loaded tables into a fresh worker. */
export class SqlClient {
	private worker: Worker | null = null;
	private seq = 0;
	private pending = new Map<number, Pending>();
	private loads: Load[] = [];

	private ensure(): Worker {
		if (this.worker) return this.worker;
		const w = createSqlWorker();
		w.onmessage = (e: MessageEvent<SqlResponse>) => {
			const p = this.pending.get(e.data.id);
			if (!p) return;
			this.pending.delete(e.data.id);
			if (e.data.ok) p.resolve(e.data.result);
			else p.reject(new Error(e.data.error));
		};
		w.onerror = (e) => {
			e.preventDefault();
			this.fail(new Error("The SQL engine couldn't start in this browser."));
		};
		this.worker = w;
		for (const l of this.loads) void this.call({ type: 'load', ...l }).catch(() => {});
		return w;
	}

	private call(body: Body): Promise<unknown> {
		const w = this.ensure();
		const id = ++this.seq;
		return new Promise((resolve, reject) => {
			this.pending.set(id, { resolve, reject });
			w.postMessage({ ...body, id });
		});
	}

	private fail(err: Error) {
		for (const p of this.pending.values()) p.reject(err);
		this.pending.clear();
	}

	async load(name: string, headers: string[], rows: Row[]): Promise<void> {
		this.loads = [...this.loads.filter((l) => l.name !== name), { name, headers, rows }];
		await this.call({ type: 'load', name, headers, rows });
	}

	async drop(name: string): Promise<void> {
		this.loads = this.loads.filter((l) => l.name !== name);
		await this.call({ type: 'drop', name });
	}

	/** `values` are for the placeholders in `sql`. */
	query(sql: string, limit = 5000, values?: string[]): Promise<QueryOutput> {
		return this.call({ type: 'query', sql, limit, values }) as Promise<QueryOutput>;
	}

	schema(): Promise<{ version: string; tables: SchemaTable[] }> {
		return this.call({ type: 'schema' }) as Promise<{ version: string; tables: SchemaTable[] }>;
	}

	/** Stop whatever is running. Tables are restored automatically on the next call. */
	cancel(): void {
		this.worker?.terminate();
		this.worker = null;
		this.fail(new Error('Query cancelled.'));
	}

	dispose(): void {
		this.cancel();
		this.loads = [];
	}
}
