<script lang="ts">
	import { language, ltr, tr } from '#lib/i18n/messages.svelte.js';
	import { onDestroy, untrack } from 'svelte';
	import { baseName, formatBytes, phrase, uiLabel, type TFile, type UiMessage } from '@tiffin/core';
	import type { ParquetInfo, ParquetRows } from '@tiffin/tools/lib/parquet';
	import { StudioWorker } from '#lib/engine/studio-worker.js';
	import Button from '#lib/ui/Button.svelte';
	import DataTable from '#lib/ui/DataTable.svelte';
	import Segmented from '#lib/ui/Segmented.svelte';
	import DataDesk from '../DataDesk.svelte';
	import { studioDownloads } from '../downloads';
	import PrivateFile from '../PrivateFile.svelte';
	import { focusOn } from './focus';
	import FormulaGuard from './FormulaGuard.svelte';
	import Pager from './Pager.svelte';
	import { shownCell } from './shown';
	import { Task } from './task.svelte.js';
	import TaskStatus from './TaskStatus.svelte';

	let { takeFiles }: { takeFiles: () => TFile[] } = $props();

	const PAGE = 100;
	/** Every column of a page has to be read and drawn. Files can have thousands. */
	const SHOWN = 50;
	const worker = new StudioWorker('parquet');
	const downloads = studioDownloads();
	const opening = new Task();
	const reading = new Task();
	const saving = new Task();
	let file = $state.raw<TFile>();
	let info = $state.raw<ParquetInfo>();
	let refused = $state<UiMessage>('');
	let view = $state<'rows' | 'schema' | 'storage'>('rows');
	let left = $state.raw<ReadonlySet<string>>(new Set());
	let filter = $state('');
	let first = $state(0);
	let wanted = $state<number | null>(1);
	/** With the position it was read from: `first` moves on before the rows are there. */
	let page = $state.raw<ParquetRows & { from: number }>();
	let safe = $state(true);
	let started = 0;

	const chosen = $derived((info?.columns ?? []).filter((name) => !left.has(name)));
	const shown = $derived(chosen.slice(0, SHOWN));
	const listed = $derived(
		(info?.columns ?? []).filter((name) => name.toLowerCase().includes(filter.trim().toLowerCase()))
	);
	const size = (of: 'compressed' | 'uncompressed') =>
		(info?.groups ?? []).reduce((sum, group) => sum + group[of], 0);

	onDestroy(() => {
		// An example that's still loading would otherwise open in a new worker that nothing stops.
		opening.clear();
		worker.close();
	});

	async function open(next: TFile) {
		reset();
		await opening.run(phrase('Opening {name}…', { name: next.name }), async () => {
			const found = await worker.run('open', { file: next }, { keep: 'file' });
			file = next;
			info = found;
		});
	}

	async function sample() {
		let blob: Blob | undefined;
		const made = await opening.run(uiLabel('Making an example…'), async () => {
			const { sampleParquet } = await import('@tiffin/tools/lib/parquet-sample');
			blob = sampleParquet();
		});
		if (made && blob) await open({ name: 'example-trips.parquet', type: blob.type, blob });
	}

	function reset() {
		worker.close();
		downloads.reset();
		for (const task of [opening, reading, saving]) task.clear();
		file = info = page = undefined;
		left = new Set();
		filter = refused = '';
		view = 'rows';
		first = 0;
		wanted = 1;
	}

	function close() {
		reset();
		void focusOn('pq-file');
	}

	$effect(() => {
		const columns = shown;
		const start = first;
		if (info) untrack(() => void read(columns, start));
	});

	async function read(columns: string[], start: number) {
		// Ticking several columns in a row shouldn't wait for each of them, unless an export would stop too.
		if (reading.busy && !saving.busy && performance.now() - started > 700) worker.cancel();
		started = performance.now();
		if (!columns.length) {
			reading.clear();
			page = undefined;
			return;
		}
		await reading.run(uiLabel('Reading rows…'), async () => {
			page = { ...(await worker.run('rows', { columns, start, count: PAGE })), from: start };
		});
		if (reading.error) page = undefined;
	}

	/** Stops the export, and with it the worker, so rows that waited behind it are asked for again. */
	function stop() {
		worker.cancel();
		void read(shown, first);
	}

	function go(to: number) {
		const last = Math.max(0, (info?.rows ?? 0) - 1);
		const next = Math.min(last, Math.max(0, to));
		wanted = next + 1;
		// Asked for before, and cancelled: nothing changes, so the effect above wouldn't read it.
		if (next === first) void read(shown, first);
		first = next;
	}

	async function save(format: 'csv' | 'json') {
		const now = file;
		if (!now) return;
		downloads.reset();
		await saving.run(uiLabel('Making the file…'), async (progress) => {
			const { blob } = await worker.run('save', { columns: chosen, format, safe }, { progress });
			downloads.save({ name: `${baseName(now.name)}.${format}`, type: blob.type, blob });
		});
	}

	/** Ticks or unticks columns. */
	function pick(names: string[], on: boolean) {
		const these = new Set(names);
		left = new Set(on ? [...left].filter((name) => !these.has(name)) : [...left, ...names]);
	}
</script>

<DataDesk single={!info} aside>
	<section class="card pane" aria-labelledby="pq-file">
		<h2 id="pq-file" tabindex="-1">{tr('Parquet file')}</h2>
		<PrivateFile
			{takeFiles}
			variant={info ? 'compact' : 'hero'}
			title={info ? tr('Open another file') : tr('Add a .parquet file')}
			hint={file && ltr(file.name)}
			onfile={open}
			onreject={(message: string) => (refused = message)}
			onsample={info ? undefined : sample}
		/>
		{#if refused}<p role="alert">{tr(refused)}</p>{/if}
		<TaskStatus task={opening} oncancel={() => worker.cancel()} />
		{#if info && file}
			<dl class="facts">
				<div>
					<dt>{tr('Rows')}</dt>
					<dd>{info.rows.toLocaleString(language.intl)}</dd>
				</div>
				<div>
					<dt>{tr('Columns')}</dt>
					<dd>{info.columns.length.toLocaleString(language.intl)}</dd>
				</div>
				<div>
					<dt>{tr('Row groups')}</dt>
					<dd>{info.groups.length.toLocaleString(language.intl)}</dd>
				</div>
				<div>
					<dt>{tr('File size')}</dt>
					<dd><bdi>{formatBytes(file.blob.size)}</bdi></dd>
				</div>
			</dl>
			<h3 id="pq-columns">{tr('Columns to show and save')}</h3>
			{#if info.columns.length > 12}
				<label>
					{tr('Find a column')}
					<input class="input" type="search" autocomplete="off" bind:value={filter} />
				</label>
			{/if}
			<div class="actions">
				<Button size="sm" onclick={() => pick(listed, true)}>{tr('Select all')}</Button>
				<Button size="sm" onclick={() => pick(listed, false)}>{tr('Select none')}</Button>
				<span class="hint muted" aria-live="polite">
					{tr('{count} of {total}', {
						count: chosen.length.toLocaleString(language.intl),
						total: info.columns.length.toLocaleString(language.intl)
					})}
				</span>
			</div>
			<fieldset aria-labelledby="pq-columns">
				{#each listed.slice(0, 500) as name (name)}
					<label class="check">
						<input
							type="checkbox"
							checked={!left.has(name)}
							onchange={(e) => pick([name], e.currentTarget.checked)}
						/>
						<bdi>{name}</bdi>
					</label>
				{:else}
					<p class="muted">{tr('Nothing has that name.')}</p>
				{/each}
				{#if listed.length > 500}
					<p class="hint muted">{tr('Search to find the rest.')}</p>
				{/if}
			</fieldset>
			<div class="actions">
				<Button variant="ghost" icon="x" onclick={close}>{tr('Close')}</Button>
			</div>
		{/if}
	</section>

	{#if info && file}
		<section class="card pane" aria-labelledby="pq-view">
			<h2 id="pq-view"><bdi>{file.name}</bdi></h2>
			<Segmented
				label={tr('View')}
				bind:value={view}
				options={[
					{ value: 'rows', label: uiLabel('Rows'), icon: 'table' },
					{ value: 'schema', label: uiLabel('Schema'), icon: 'columns-3' },
					{ value: 'storage', label: uiLabel('Storage'), icon: 'layers' }
				]}
			/>
			{#if view === 'rows'}
				{#if !chosen.length}
					<p>{tr('Tick at least one column.')}</p>
				{:else}
					{#if chosen.length > SHOWN}
						<p class="hint">
							{tr('Showing the first {shown} of {count} columns. Saving keeps all of them.', {
								shown: SHOWN,
								count: chosen.length.toLocaleString(language.intl)
							})}
						</p>
					{/if}
					{#if page}
						{@const { from } = page}
						<DataTable
							label={tr('Rows of {name}', { name: file.name })}
							columns={page.columns}
							rows={page.rows.map((row) => row.map(shownCell))}
							numberOf={(index: number) => from + index + 1}
							height={480}
						/>
					{/if}
					<!-- Also when these rows can't be read, as others may be fine. -->
					<Pager
						first={page?.from ?? first}
						count={page?.rows.length ?? Math.min(PAGE, info.rows - first)}
						size={PAGE}
						total={info.rows}
						disabled={reading.busy}
						onturn={go}
					/>
					{#if info.rows > PAGE}
						<form
							class="actions"
							onsubmit={(e) => {
								e.preventDefault();
								go((wanted ?? 1) - 1);
							}}
						>
							<label for="pq-row">{tr('Go to row')}</label>
							<input
								id="pq-row"
								class="input"
								type="number"
								min="1"
								max={info.rows}
								step="1"
								inputmode="numeric"
								bind:value={wanted}
							/>
							<Button type="submit">{tr('Jump')}</Button>
						</form>
					{/if}
					{#if page}<p class="hint muted">{tr('∅ is NULL. "" is empty text.')}</p>{/if}
					<!-- Stopping the worker would stop an export that's running too, so then only the wait ends. -->
					<TaskStatus
						task={reading}
						oncancel={() => (saving.busy ? reading.clear() : worker.cancel())}
					/>
				{/if}
			{:else if view === 'schema'}
				<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
				<div class="scroll" role="region" aria-label={tr('Schema')} tabindex="0">
					<table>
						<thead>
							<tr>
								<th scope="col">{tr('Column')}</th>
								<th scope="col">{tr('Type')}</th>
								<th scope="col">{tr('Can be empty')}</th>
							</tr>
						</thead>
						<tbody>
							{#each info.schema as row, i (i)}
								<tr>
									<th scope="row" style:padding-inline-start="{12 + row.depth * 18}px">
										<bdi>{row.name}</bdi>
									</th>
									<td class="mono">{row.type}</td>
									<td>{row.required ? tr('No') : tr('Yes')}</td>
								</tr>
							{/each}
						</tbody>
					</table>
				</div>
			{:else}
				<p>
					{tr('{compressed} of data, {uncompressed} once decompressed.', {
						compressed: formatBytes(size('compressed')),
						uncompressed: formatBytes(size('uncompressed'))
					})}
				</p>
				<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
				<div class="scroll" role="region" aria-label={tr('Stored columns')} tabindex="0">
					<table>
						<thead>
							<tr>
								<th scope="col">{tr('Column')}</th>
								<th scope="col">{tr('Compression')}</th>
								<th scope="col" class="num">{tr('Size')}</th>
								<th scope="col" class="num">{tr('Decompressed')}</th>
								<th scope="col" class="num">{tr('NULLs')}</th>
								<th scope="col">{tr('Encoding')}</th>
							</tr>
						</thead>
						<tbody>
							{#each info.stored as column (column.path)}
								<tr>
									<th scope="row"><bdi>{column.path}</bdi></th>
									<td class="mono">{column.codecs.join(', ')}</td>
									<td class="num"><bdi>{formatBytes(column.compressed)}</bdi></td>
									<td class="num"><bdi>{formatBytes(column.uncompressed)}</bdi></td>
									<td class="num">{column.nulls?.toLocaleString(language.intl) ?? '?'}</td>
									<td class="mono">{column.encodings.join(', ')}</td>
								</tr>
							{/each}
						</tbody>
					</table>
				</div>
				<h3>{tr('Row groups')}</h3>
				<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
				<div class="scroll" role="region" aria-label={tr('Row groups')} tabindex="0">
					<table>
						<thead>
							<tr>
								<th scope="col">#</th>
								<th scope="col" class="num">{tr('Rows')}</th>
								<th scope="col" class="num">{tr('Size')}</th>
								<th scope="col" class="num">{tr('Decompressed')}</th>
							</tr>
						</thead>
						<tbody>
							{#each info.groups.slice(0, 500) as group, i (i)}
								<tr>
									<th scope="row">{(i + 1).toLocaleString(language.intl)}</th>
									<td class="num">{group.rows.toLocaleString(language.intl)}</td>
									<td class="num"><bdi>{formatBytes(group.compressed)}</bdi></td>
									<td class="num"><bdi>{formatBytes(group.uncompressed)}</bdi></td>
								</tr>
							{/each}
						</tbody>
					</table>
				</div>
				{#if info.groups.length > 500}
					<p class="hint muted">
						{tr('The first {shown} of {count}.', {
							shown: 500,
							count: info.groups.length.toLocaleString(language.intl)
						})}
					</p>
				{/if}
				<h3>{tr('About the file')}</h3>
				<dl class="facts">
					<div>
						<dt>{tr('Written by')}</dt>
						<dd>{info.createdBy || tr('Not stated')}</dd>
					</div>
					<div>
						<dt>{tr('Format version')}</dt>
						<dd>{info.version}</dd>
					</div>
					{#each info.metadata as { key, value }, i (i)}
						<div>
							<dt><bdi>{key}</bdi></dt>
							<dd class="value">{value.length > 300 ? `${value.slice(0, 300)}…` : value}</dd>
						</div>
					{/each}
				</dl>
			{/if}
			<FormulaGuard bind:checked={safe} />
			<div class="actions">
				<Button
					variant="primary"
					icon="download"
					disabled={saving.busy || !chosen.length}
					onclick={() => save('csv')}
				>
					{tr('Save as CSV')}
				</Button>
				<Button
					icon="download"
					disabled={saving.busy || !chosen.length}
					onclick={() => save('json')}
				>
					{tr('Save as JSON')}
				</Button>
				<span class="hint muted">
					{tr('All {rows} rows, {count} columns', {
						rows: info.rows.toLocaleString(language.intl),
						count: chosen.length.toLocaleString(language.intl)
					})}
				</span>
			</div>
			<TaskStatus task={saving} oncancel={stop} />
		</section>
	{/if}
</DataDesk>

<style>
	fieldset {
		max-height: 22rem;
		overflow: auto;
		min-width: 0;
		margin: 0;
		padding: var(--s-1) var(--s-3);
		border: 1px solid var(--line);
		border-radius: var(--r-input);
	}
	form .input {
		flex: 1 1 4.5rem;
		max-width: 9rem;
	}
	.scroll {
		overflow-wrap: break-word;
	}
	.value {
		max-width: 100%;
		font-size: var(--fs-14);
		font-weight: 400;
	}
</style>
