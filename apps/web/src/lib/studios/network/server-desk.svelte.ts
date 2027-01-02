import { baseName, phrase, uiLabel, type TFile, type UiMessage } from '@tiffin/core';
import type { Listing as Rows } from '@tiffin/tools/security/listing';
import type {
	FoundLine,
	ListKind,
	Lists,
	Overview,
	Wanted
} from '@tiffin/tools/security/serverlog/open';
import { StudioWorker } from '#lib/engine/studio-worker.js';
import { Task } from '../data/task.svelte.js';
import { studioDownloads } from '../downloads';
import type { Found, Listing } from './records.js';

export type ServerRow<K extends ListKind> = Lists[K] extends Rows<infer T> ? T : never;
export type View = 'overview' | 'lines' | 'block';
/** Lines that are shown first. Asking for more takes four times as many. */
const FIRST = 200;

/** Open server logs and everything that's being looked at, shared by the parts of the page. */
export class ServerDesk {
	readonly worker = new StudioWorker('logs');
	readonly opening = new Task();
	readonly reading = new Task();
	readonly saving = new Task();
	private readonly downloads = studioDownloads();
	private stops = new AbortController();

	files = $state.raw<TFile[]>([]);
	overview = $state.raw<Overview>();
	/** Files that aren't logs. */
	left = $state.raw<UiMessage[]>([]);
	view = $state<View>('overview');
	safe = $state(true);

	wanted = $state<Wanted>({ text: '', only: '' });
	private shown: Wanted = { text: '', only: '' };
	lines = $state.raw<FoundLine[]>();
	count = $state(0);
	private most = FIRST;

	/** Opens files together with those that are open. */
	async open(more: TFile[]): Promise<void> {
		const files = [...this.files, ...more].filter(
			(file, i, all) =>
				all.findIndex(({ name, blob }) => name === file.name && blob.size === file.blob.size) === i
		);
		this.close();
		const name = files.length === 1 ? files[0]!.name : '';
		await this.opening.run(
			name ? phrase('Reading {name}…', { name }) : uiLabel('Reading the log…'),
			async (progress) => {
				const { overview, left } = await this.worker.run(
					'open',
					{ files },
					{ keep: 'file', progress }
				);
				this.overview = overview;
				this.left = left;
				this.files = files;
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
		for (const task of [this.opening, this.reading, this.saving]) task.clear();
		this.files = this.left = [];
		this.overview = this.lines = undefined;
		this.view = 'overview';
		this.wanted = { text: '', only: '' };
		this.count = 0;
	}
	/** Ends what's being read, and keeps the logs open. */
	stop = (): void => {
		this.stops.abort();
		this.stops = new AbortController();
	};

	// ── Lines ─────────────────────────────────────────────────────

	show(text: string, only: Wanted['only'] = ''): Promise<boolean> {
		this.view = 'lines';
		this.wanted = { text, only };
		return this.find();
	}
	find(more = false): Promise<boolean> {
		const wanted = more ? this.shown : $state.snapshot(this.wanted);
		this.most = more ? this.most * 4 : FIRST;
		this.stop();
		const { signal } = this.stops;
		return this.reading.run(uiLabel('Reading the log…'), async (progress) => {
			const { most } = this;
			const found = await this.worker.run('find', { wanted, most }, { progress, signal });
			this.shown = wanted;
			this.lines = found.lines;
			this.count = found.count;
		});
	}

	// ── Lists and saving ──────────────────────────────────────────

	records<K extends ListKind>(kind: K): Listing<ServerRow<K>> {
		return {
			load: async (query) => {
				const found: Found<unknown> = await this.worker.run('list', { ...query, kind });
				return found as Found<ServerRow<K>>;
			},
			save: (query) =>
				this.save(async () =>
					this.put(
						await this.worker.run('saveList', { ...query, kind, safe: this.safe }),
						`-${kind === 'signIns' ? 'sign-ins' : kind}`,
						'csv'
					)
				)
		};
	}
	put(blob: Blob, part: string, extension: string): void {
		const name =
			this.files.length === 1 ? baseName(this.files[0]!.name.replace(/\.gz$/i, '')) : 'server-logs';
		this.downloads.save({ name: `${name}${part}.${extension}`, type: blob.type, blob });
	}
	private async save(
		work: (progress: (fraction: number) => void, signal: AbortSignal) => Promise<void>
	) {
		this.stop();
		const { signal } = this.stops;
		await this.saving.run(uiLabel('Making the file…'), (progress) => work(progress, signal));
	}
	saveLines(): Promise<void> {
		const { shown: wanted } = this;
		return this.save(async (progress, signal) =>
			this.put(
				await this.worker.run('saveLines', { wanted }, { progress, signal }),
				'-lines',
				'txt'
			)
		);
	}
}
