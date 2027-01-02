import { baseName, phrase, uiLabel, type TFile } from '@tiffin/core';
import type { MatchBy } from '@tiffin/tools/security/nmap/compare';
import type { Changes, ScanOverview } from '@tiffin/tools/security/nmap/open';
import type { ReportWords } from '@tiffin/tools/security/nmap/report';
import type { Host } from '@tiffin/tools/security/nmap/scan';
import type { ScanRows, ScanSavedAs } from '#lib/engine/jobs/scans.js';
import { StudioWorker } from '#lib/engine/studio-worker.js';
import { Task } from '../data/task.svelte.js';
import { studioDownloads } from '../downloads';
import type { Found, Listing } from './records.js';

export type View = 'overview' | 'hosts' | 'services' | 'changes' | 'report';

/** An open scan, and another one to compare it with, shared by the parts of the page. */
export class ScanDesk {
	readonly worker = new StudioWorker('scans');
	readonly opening = new Task();
	readonly reading = new Task();
	readonly saving = new Task();
	private readonly downloads = studioDownloads();

	overview = $state.raw<ScanOverview>();
	view = $state<View>('overview');
	changes = $state.raw<Changes>();
	by = $state<MatchBy>('address');
	host = $state.raw<Host>();
	/** Which host is open, and what the list of hosts was searched for from somewhere else. */
	id = $state(-1);
	search = $state('');
	safe = $state(true);
	private added = 0;

	async open(file: TFile): Promise<void> {
		this.close();
		await this.opening.run(phrase('Reading {name}…', { name: file.name }), async (progress) => {
			this.overview = await this.worker.run('open', { file }, { keep: 'file', progress });
		});
	}
	async sample(): Promise<void> {
		let files: { name: string; blob: Blob }[] = [];
		await this.opening.run(uiLabel('Making an example…'), async () => {
			files = await this.worker.run('sample', undefined);
		});
		const [scan, older] = files.map(({ name, blob }) => ({ name, type: blob.type, blob }));
		if (!scan || !older) return;
		await this.open(scan);
		await this.add(older);
		this.view = 'overview';
	}
	/** Another scan. From then on, the page is about the later of both. */
	async add(file: TFile): Promise<void> {
		this.view = 'changes';
		await this.reading.run(phrase('Reading {name}…', { name: file.name }), async (progress) => {
			// Which one is shown depends on all that came before, so a new worker adds them all again.
			const keep = `added ${++this.added}`;
			const both = await this.worker.run('add', { file, by: this.by }, { keep, progress });
			this.changes = both.changes;
			this.overview = both.overview;
			this.host = undefined;
			this.id = -1;
			this.search = '';
		});
	}
	async match(by: MatchBy): Promise<void> {
		this.by = by;
		if (this.changes) this.changes = await this.worker.run('match', { by });
	}
	close(): void {
		this.worker.close();
		this.downloads.reset();
		for (const task of [this.opening, this.reading, this.saving]) task.clear();
		this.overview = this.changes = this.host = undefined;
		this.view = 'overview';
		this.by = 'address';
		this.id = -1;
		this.search = '';
	}
	stop = (): void => this.close();

	// ── Hosts ─────────────────────────────────────────────────────

	async look(id: number): Promise<void> {
		this.view = 'hosts';
		this.id = id;
		const host = await this.worker.run('host', { id });
		if (this.id === id) this.host = host;
	}
	async place(address: string): Promise<void> {
		const id = await this.worker.run('place', { address });
		if (id >= 0) await this.look(id);
	}
	/** All hosts that have something in common. */
	find(text: string): void {
		this.search = text;
		this.view = 'hosts';
	}

	// ── Lists and saving ──────────────────────────────────────────

	records<K extends keyof ScanRows>(kind: K): Listing<ScanRows[K]> {
		return {
			load: async (query) => {
				const found: Found<unknown> = await this.worker.run('list', { ...query, kind });
				return found as Found<ScanRows[K]>;
			},
			save: (query) =>
				this.saving.run(uiLabel('Making the file…'), async () =>
					this.put(
						await this.worker.run('saveList', { ...query, kind, safe: this.safe }),
						`-${kind}`,
						'csv'
					)
				)
		};
	}
	private put(blob: Blob, part: string, extension: string): void {
		const name = `${baseName(this.overview!.name.replace(/\.gz$/i, ''))}${part}.${extension}`;
		this.downloads.save({ name, type: blob.type, blob });
	}
	save(as: ScanSavedAs, words: ReportWords, scripts: boolean): Promise<boolean> {
		const { safe } = this;
		return this.saving.run(uiLabel('Making the file…'), async () =>
			this.put(
				await this.worker.run('save', { as, words, scripts, safe }),
				as === 'md' || as === 'html' ? '-report' : '',
				as
			)
		);
	}
}
