/** Logs of web servers and SSH. Counts stay here, and the files are read again when somebody looks for lines. */
import { ToolError, type TFile, type UiMessage } from '@tiffin/core';
import { loadGunzip } from '@tiffin/tools/lib/gunzip';
import type { Listed, ListQuery, Listing, Sought } from '@tiffin/tools/security/listing';
import {
	ServerLogs,
	type FoundLine,
	type ListKind,
	type Lists,
	type Overview,
	type Wanted
} from '@tiffin/tools/security/serverlog/open';
import type { WorkContext } from '../work.js';

let opened: ServerLogs | undefined;

const current = () => {
	if (!opened) throw new ToolError('This file is no longer open. Choose it again.');
	return opened;
};

export async function open(
	{ files }: { files: TFile[] },
	ctx: WorkContext
): Promise<{ overview: Overview; left: UiMessage[] }> {
	opened = undefined;
	const { logs, left } = await ServerLogs.open(files, ctx);
	opened = logs;
	return { overview: logs.overview, left };
}

/** For packed files that were joined, and the sample. */
export const rest = () =>
	Promise.all([loadGunzip(), import('@tiffin/tools/security/serverlog/sample')]);

export const sample = async () =>
	(await import('@tiffin/tools/security/serverlog/sample')).sampleLogs();

type Row<K extends ListKind> = Lists[K] extends Listing<infer T> ? T : never;
export const list = <K extends ListKind>(query: ListQuery & { kind: K }): Listed<Row<K>> =>
	(current().lists[query.kind] as unknown as Listing<Row<K>>).page(query);

export const saveList = (query: Sought & { kind: ListKind; safe: boolean }): Blob =>
	current().lists[query.kind].table(query, query.safe);

export const find = (
	{ wanted, most }: { wanted: Wanted; most: number },
	ctx: WorkContext
): Promise<{ lines: FoundLine[]; count: number }> => current().find(wanted, most, ctx);

/** More lines than this are hardly read by anybody, and they'd have to fit in memory. */
const MOST_SAVED = 200_000;
export async function saveLines({ wanted }: { wanted: Wanted }, ctx: WorkContext): Promise<Blob> {
	const { lines } = await current().find(wanted, MOST_SAVED, ctx);
	return new Blob([lines.map(({ text }) => `${text}\n`).join('')], { type: 'text/plain' });
}

export const blockList = (wanted: Parameters<ServerLogs['blockList']>[0]) =>
	current().blockList(wanted);
