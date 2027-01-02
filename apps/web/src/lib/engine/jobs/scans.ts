/** One scan of a network by Nmap, or two to compare. */
import { ToolError, type TFile } from '@tiffin/core';
import { loadGunzip } from '@tiffin/tools/lib/gunzip';
import { loadXlsx } from '@tiffin/tools/lib/sheets';
import type { Listed, ListQuery, Listing, Sought } from '@tiffin/tools/security/listing';
import type { Change, MatchBy } from '@tiffin/tools/security/nmap/compare';
import {
	Scans,
	type Changes,
	type HostRow,
	type ScanOverview,
	type ServiceRow
} from '@tiffin/tools/security/nmap/open';
import {
	markdown,
	page,
	portTable,
	workbook,
	type ReportWords
} from '@tiffin/tools/security/nmap/report';
import type { Host } from '@tiffin/tools/security/nmap/scan';
import type { WorkContext } from '../work.js';

let opened: Scans | undefined;

const current = () => {
	if (!opened) throw new ToolError('This file is no longer open. Choose it again.');
	return opened;
};

export async function open({ file }: { file: TFile }, ctx: WorkContext): Promise<ScanOverview> {
	opened = undefined;
	opened = await Scans.open(file.blob, file.name, ctx);
	return opened.overview;
}
/** For Excel, packed files that were joined, and the sample. */
export const rest = () =>
	Promise.all([loadXlsx(), loadGunzip(), import('@tiffin/tools/security/nmap/sample')]);

export const sample = async () =>
	(await import('@tiffin/tools/security/nmap/sample')).sampleScans();

/** With an overview, as the later of both scans is the one that's shown. */
export async function add(
	{ file, by }: { file: TFile; by: MatchBy },
	ctx: WorkContext
): Promise<{ changes: Changes; overview: ScanOverview }> {
	const scans = current();
	const changes = await scans.add(file.blob, file.name, by, ctx);
	return { changes, overview: scans.overview };
}
export const match = ({ by }: { by: MatchBy }): Changes => current().match(by);

export interface ScanRows {
	hosts: HostRow;
	services: ServiceRow;
	changes: Change;
}
const listing = (kind: keyof ScanRows) =>
	(kind === 'changes' ? current().changeList! : current().lists[kind]) as Listing<unknown>;
export const list = <K extends keyof ScanRows>(
	query: ListQuery & { kind: K }
): Listed<ScanRows[K]> => listing(query.kind).page(query) as Listed<ScanRows[K]>;
export const saveList = (query: Sought & { kind: keyof ScanRows; safe: boolean }): Blob =>
	listing(query.kind).table(query, query.safe);

export const host = ({ id }: { id: number }): Host => current().scan.hosts[id]!;
/** The host with this address, for a finding that names it. */
export const place = ({ address }: { address: string }): number =>
	current().scan.hosts.findIndex(
		(one) => one.address === address || one.mac === address || one.names[0] === address
	);

export type ScanSavedAs = 'csv' | 'xlsx' | 'md' | 'html';
export const save = async ({
	as,
	words,
	scripts,
	safe
}: {
	as: ScanSavedAs;
	words: ReportWords;
	/** With what the scripts said. */
	scripts: boolean;
	safe: boolean;
}): Promise<Blob> => {
	const scans = current();
	if (as === 'csv') return portTable(scans, safe);
	if (as === 'xlsx') return workbook(scans);
	return as === 'md' ? markdown(scans, words, scripts) : page(scans, words, scripts);
};
