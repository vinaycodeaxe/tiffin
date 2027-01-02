/** One network recording. Its index stays here, and packets are read from the file when somebody looks at them. */
import { ToolError, type TFile } from '@tiffin/core';
import { loadGunzip } from '@tiffin/tools/lib/gunzip';
import {
	Capture,
	range,
	type PacketView,
	type Packets,
	type Row
} from '@tiffin/tools/security/pcap/capture';
import { filterText, parseFilter } from '@tiffin/tools/security/pcap/filter';
import {
	Lists,
	talkRow,
	type Listed,
	type ListKind,
	type ListQuery,
	type TalkRow
} from '@tiffin/tools/security/pcap/lists';
import type { Overview } from '@tiffin/tools/security/pcap/overview';
import { packetTable, saveCapture, shareCapture } from '@tiffin/tools/security/pcap/save';
import {
	conversation,
	sideOf,
	webFile,
	type Conversation
} from '@tiffin/tools/security/pcap/stream';
import type { WorkContext } from '../work.js';

interface Opened {
	capture: Capture;
	lists: Lists;
	/** What the last filters found, by their text. Undefined: everything fits. */
	found: Map<string, Uint32Array | undefined>;
}
let opened: Opened | undefined;

const current = (): Opened => {
	if (!opened) throw new ToolError('This file is no longer open. Choose it again.');
	return opened;
};

/** An index needs about 30 bytes for each packet, and phones close a page that takes too much. */
const LIMITS = {
	large: { packets: 15_000_000, unpacked: 4 * 2 ** 30 },
	small: { packets: 4_000_000, unpacked: 2 ** 30 }
};

export async function open(
	{ file, small }: { file: TFile; small: boolean },
	ctx: WorkContext
): Promise<Overview> {
	opened = undefined;
	const limits = small ? LIMITS.small : LIMITS.large;
	const capture = await Capture.open(file.blob, file.name, limits, ctx);
	opened = { capture, lists: new Lists(capture.index), found: new Map([['', undefined]]) };
	return capture.overview;
}

/** For packed files that were joined, and the sample. */
export const rest = () => Promise.all([loadGunzip(), import('@tiffin/tools/security/pcap/sample')]);

export const sample = async (): Promise<Blob> =>
	(await import('@tiffin/tools/security/pcap/sample')).samplePcap();

async function packetsFor(text: string, ctx: WorkContext): Promise<Packets> {
	const { capture, found } = current();
	if (!found.has(text)) {
		const list = await capture.filter(text, ctx);
		// A list can be as long as the recording, so only the last few stay.
		if (found.size > 4) found.delete([...found.keys()].find((key) => key)!);
		found.set(text, list);
	}
	return found.get(text) ?? range(0, capture.index.length);
}

export interface Filtered {
	count: number;
	/** How the filter was understood. */
	said: string;
}
export async function filter({ text }: { text: string }, ctx: WorkContext): Promise<Filtered> {
	const understood = parseFilter(text);
	return {
		count: (await packetsFor(text, ctx)).length,
		said: understood ? filterText(understood) : ''
	};
}

export async function rows(
	{ text, from, count }: { text: string; from: number; count: number },
	ctx: WorkContext
): Promise<Row[]> {
	const list = await packetsFor(text, ctx);
	const length = Math.max(0, Math.min(count, list.length - from));
	return current().capture.rows({ length, at: (i) => list.at(from + i) });
}

/** Where a packet is in the filtered list, or where the next one is. */
export async function place(
	{ text, packet }: { text: string; packet: number },
	ctx: WorkContext
): Promise<number> {
	const list = await packetsFor(text, ctx);
	let [low, high] = [0, list.length];
	while (low < high) {
		const middle = (low + high) >> 1;
		if (list.at(middle)! < packet) low = middle + 1;
		else high = middle;
	}
	return Math.min(low, Math.max(0, list.length - 1));
}

export const view = ({ packet }: { packet: number }): Promise<PacketView> =>
	current().capture.view(packet);

export const list = <K extends ListKind>(query: ListQuery & { kind: K }): Listed<K> =>
	current().lists.page(query);

export const talk = ({ id }: { id: number }): TalkRow => talkRow(current().capture.index, id);

export const said = (
	{ id, limit }: { id: number; limit: number },
	ctx: WorkContext
): Promise<Conversation> => conversation(current().capture, id, limit, ctx);

export const saveList = (query: Omit<ListQuery, 'from' | 'count'>): Blob =>
	current().lists.table(query, true);

export async function savePackets(
	{ text, as, safe }: { text: string; as: 'csv' | 'capture' | 'share'; safe: boolean },
	ctx: WorkContext
): Promise<{ blob: Blob; extension: string }> {
	const { capture } = current();
	const list = await packetsFor(text, ctx);
	if (as === 'csv') return { blob: await packetTable(capture, list, safe, ctx), extension: 'csv' };
	return as === 'capture' ? saveCapture(capture, list, ctx) : shareCapture(capture, list, ctx);
}

/** A file that came over HTTP, or what was sent with a request. */
export const saveWeb = ({ id, sent }: { id: number; sent: boolean }, ctx: WorkContext) =>
	webFile(current().capture, current().capture.index.facts.web[id]!, sent, ctx);

export const saveSide = ({ id, side }: { id: number; side: 0 | 1 }, ctx: WorkContext) =>
	sideOf(current().capture, id, side, ctx);
