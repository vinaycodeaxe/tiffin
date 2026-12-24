<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { onDestroy } from 'svelte';
	import { baseName, phrase, uiLabel, type TFile } from '@tiffin/core';
	import type { SheetInfo, SplitRequest, TableFormat } from '#lib/engine/jobs/sheets.js';
	import { StudioWorker } from '#lib/engine/studio-worker.js';
	import Button from '#lib/ui/Button.svelte';
	import Segmented from '#lib/ui/Segmented.svelte';
	import DataDesk from '../DataDesk.svelte';
	import { studioDownloads } from '../downloads';
	import PrivateFile from '../PrivateFile.svelte';
	import { sheetLimits } from './limits';
	import { splitSample } from './samples';
	import SheetChoice from './SheetChoice.svelte';
	import { Task } from './task.svelte.js';
	import TaskStatus from './TaskStatus.svelte';

	let { takeFiles, accept }: { takeFiles: () => TFile[]; accept: string[] } = $props();

	const SHOWN = 100;
	const worker = new StudioWorker('sheets');
	const downloads = studioDownloads();
	const opening = new Task();
	const planning = new Task();
	const saving = new Task();
	let file = $state.raw<TFile>();
	let sheets = $state.raw<SheetInfo[]>([]);
	let sheet = $state(0);
	let by = $state<'column' | 'rows' | 'sheet'>('column');
	let column = $state(0);
	let ignoreCase = $state(true);
	let size = $state<number | null>(1000);
	let used = $state.raw<number[]>([]);
	let base = $state('');
	let format = $state<TableFormat>('xlsx');
	let header = $state(true);
	let safe = $state(true);
	let parts = $state.raw<{ name: string; label: string; rows: number }[]>([]);
	let all = $state(false);

	const info = $derived(sheets[sheet]);
	const request = $derived<SplitRequest | null>(
		info
			? {
					from: { book: 0, sheet, header: info.header },
					by:
						by === 'sheet'
							? { by, sheets: used }
							: by === 'rows'
								? { by, size: size ?? 0 }
								: { by, column, ignoreCase },
					base: base.trim(),
					format,
					header,
					safe
				}
			: null
	);

	onDestroy(() => worker.close());

	/** The column most likely to be split by: one with few different values can't be told yet, so skip IDs and dates. */
	const likely = (headers: string[]) =>
		Math.max(
			0,
			headers.findIndex((heading) =>
				/city|state|region|branch|department|category|customer|client|vendor|status|class|group|team|country|location|type/i.test(
					heading
				)
			)
		);

	async function open(next: TFile) {
		reset();
		await opening.run(phrase('Reading {name}…', { name: next.name }), async () => {
			const found = await worker.run(
				'open',
				{ id: 0, file: next, limits: sheetLimits() },
				{ keep: 'file' }
			);
			file = next;
			sheets = found;
			sheet = Math.max(
				0,
				found.findIndex((s) => !s.hidden && s.rows > 0)
			);
			column = likely(found[sheet]!.headers);
			used = found.flatMap((s, i) => (s.hidden || !s.rows ? [] : [i]));
			base = baseName(next.name);
			format = /\.(?:csv|tsv|txt)$/i.test(next.name) ? 'csv' : 'xlsx';
		});
	}

	async function pick(next: number, row: number) {
		downloads.reset();
		await opening.run(uiLabel('Reading…'), async () => {
			const found = await worker.run('look', { book: 0, sheet: next, header: row });
			sheets = sheets.map((old, i) => (i === next ? found : old));
			if (next !== sheet || column >= found.headers.length) column = likely(found.headers);
			sheet = next;
		});
	}

	function reset() {
		worker.close();
		downloads.reset();
		for (const task of [opening, planning, saving]) task.clear();
		file = undefined;
		sheets = parts = [];
		all = false;
	}

	$effect(() => {
		const now = request;
		if (!now) return;
		void planning
			.run(uiLabel('Splitting…'), async () => {
				parts = await worker.run('split', now);
			})
			.then((done) => {
				if (!done && planning.error) parts = [];
			});
	});

	async function save(index?: number) {
		const now = request;
		if (!now) return;
		downloads.reset();
		await saving.run(uiLabel('Making the files…'), async (progress) => {
			if (index !== undefined) {
				const { name, blob } = await worker.run('savePart', { ...now, index });
				return downloads.save({ name, type: blob.type, blob });
			}
			const blob = await worker.run('saveParts', now, { progress });
			downloads.save({ name: `${now.base || 'parts'}.zip`, type: 'application/zip', blob });
		});
	}
</script>

<DataDesk single={!file}>
	<section class="card pane" aria-labelledby="split-file">
		<h2 id="split-file">{tr('File to split')}</h2>
		<PrivateFile
			{takeFiles}
			title={file ? tr('Choose another file') : tr('Drop an Excel, ODS or CSV file')}
			hint={file?.name ?? tr('Nothing is uploaded')}
			accept={['.xlsx', '.xlsm', '.xlsb', '.xls', '.ods', '.csv', '.tsv', ...accept]}
			onfile={open}
			onreject={(message: string) => (opening.error = message)}
		/>
		{#if !file}
			<div class="actions">
				<Button icon="sparkles" onclick={() => open(splitSample())}>{tr('Try an example')}</Button>
			</div>
		{/if}
		<TaskStatus task={opening} oncancel={() => worker.cancel()} />
		{#if info}
			<h3>{tr('Split by')}</h3>
			<Segmented
				label={tr('Split by')}
				bind:value={by}
				options={[
					{ value: 'column', label: uiLabel('Column values') },
					{ value: 'rows', label: uiLabel('Number of rows') },
					...(sheets.length > 1 ? [{ value: 'sheet' as const, label: uiLabel('Sheets') }] : [])
				]}
			/>
			{#if by === 'sheet'}
				<fieldset>
					<legend>{tr('Sheets to save')}</legend>
					{#each sheets as { name, hidden, rows }, i (i)}
						<label class="check">
							<input
								type="checkbox"
								checked={used.includes(i)}
								onchange={(e) =>
									(used = e.currentTarget.checked
										? [...used, i].sort((a, b) => a - b)
										: used.filter((at) => at !== i))}
							/>
							<span>
								<bdi>{hidden ? tr('{name} (hidden)', { name }) : name}</bdi>
								<span class="muted">· {tr('{count} rows', { count: rows.toLocaleString() })}</span>
							</span>
						</label>
					{/each}
				</fieldset>
			{:else}
				<SheetChoice {sheets} {sheet} onpick={pick} />
				{#if by === 'column'}
					<label>
						{tr('Column')}
						<select class="input" bind:value={column}>
							{#each info.headers as heading, i (i)}<option value={i}>{heading}</option>{/each}
						</select>
					</label>
					<label class="check">
						<input type="checkbox" bind:checked={ignoreCase} />
						{tr('Treat “Pune” and “PUNE” as the same')}
					</label>
				{:else}
					<label>
						{tr('Rows in each file')}
						<input
							class="input"
							type="number"
							min="1"
							step="1"
							inputmode="numeric"
							bind:value={size}
						/>
					</label>
				{/if}
				<label class="check">
					<input type="checkbox" bind:checked={header} disabled={info.header === 0} />
					{tr('Start every file with the headings')}
				</label>
			{/if}
			<label>
				{tr('File names start with')}
				<input class="input" autocomplete="off" maxlength="80" bind:value={base} />
			</label>
			<Segmented
				label={tr('File type')}
				bind:value={format}
				options={[
					{ value: 'xlsx', label: 'Excel (.xlsx)' },
					{ value: 'csv', label: 'CSV' }
				]}
			/>
			{#if format === 'csv'}
				<label class="check">
					<input type="checkbox" bind:checked={safe} />
					{tr('Guard against spreadsheet formulas')}
				</label>
			{/if}
			<div class="actions">
				<Button variant="ghost" icon="rotate-ccw" onclick={reset}>{tr('Start again')}</Button>
			</div>
		{/if}
	</section>

	{#if info}
		<section class="card pane" aria-labelledby="split-parts">
			<h2 id="split-parts" aria-live="polite">
				{parts.length === 1
					? tr('One file')
					: tr('{count} files', { count: parts.length.toLocaleString() })}
			</h2>
			<TaskStatus task={planning} />
			{#if parts.length}
				<div class="actions">
					<Button
						variant="primary"
						icon="folder-down"
						disabled={saving.busy || planning.busy}
						onclick={() => (parts.length === 1 ? save(0) : save())}
					>
						{parts.length === 1 ? tr('Save file') : tr('Save all as ZIP')}
					</Button>
				</div>
				<TaskStatus task={saving} oncancel={() => worker.cancel()} />
				<ul class="parts">
					{#each all ? parts : parts.slice(0, SHOWN) as part, i (part.name)}
						<li>
							<span>
								<strong><bdi>{part.name}</bdi></strong>
								<span class="hint muted">
									{part.rows === 1
										? tr('One row')
										: tr('{count} rows', { count: part.rows.toLocaleString() })}
									{#if by === 'column' && !part.label}· {tr('The column is blank here')}{/if}
								</span>
							</span>
							<Button
								size="sm"
								icon="download"
								disabled={saving.busy || planning.busy}
								aria-label={tr('Save {name}', { name: part.name })}
								onclick={() => save(i)}
							/>
						</li>
					{/each}
				</ul>
				{#if parts.length > SHOWN && !all}
					<Button onclick={() => (all = true)}>
						{tr('Show all {count}', { count: parts.length.toLocaleString() })}
					</Button>
				{/if}
			{/if}
		</section>
	{/if}
</DataDesk>

<style>
	fieldset {
		min-width: 0;
		margin: 0;
		padding: var(--s-2) var(--s-3);
		border: 1px solid var(--line);
		border-radius: var(--r-input);
	}
	legend {
		padding: 0 var(--s-1);
		font-size: var(--fs-14);
		font-weight: 600;
	}
	.parts {
		display: grid;
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.parts li {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--s-3);
		padding: var(--s-2) 0;
		border-top: 1px solid var(--line);
	}
	.parts li > span {
		display: grid;
		min-width: 0;
	}
</style>
