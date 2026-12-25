<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { onDestroy, onMount } from 'svelte';
	import { baseName, formatBytes, phrase, uiLabel, type TFile, type UiMessage } from '@tiffin/core';
	import { isLogOf, quote } from '@tiffin/tools/lib/sqlite';
	import type { DatabaseInfo, Rows, TableInfo } from '@tiffin/tools/lib/sqlite-file';
	import { StudioWorker } from '#lib/engine/studio-worker.js';
	import { keys } from '#lib/keys.svelte.js';
	import Button from '#lib/ui/Button.svelte';
	import CopyButton from '#lib/ui/CopyButton.svelte';
	import DataTable from '#lib/ui/DataTable.svelte';
	import DropZone from '#lib/ui/DropZone.svelte';
	import Icon from '#lib/ui/Icon.svelte';
	import Segmented from '#lib/ui/Segmented.svelte';
	import DataDesk from '../DataDesk.svelte';
	import { studioDownloads } from '../downloads';
	import { picked } from '../file-selection';
	import { createSqlWorker } from '../sql-client';
	import { focusOn } from './focus';
	import FormulaGuard from './FormulaGuard.svelte';
	import Pager from './Pager.svelte';
	import { rowCount, shownCell } from './shown';
	import { Task } from './task.svelte.js';
	import TaskStatus from './TaskStatus.svelte';

	let { takeFiles }: { takeFiles: () => TFile[] } = $props();

	const PAGE = 100;
	const RESULTS = 1000;
	const worker = new StudioWorker('database', createSqlWorker);
	const downloads = studioDownloads();
	const opening = new Task();
	const reading = new Task();
	const querying = new Task();
	const saving = new Task();
	let file = $state.raw<TFile>();
	let info = $state.raw<DatabaseInfo>();
	/** A -wal file with another database's name. It's used only if the visitor says so. */
	let stray = $state.raw<TFile>();
	let refused = $state<UiMessage>('');
	let filter = $state('');
	let table = $state.raw<TableInfo>();
	let view = $state<'rows' | 'structure' | 'query'>('rows');
	let typed = $state('');
	let search = $state('');
	let first = $state(0);
	let page = $state.raw<Rows>();
	let total = $state.raw<number | null>();
	let sql = $state('');
	let result = $state.raw<Rows & { ms: number }>();
	let ran = $state('');
	let safe = $state(true);
	let started = 0;
	/** Position of the rows asked for last. They may not be there yet. */
	let asked = 0;

	const groups = $derived.by(() => {
		const wanted = filter.trim().toLowerCase();
		const match = (t: TableInfo) => t.name.toLowerCase().includes(wanted);
		const all = info?.tables ?? [];
		return [
			{
				label: uiLabel('Tables'),
				list: all.filter((t) => (t.kind === 'table' || t.kind === 'virtual') && match(t))
			},
			{ label: uiLabel('Views'), list: all.filter((t) => t.kind === 'view' && match(t)) },
			// What full-text and map indexes keep their data in.
			{
				label: uiLabel('Internal tables'),
				list: all.filter((t) => t.kind === 'shadow' && match(t))
			}
		].filter(({ list }) => list.length);
	});
	const parts = $derived(
		(info?.schema ?? []).filter(
			({ type, table: on }) => (type === 'index' || type === 'trigger') && on === table?.name
		)
	);
	const definition = $derived(
		info?.schema.find(
			({ type, name }) => (type === 'table' || type === 'view') && name === table?.name
		)?.sql ?? ''
	);

	onMount(() => {
		const files = takeFiles();
		if (files.length) void add(files);
	});
	onDestroy(() => {
		clearTimeout(pause);
		worker.close();
	});

	/** A database, or a database with its -wal file. An app's -shm file holds nothing of its own. */
	async function add(files: TFile[]) {
		refused = '';
		const logs = files.filter(({ name }) => /-wal$/i.test(name));
		const mains = files.filter(({ name }) => !/-(?:wal|shm|journal)$/i.test(name));
		if (mains.length > 1 || logs.length > 1)
			return void (refused = uiLabel('Choose one database at a time.'));
		const main = mains[0] ?? (logs.length ? file : undefined);
		if (!main)
			return void (refused = uiLabel(
				'Choose the database itself too. This file only goes with it.'
			));
		await open(main, logs[0]);
	}

	async function open(next: TFile, log?: TFile, sure = false) {
		const other = log && !isLogOf(log.name, next.name) ? log : undefined;
		reset();
		await opening.run(phrase('Opening {name}…', { name: next.name }), async () => {
			const found = await worker.run(
				'open',
				{ file: next, log: other && !sure ? undefined : log },
				{ keep: 'file' }
			);
			file = next;
			info = found;
			stray = other;
			const start = found.tables.find((t) => t.kind !== 'shadow' && t.columns.length);
			if (start) choose(start);
		});
	}

	async function sample() {
		let blob: Blob | undefined;
		await opening.run(uiLabel('Making an example…'), async () => {
			blob = await worker.run('sample', undefined);
		});
		if (blob) await open({ name: 'example-orders.sqlite', type: blob.type, blob });
	}

	function reset() {
		clearTimeout(pause);
		worker.close();
		downloads.reset();
		for (const task of [opening, reading, querying, saving]) task.clear();
		file = info = stray = table = page = result = undefined;
		filter = typed = search = sql = refused = '';
		view = 'rows';
	}

	function close() {
		reset();
		void focusOn('db-file');
	}

	const readyMade = ({ name }: TableInfo) => `SELECT *\nFROM ${quote(name)}\nLIMIT 100;`;

	function choose(next: TableInfo) {
		clearTimeout(pause);
		// An export that's still being made carries on, and keeps its Cancel button.
		if (!saving.busy) {
			downloads.reset();
			saving.clear();
		}
		// A query that somebody has changed is theirs, and stays.
		if (!sql.trim() || (table && sql === readyMade(table))) sql = readyMade(next);
		table = next;
		page = undefined;
		typed = search = '';
		void read(0);
	}

	/**
	 * A search of a large table can take a while. Don't make the next one wait for it, unless an export or a query
	 * is running too: they would stop with it.
	 */
	function hurry() {
		if (reading.busy && !saving.busy && !querying.busy && performance.now() - started > 700)
			worker.cancel();
	}

	/** Stops the export or the query, and with it the worker, so rows that waited behind it are asked for again. */
	function stop() {
		worker.cancel();
		void read(asked);
	}

	async function read(from: number) {
		const now = table;
		if (!now) return;
		asked = from;
		if (from === 0) total = undefined;
		if (now.problem) return;
		hurry();
		started = performance.now();
		const words = search;
		const done = await reading.run(uiLabel('Reading rows…'), async () => {
			const rows = await worker.run('browse', {
				table: now,
				offset: from,
				limit: PAGE,
				search: words
			});
			if (table !== now || search !== words) return;
			page = rows;
			first = from;
		});
		if (reading.error) page = undefined;
		if (!done || total !== undefined || table !== now || search !== words) return;
		if (page && !page.more) return void (total = from + page.rows.length);
		await reading.run(uiLabel('Counting rows…'), async () => {
			const count = await worker.run('count', { table: now, search: words });
			if (table === now && search === words) total = count;
		});
	}

	let pause: ReturnType<typeof setTimeout> | undefined;
	function find() {
		clearTimeout(pause);
		pause = setTimeout(() => {
			if (search === typed.trim()) return;
			search = typed.trim();
			void read(0);
		}, 300);
	}

	async function run() {
		if (querying.busy || !sql.trim()) return;
		downloads.reset();
		const text = sql;
		let found: typeof result;
		result = undefined;
		const done = await querying.run(uiLabel('Running the query…'), async () => {
			found = await worker.run('query', { sql: text, limit: RESULTS });
		});
		// Not if somebody stopped waiting for it.
		if (!done) return;
		result = found;
		ran = text;
	}

	async function save(format: 'csv' | 'json') {
		const query = view === 'query';
		if (query ? !ran : !table) return;
		downloads.reset();
		// Another table can be open by the time the file is ready, so its name is settled now.
		const part = query ? 'query-result' : table!.name.replace(/[^\p{L}\p{M}\p{N}_-]+/gu, '_');
		const name = `${baseName(file!.name)}-${part}.${format}`;
		const input = query
			? { what: { sql: ran }, format, safe }
			: { what: { table: table!, search }, format, safe, total: total ?? undefined };
		await saving.run(uiLabel('Making the file…'), async (progress) => {
			const { blob } = await worker.run('save', input, { progress });
			downloads.save({ name, type: blob.type, blob });
		});
	}
</script>

{#snippet exports(none: boolean)}
	{@const disabled = none || saving.busy || querying.busy}
	<FormulaGuard bind:checked={safe} />
	<div class="actions">
		<Button
			variant={view === 'rows' ? 'primary' : 'secondary'}
			icon="download"
			{disabled}
			onclick={() => save('csv')}
		>
			{tr('Save as CSV')}
		</Button>
		<Button icon="download" {disabled} onclick={() => save('json')}>
			{tr('Save as JSON')}
		</Button>
	</div>
{/snippet}

<DataDesk single={!info} aside>
	<section class="card pane" aria-labelledby="db-file">
		<h2 id="db-file" tabindex="-1">{tr('Database')}</h2>
		<DropZone
			paste
			onreject={(message: string) => (refused = message)}
			onfiles={(files: File[]) => add(files.map(picked))}
			title={info ? tr('Open another file') : tr('Add a .db or .sqlite file')}
			hint={tr('With its -wal file, if there is one. Only read, never changed.')}
		/>
		{#if !info}
			<div class="actions">
				<Button icon="play" onclick={sample}>{tr('Try a sample')}</Button>
			</div>
		{/if}
		{#if refused}<p role="alert">{tr(refused)}</p>{/if}
		<TaskStatus task={opening} oncancel={() => worker.cancel()} />
		{#if info && file}
			<p class="hint">
				<strong><bdi>{file.name}</bdi></strong><br />
				<span class="muted">
					{tr('{size} · pages of {page} · SQLite {version}', {
						size: formatBytes(file.blob.size),
						page: formatBytes(info.pageSize),
						version: info.version
					})}
				</span>
			</p>
			{#if stray && info.log !== 'empty'}
				<div class="note">
					<p class="hint" role="status">
						<Icon name="triangle-exclamation-point" size={16} />
						{tr(
							'“{log}” is named after another database, so its changes may not belong to this one.',
							{ log: stray.name }
						)}
					</p>
					{#if info.log !== 'applied'}
						<div class="actions">
							<Button
								size="sm"
								onclick={() => {
									void open(file!, stray, true);
									void focusOn('db-file');
								}}
							>
								{tr('Use it anyway')}
							</Button>
						</div>
					{/if}
				</div>
			{/if}
			{#if info.log === 'missing'}
				<div class="note">
					<p class="hint">
						<Icon name="triangle-exclamation-point" size={16} />
						{tr(
							'This database can keep its latest changes in a second file, {name}. If that file exists, open it too, or recent rows may be missing.',
							{ name: `${file.name}-wal` }
						)}
					</p>
					<DropZone
						multiple={false}
						title={tr('The -wal file')}
						onfiles={(files: File[]) => add(files.map(picked))}
					>
						{#snippet children(choosing)}
							<Button size="sm" icon="folder-open" onclick={choosing}>
								{tr('Choose the -wal file')}
							</Button>
						{/snippet}
					</DropZone>
				</div>
			{:else if info.log === 'applied'}
				<p class="hint">
					{tr('Includes {count} changed pages from the -wal file.', {
						count: info.logPages.toLocaleString()
					})}
				</p>
			{:else if info.log === 'empty'}
				<p class="hint">{tr('The -wal file has nothing to add.')}</p>
			{/if}
			{#if info.tables.length > 12}
				<label>
					{tr('Find a table')}
					<input class="input" type="search" autocomplete="off" bind:value={filter} />
				</label>
			{/if}
			<nav aria-label={tr('Tables and views')}>
				{#each groups as { label, list } (label)}
					<h3>{tr(label)}</h3>
					<ul>
						{#each list as item (item.name)}
							<li>
								<button
									type="button"
									aria-current={item === table ? 'true' : undefined}
									onclick={() => choose(item)}
								>
									<bdi>{item.name}</bdi>
								</button>
							</li>
						{/each}
					</ul>
				{:else}
					<p class="muted">
						{filter ? tr('Nothing has that name.') : tr('This database has no tables.')}
					</p>
				{/each}
			</nav>
			<div class="actions">
				<Button variant="ghost" icon="x" onclick={close}>{tr('Close')}</Button>
			</div>
		{/if}
	</section>

	{#if info}
		<section class="card pane" aria-labelledby="db-table">
			<h2 id="db-table"><bdi>{view === 'query' ? tr('Query') : (table?.name ?? '–')}</bdi></h2>
			<Segmented
				label={tr('View')}
				bind:value={
					() => view,
					(next) => {
						if (!saving.busy) saving.clear();
						view = next;
					}
				}
				options={[
					{ value: 'rows', label: uiLabel('Rows'), icon: 'table' },
					{ value: 'structure', label: uiLabel('Structure'), icon: 'columns-3' },
					{ value: 'query', label: uiLabel('Query'), icon: 'database-search' }
				]}
			/>
			{#if view === 'query'}
				<label>
					{tr('A SELECT query')}
					<textarea
						dir="ltr"
						class="input mono"
						rows="6"
						spellcheck="false"
						autocapitalize="off"
						autocomplete="off"
						bind:value={sql}
						onkeydown={(e) => {
							if (e.key !== 'Enter' || !(e.metaKey || e.ctrlKey)) return;
							e.preventDefault();
							void run();
						}}></textarea>
				</label>
				<div class="actions">
					<Button
						variant="primary"
						icon="play"
						disabled={querying.busy || !sql.trim()}
						onclick={run}
					>
						{tr('Run')}
						{#if keys.combo('Enter')}<kbd class="kbd">{keys.combo('Enter')}</kbd>{/if}
					</Button>
				</div>
				<!-- Stopping the worker would stop an export that's running too, so then only the wait ends. -->
				<TaskStatus task={querying} oncancel={() => (saving.busy ? querying.clear() : stop())} />
				{#if result}
					<p class="hint" role="status">
						{tr('{rows} · {ms} ms', {
							rows: result.more
								? tr('The first {count} rows. Saving keeps all of them.', {
										count: result.rows.length.toLocaleString()
									})
								: rowCount(result.rows.length),
							ms: result.ms < 1 ? '<1' : Math.round(result.ms).toLocaleString()
						})}
					</p>
					<DataTable
						label={tr('Query result')}
						columns={result.columns}
						rows={result.rows.map((row) => row.map(shownCell))}
					/>
					{@render exports(false)}
				{/if}
			{:else if !table}
				<p>{tr('Choose a table to see what’s in it.')}</p>
			{:else if view === 'rows'}
				{#if table.problem}
					<p role="alert">{table.problem}</p>
				{:else}
					<label>
						{tr('Search every column')}
						<input
							class="input"
							type="search"
							autocomplete="off"
							bind:value={typed}
							oninput={find}
						/>
					</label>
					{#if page}
						{@const rows = page.rows}
						<DataTable
							label={tr('Rows of {name}', { name: table.name })}
							columns={page.columns}
							rows={rows.map((row) => row.map(shownCell))}
							numberOf={(index: number) => first + index + 1}
							height={480}
						/>
						<Pager
							{first}
							count={rows.length}
							size={PAGE}
							{total}
							more={page.more}
							disabled={reading.busy}
							onturn={read}
						/>
						<p class="hint muted">{tr('∅ is NULL. "" is empty text.')}</p>
					{/if}
					<!-- The same here, for an export or a query. -->
					<TaskStatus
						task={reading}
						oncancel={() => (saving.busy || querying.busy ? reading.clear() : worker.cancel())}
					/>
					{@render exports(!page?.rows.length)}
				{/if}
			{:else}
				<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
				<div class="scroll" role="region" aria-label={tr('Columns')} tabindex="0">
					<table>
						<thead>
							<tr>
								<th scope="col">{tr('Column')}</th>
								<th scope="col">{tr('Type')}</th>
								<th scope="col">{tr('Rules')}</th>
							</tr>
						</thead>
						<tbody>
							{#each table.columns as column (column.name)}
								<tr>
									<th scope="row"><bdi>{column.name}</bdi></th>
									<td class="mono">{column.type || '–'}</td>
									<td>
										{[
											column.key ? tr('Primary key') : '',
											column.notNull ? tr('Required') : '',
											column.generated ? tr('Calculated') : '',
											column.fallback === null
												? ''
												: tr('Default {value}', { value: column.fallback })
										]
											.filter(Boolean)
											.join(' · ')}
									</td>
								</tr>
							{/each}
						</tbody>
					</table>
				</div>
				{#if definition}
					<div class="actions between">
						<h3>{tr('Definition')}</h3>
						<CopyButton text={definition} />
					</div>
					<pre dir="ltr">{definition}</pre>
				{/if}
				{#each parts as part (`${part.type} ${part.name}`)}
					<h3>
						{part.type === 'index' ? tr('Index') : tr('Trigger')}
						<bdi>{part.name}</bdi>
					</h3>
					{#if part.sql}
						<pre dir="ltr">{part.sql}</pre>
					{:else}
						<p class="hint muted">{tr('Made by SQLite for a UNIQUE or PRIMARY KEY rule.')}</p>
					{/if}
				{/each}
			{/if}
			<TaskStatus task={saving} oncancel={stop} />
		</section>
	{/if}
</DataDesk>

<style>
	nav {
		display: grid;
		gap: var(--s-2);
	}
	nav h3 {
		font-size: var(--fs-14);
		color: var(--muted);
	}
	ul {
		display: grid;
		max-height: 26rem;
		margin: 0;
		padding: 0;
		overflow: auto;
		list-style: none;
	}
	nav button {
		width: 100%;
		min-height: 36px;
		padding: var(--s-1) var(--s-3);
		border: 0;
		border-radius: var(--r-input);
		background: none;
		text-align: start;
		cursor: pointer;
	}
	nav button:hover {
		background: var(--tile);
	}
	nav button[aria-current] {
		background: var(--primary-soft);
		color: var(--accent);
		font-weight: 600;
	}
	nav button:focus-visible {
		outline-offset: -2px;
	}
	@media (pointer: coarse) {
		nav button {
			min-height: 44px;
		}
	}
	.note {
		display: grid;
		gap: var(--s-2);
		padding: var(--s-3);
		border: 1px solid color-mix(in srgb, var(--warning) 35%, transparent);
		border-radius: var(--r-input);
	}
	.note :global(svg) {
		display: inline;
		vertical-align: -3px;
		color: var(--warning);
	}
	.note :global(.drop) {
		border: 0;
		background: none;
	}
	.between {
		justify-content: space-between;
	}
	.scroll {
		overflow-wrap: break-word;
	}
	pre {
		margin: 0;
		padding: var(--s-3);
		overflow: auto;
		border: 1px solid var(--line);
		border-radius: var(--r-input);
		background: var(--tile);
		font-size: var(--fs-14);
		tab-size: 2;
		white-space: pre-wrap;
	}
</style>
