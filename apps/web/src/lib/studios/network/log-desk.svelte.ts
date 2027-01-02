import { baseName, detectDevice, phrase, uiLabel, type TFile, type UiMessage } from '@tiffin/core';
import { anything, type EventRow, type Wanted } from '@tiffin/tools/security/evtx/find';
import type { LogListKind, LogLists, LogOverview } from '@tiffin/tools/security/evtx/overview';
import type { SavedAs } from '@tiffin/tools/security/evtx/save';
import type { EventView } from '@tiffin/tools/security/evtx/view';
import type { Listing as Rows } from '@tiffin/tools/security/listing';
import { StudioWorker } from '#lib/engine/studio-worker.js';
import { Task } from '../data/task.svelte.js';
import { studioDownloads } from '../downloads';
import type { Found, Listing } from './records.js';
import { together } from './together.js';

export const PAGE = 100;
export type LogRow<K extends LogListKind> = LogLists[K] extends Rows<infer T> ? T : never;

/** Open event logs and everything that's being looked at, shared by the parts of the page. */
export class LogDesk {
	readonly worker = new StudioWorker('events');
	readonly opening = new Task();
	readonly reading = new Task();
	readonly saving = new Task();
	private readonly downloads = studioDownloads();
	private stops = new AbortController();

	files = $state.raw<TFile[]>([]);
	overview = $state.raw<LogOverview>();
	/** Files that aren't event logs. */
	left = $state.raw<UiMessage[]>([]);
	view = $state<'overview' | 'events'>('overview');

	/** What's typed, and what the events shown were filtered with. */
	wanted = $state<Wanted>({ ...anything });
	private shown: Wanted = { ...anything };
	filtered = $state(false);
	count = $state(0);
	first = $state(0);
	rows = $state.raw<EventRow[]>([]);
	event = $state.raw<EventView>();
	/** An event that can't be read says so where the event would be. */
	readonly looking = new Task();
	safe = $state(true);
	/** Times in the table as UTC, for comparing with other logs. */
	utc = $state(false);

	/** Opens files together with those that are open. */
	async open(more: TFile[]): Promise<void> {
		const files = await together(this.files, more);
		this.close();
		const name = files.length === 1 ? files[0]!.name : '';
		await this.opening.run(
			name ? phrase('Reading {name}…', { name }) : uiLabel('Reading the log…'),
			async (progress) => {
				const small = detectDevice().platform !== 'desktop';
				const { overview, left } = await this.worker.run(
					'open',
					{ files, small },
					{ keep: 'file', progress }
				);
				this.overview = overview;
				this.left = left;
				this.files = files;
				this.count = overview.events;
			}
		);
	}
	async sample(): Promise<void> {
		let files: { name: string; blob: Blob }[] = [];
		await this.opening.run(uiLabel('Making an example…'), async () => {
			files = await this.worker.run('sample', undefined);
		});
		if (files.length)
			await this.open(files.map(({ name, blob }) => ({ name, type: blob.type, blob })));
	}
	close(): void {
		this.worker.close();
		this.downloads.reset();
		for (const task of [this.opening, this.reading, this.looking, this.saving]) task.clear();
		this.files = this.left = [];
		this.overview = this.event = undefined;
		this.view = 'overview';
		this.wanted = { ...anything };
		this.shown = { ...anything };
		this.filtered = false;
		this.rows = [];
		this.first = 0;
	}
	/** Ends what's being read, and keeps the logs open. */
	stop = (): void => {
		this.stops.abort();
		this.stops = new AbortController();
	};

	// ── Events ────────────────────────────────────────────────────

	/** Shows the events that fit, and nothing else of what was asked for before. */
	show(part: Partial<Wanted>): Promise<boolean> {
		this.view = 'events';
		this.wanted = { ...anything, newest: this.wanted.newest, ...part };
		return this.find();
	}
	find(): Promise<boolean> {
		const wanted = $state.snapshot(this.wanted);
		this.stop();
		const { signal } = this.stops;
		return this.reading.run(uiLabel('Reading rows…'), async (progress) => {
			const count = await this.worker.run('count', { wanted }, { progress, signal });
			const rows = await this.worker.run('rows', { wanted, from: 0, count: PAGE }, { signal });
			this.shown = wanted;
			this.filtered = count < (this.overview?.events ?? 0);
			this.count = count;
			this.first = 0;
			this.rows = rows;
			this.event = undefined;
			this.looking.clear();
		});
	}
	async turn(first: number): Promise<void> {
		const wanted = this.shown;
		await this.reading.run(uiLabel('Reading rows…'), async () => {
			const rows = await this.worker.run('rows', { wanted, from: first, count: PAGE });
			if (wanted !== this.shown) return;
			this.rows = rows;
			this.first = first;
		});
	}
	private asked = 0;
	async look(row: number): Promise<void> {
		const turn = ++this.asked;
		await this.looking.run(uiLabel('Reading the log…'), async () => {
			const found = await this.worker.run('view', { row });
			if (turn === this.asked) this.event = found;
		});
		if (this.looking.error && turn === this.asked) this.event = undefined;
	}

	// ── Lists and saving ──────────────────────────────────────────

	records<K extends LogListKind>(kind: K): Listing<LogRow<K>> {
		return {
			load: async (query) => {
				const found: Found<unknown> = await this.worker.run('list', { ...query, kind });
				return found as Found<LogRow<K>>;
			},
			save: (query) =>
				this.save(async (_progress, signal) => {
					const blob = await this.worker.run('saveList', { ...query, kind, safe: this.safe });
					const part = {
						signIns: 'sign-ins',
						account: 'accounts',
						program: 'programs',
						protection: 'protection',
						kinds: 'events'
					}[kind];
					if (!signal.aborted) this.put(blob, `-${part}`, 'csv');
				})
		};
	}
	private put(blob: Blob, part: string, extension: string): void {
		const name = this.files.length === 1 ? baseName(this.files[0]!.name) : 'event-logs';
		this.downloads.save({ name: `${name}${part}.${extension}`, type: blob.type, blob });
	}
	private async save(
		work: (progress: (fraction: number) => void, signal: AbortSignal) => Promise<void>
	) {
		this.stop();
		const { signal } = this.stops;
		await this.saving.run(uiLabel('Making the file…'), (progress) => work(progress, signal));
	}
	saveEvents(as: SavedAs): Promise<void> {
		const { shown: wanted, safe } = this;
		return this.save(async (progress, signal) =>
			this.put(
				await this.worker.run('save', { wanted, as, safe }, { progress, signal }),
				this.filtered ? '-filtered' : '-events',
				as
			)
		);
	}
}
