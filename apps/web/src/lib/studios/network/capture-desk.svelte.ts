import { baseName, detectDevice, phrase, uiLabel, type TFile } from '@tiffin/core';
import type { PacketView, Row } from '@tiffin/tools/security/pcap/capture';
import type { Listed, ListKind, ListQuery, Rows, TalkRow } from '@tiffin/tools/security/pcap/lists';
import type { Overview } from '@tiffin/tools/security/pcap/overview';
import type { Conversation } from '@tiffin/tools/security/pcap/stream';
import { StudioWorker } from '#lib/engine/studio-worker.js';
import { language } from '#lib/i18n/messages.svelte.js';
import { Task } from '../data/task.svelte.js';
import { studioDownloads } from '../downloads';
import type { Listing } from './records.js';

export type View = 'overview' | 'talks' | 'packets';
export const PAGE = 200;
/** Bytes of a conversation that are read first. Asking for more takes four times as many. */
const FIRST = 64 * 1024;

/** An open recording and everything that's being looked at, shared by the parts of the page. */
export class CaptureDesk {
	readonly worker = new StudioWorker('capture');
	readonly opening = new Task();
	readonly reading = new Task();
	readonly listening = new Task();
	readonly saving = new Task();
	private readonly downloads = studioDownloads();
	private stops = new AbortController();

	file = $state.raw<TFile>();
	overview = $state.raw<Overview>();
	view = $state<View>('overview');

	/** What's typed, and what the packets shown were filtered with. */
	typed = $state('');
	text = $state('');
	said = $state('');
	count = $state(0);
	first = $state(0);
	rows = $state.raw<Row[]>([]);
	packet = $state.raw<PacketView>();
	safe = $state(true);

	talk = $state.raw<TalkRow>();
	conversation = $state.raw<Conversation>();
	private limit = FIRST;

	async open(file: TFile): Promise<void> {
		this.close();
		await this.opening.run(phrase('Reading {name}…', { name: file.name }), async (progress) => {
			const small = detectDevice().platform !== 'desktop';
			this.overview = await this.worker.run('open', { file, small }, { keep: 'file', progress });
			this.file = file;
			this.count = this.overview.packets;
		});
	}
	async sample(): Promise<void> {
		let blob: Blob | undefined;
		await this.opening.run(uiLabel('Making an example…'), async () => {
			blob = await this.worker.run('sample', undefined);
		});
		if (blob) await this.open({ name: 'sample-office.pcap', type: blob.type, blob });
	}
	close(): void {
		this.worker.close();
		this.downloads.reset();
		for (const task of [this.opening, this.reading, this.listening, this.saving]) task.clear();
		this.file = this.overview = this.packet = this.talk = this.conversation = undefined;
		this.view = 'overview';
		this.typed = this.text = this.said = '';
		this.rows = [];
		this.first = 0;
	}
	/** Ends what's being read, and keeps the recording open. */
	stop = (): void => {
		this.stops.abort();
		this.stops = new AbortController();
	};

	// ── Packets ───────────────────────────────────────────────────

	/** Shows the packets that fit. `packet`: the one to go to, counted from 1. */
	async show(text: string, packet?: number): Promise<boolean> {
		this.view = 'packets';
		this.typed = text;
		this.stop();
		const { signal } = this.stops;
		return this.reading.run(uiLabel('Reading rows…'), async (progress) => {
			const found = await this.worker.run('filter', { text }, { progress, signal });
			let first = 0;
			if (packet) first = await this.worker.run('place', { text, packet: packet - 1 }, { signal });
			first -= first % PAGE;
			const rows = await this.worker.run('rows', { text, from: first, count: PAGE }, { signal });
			this.text = text;
			this.said = found.said;
			this.count = found.count;
			this.first = first;
			this.rows = rows;
			this.packet = undefined;
			if (packet && rows.some((row) => row.number === packet)) await this.look(packet);
		});
	}
	async turn(first: number): Promise<void> {
		const { text } = this;
		await this.reading.run(uiLabel('Reading rows…'), async () => {
			const rows = await this.worker.run('rows', { text, from: first, count: PAGE });
			if (text !== this.text) return;
			this.rows = rows;
			this.first = first;
		});
	}
	private asked = 0;
	/** Opens a packet, counted from 1. */
	async look(number: number): Promise<void> {
		const turn = ++this.asked;
		const found = await this.worker.run('view', { packet: number - 1 }).catch(() => undefined);
		if (turn === this.asked && found) this.packet = found;
	}

	// ── Conversations ─────────────────────────────────────────────

	async listen(id: number, more = false): Promise<void> {
		this.view = 'talks';
		if (!more) {
			this.limit = FIRST;
			this.conversation = undefined;
		} else this.limit *= 4;
		this.stop();
		const { signal } = this.stops;
		await this.listening.run(uiLabel('Reading rows…'), async (progress) => {
			if (!more) this.talk = await this.worker.run('talk', { id });
			this.conversation = await this.worker.run(
				'said',
				{ id, limit: this.limit },
				{ progress, signal }
			);
		});
	}

	// ── Saving ────────────────────────────────────────────────────

	private put(blob: Blob, part: string, extension: string): void {
		const name = `${baseName(this.file!.name.replace(/\.gz$/i, ''))}${part}.${extension}`;
		this.downloads.save({ name, type: blob.type, blob });
	}
	private async save(
		work: (progress: (fraction: number) => void, signal: AbortSignal) => Promise<void>
	) {
		this.stop();
		const { signal } = this.stops;
		await this.saving.run(uiLabel('Making the file…'), (progress) => work(progress, signal));
	}
	savePackets(as: 'csv' | 'capture' | 'share'): Promise<void> {
		const { text, safe } = this;
		return this.save(async (progress, signal) => {
			const { blob, extension } = await this.worker.run(
				'savePackets',
				{ text, as, safe },
				{ progress, signal }
			);
			this.put(blob, as === 'share' ? '-to-share' : text ? '-filtered' : '-packets', extension);
		});
	}
	/** One of the lists, for Records. */
	records<K extends ListKind>(kind: K): Listing<Rows[K]> {
		return {
			load: async (query) => {
				const found: Listed<ListKind> = await this.worker.run('list', { ...query, kind });
				return found as Listed<K>;
			},
			save: (query) => this.saveList({ ...query, kind })
		};
	}
	private saveList(query: Omit<ListQuery, 'from' | 'count'>): Promise<void> {
		const parts = {
			talks: 'conversations',
			pairs: 'pairs',
			names: 'names',
			web: 'web',
			tls: 'tls',
			signIns: 'sign-ins'
		};
		return this.save(async (_progress, signal) => {
			const blob = await this.worker.run('saveList', query);
			if (!signal.aborted) this.put(blob, `-${parts[query.kind]}`, 'csv');
		});
	}
	/** A page, picture or download from the recording. Returns what's wrong with it. */
	async saveWeb(id: number, sent: boolean): Promise<void> {
		await this.save(async (progress, signal) => {
			const found = await this.worker.run('saveWeb', { id, sent }, { progress, signal });
			const { blob, packed } = found;
			this.downloads.save({
				name: packed ? `${found.name}.${packed}` : found.name,
				type: 'application/octet-stream',
				blob
			});
			if (found.missing)
				this.saving.said = phrase(
					'{count} bytes of this file aren’t in the recording, so it may not open.',
					{ count: found.missing.toLocaleString(language.intl) }
				);
		});
	}
	saveSide(id: number, side: 0 | 1): Promise<void> {
		return this.save(async (progress, signal) => {
			const { blob } = await this.worker.run('saveSide', { id, side }, { progress, signal });
			this.put(blob, side ? '-server' : '-client', 'bin');
		});
	}
}
