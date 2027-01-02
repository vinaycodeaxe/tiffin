/** Event logs, several as one timeline. An index stays here, and events are read from the files when they're shown. */
import { ToolError, type TFile, type UiMessage } from '@tiffin/core';
import { loadXlsx } from '@tiffin/tools/lib/sheets';
import { find, rowsOf, type EventRow, type Wanted } from '@tiffin/tools/security/evtx/find';
import { openLogs, type Logs } from '@tiffin/tools/security/evtx/open';
import type { LogListKind, LogLists, LogOverview } from '@tiffin/tools/security/evtx/overview';
import { saveEvents, type SavedAs } from '@tiffin/tools/security/evtx/save';
import { viewEvent, type EventView } from '@tiffin/tools/security/evtx/view';
import type { Listed, ListQuery, Listing, Sought } from '@tiffin/tools/security/listing';
import type { WorkContext } from '../work.js';

let opened: (Logs & { found?: { key: string; rows: Uint32Array } }) | undefined;

const current = () => {
	if (!opened) throw new ToolError('This file is no longer open. Choose it again.');
	return opened;
};

/** The index takes about 40 bytes for each event, and phones close a page that takes too much. */
const MOST = { large: 5_000_000, small: 1_000_000 };

export async function open(
	{ files, small }: { files: TFile[]; small: boolean },
	ctx: WorkContext
): Promise<{ overview: LogOverview; left: UiMessage[] }> {
	opened = undefined;
	opened = await openLogs(files, { ...ctx, most: small ? MOST.small : MOST.large });
	return { overview: opened.overview, left: opened.left };
}

/** For Excel, and the sample. */
export const rest = () => Promise.all([loadXlsx(), import('@tiffin/tools/security/evtx/sample')]);

export const sample = async () => (await import('@tiffin/tools/security/evtx/sample')).sampleLogs();

async function rowsFor(wanted: Wanted, ctx: WorkContext): Promise<Uint32Array> {
	const logs = current();
	const key = JSON.stringify(wanted);
	if (logs.found?.key !== key) logs.found = { key, rows: await find(logs.log, wanted, ctx) };
	return logs.found.rows;
}

export const count = async ({ wanted }: { wanted: Wanted }, ctx: WorkContext): Promise<number> =>
	(await rowsFor(wanted, ctx)).length;

export async function rows(
	{ wanted, from, count: most }: { wanted: Wanted; from: number; count: number },
	ctx: WorkContext
): Promise<EventRow[]> {
	const { log, facts } = current();
	return rowsOf(log, facts, (await rowsFor(wanted, ctx)).subarray(from, from + most));
}

export const view = ({ row }: { row: number }): Promise<EventView> => viewEvent(current(), row);

type Row<K extends LogListKind> = LogLists[K] extends Listing<infer T> ? T : never;
export const list = <K extends LogListKind>(query: ListQuery & { kind: K }): Listed<Row<K>> =>
	(current().lists[query.kind] as unknown as Listing<Row<K>>).page(query);

export const saveList = (query: Sought & { kind: LogListKind; safe: boolean }): Blob =>
	current().lists[query.kind].table(query, query.safe);

export async function save(
	{ wanted, as, safe }: { wanted: Wanted; as: SavedAs; safe: boolean },
	ctx: WorkContext
): Promise<Blob> {
	const { log, facts } = current();
	return saveEvents(log, facts, await rowsFor(wanted, ctx), as, safe, ctx);
}
