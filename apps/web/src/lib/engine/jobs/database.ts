/** One SQLite database, read-only. Runs in sql.worker.ts, next to the SQL studio's SQLite. */
import { ToolError, type TFile } from '@tiffin/core';
import {
	blobPages,
	DatabaseFile,
	type DatabaseInfo,
	type TableInfo
} from '@tiffin/tools/lib/sqlite-file';
import { sampleDatabase } from '@tiffin/tools/lib/sqlite-sample';
import type { WorkContext } from '../work.js';

export const sample = () => sampleDatabase();

let opened: DatabaseFile | undefined;

const current = () => {
	if (!opened) throw new ToolError('This file is no longer open. Choose it again.');
	return opened;
};

/** `log` is the database's -wal file, which holds its most recent changes. */
export async function open({ file, log }: { file: TFile; log?: TFile }): Promise<DatabaseInfo> {
	opened?.close();
	opened = undefined;
	opened = await DatabaseFile.open(file.name, blobPages(file.blob), log && blobPages(log.blob));
	return opened.info();
}

export const browse = ({
	table,
	offset,
	limit,
	search
}: {
	table: TableInfo;
	offset: number;
	limit: number;
	search: string;
}) => current().browse(table, offset, limit, search);

/** Null when it would take too long: SQLite has to visit every row to count them. */
export const count = ({ table, search }: { table: TableInfo; search: string }) =>
	current().count(table, search, 2000);

export const query = ({ sql, limit }: { sql: string; limit: number }) =>
	current().query(sql, limit);

export function save(
	{
		what,
		format,
		safe,
		total
	}: {
		what: { table: TableInfo; search?: string } | { sql: string };
		format: 'csv' | 'json';
		safe: boolean;
		total?: number;
	},
	ctx: WorkContext
) {
	return current().export(what, format, (rows) => total && ctx.progress(rows / total), safe);
}
