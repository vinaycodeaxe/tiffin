<script lang="ts">
	import { language, ltr, tr } from '#lib/i18n/messages.svelte.js';
	import { onDestroy } from 'svelte';
	import { baseName, phrase, uiLabel, type TFile } from '@tiffin/core';
	import type { SheetInfo, SplitRequest, TableFormat } from '#lib/engine/jobs/sheets.js';
	import { StudioWorker } from '#lib/engine/studio-worker.js';
	import Button from '#lib/ui/Button.svelte';
	import Segmented from '#lib/ui/Segmented.svelte';
	import DataDesk from '../DataDesk.svelte';
	import { studioDownloads } from '../downloads';
	import PrivateFile from '../PrivateFile.svelte';
	import { focusOn } from './focus';
	import FormulaGuard from './FormulaGuard.svelte';
	import HiddenParts from './HiddenParts.svelte';
	import { sheetLimits } from './limits';
	import MergedNumbers from './MergedNumbers.svelte';
	import { splitSample } from './samples';
	import SheetChoice from './SheetChoice.svelte';
	import SheetNotes from './SheetNotes.svelte';
	import { rowCount } from './shown';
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
	/** For each sheet, the row with the headings, if someone chose it. */
	let chosen: (number | undefined)[] = [];
	/** Hidden rows and columns stay out. The files are often for someone else. */
	let visible = $state(true);
	/** Numbers in merged cells stay in their first row. Repeated, a total would count more than once. */
	let repeat = $state(false);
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
	/** How often the worker was stopped. The files then have to be listed again. */
	let stops = $state(0);

	const info = $derived(sheets[sheet]);
	const hiding = $derived.by(() => {
		const from = by === 'sheet' ? used.flatMap((i) => sheets[i] ?? []) : info ? [info] : [];
		return {
			rows: from.reduce((sum, { hiddenRows }) => sum + hiddenRows, 0),
			columns: from.reduce((sum, { hiddenColumns }) => sum + hiddenColumns, 0)
		};
	});
	/** The column that the table is split by has its numbers in every row anyway. */
	const mergedNumbers = $derived(
		(info?.mergedNumbers ?? []).filter((_, i) => by !== 'column' || i !== column)
	);
	const request = $derived<SplitRequest | null>(
		info
			? {
					from: { book: 0, sheet, header: info.header, visible, repeat },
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

	async function open(next: TFile) {
		reset();
		await opening.run(phrase('Reading {name}…', { name: next.name }), async () => {
			const found = await worker.run(
				'open',
				{ id: 0, file: next, limits: sheetLimits(), visible: true },
				{ keep: 'file' }
			);
			const first = Math.max(
				0,
				found.findIndex((s) => !s.hidden && s.rows > 0)
			);
			column = await worker.run('suggest', {
				book: 0,
				sheet: first,
				header: found[first]!.header,
				visible: true
			});
			file = next;
			visible = true;
			repeat = false;
			sheets = found;
			sheet = first;
			used = found.flatMap((s, i) => (s.hidden || !s.rows ? [] : [i]));
			base = baseName(next.name);
			format = /\.(?:csv|tsv|txt)$/i.test(next.name) ? 'csv' : 'xlsx';
		});
	}

	async function pick(next: number, row: number) {
		downloads.reset();
		await opening.run(uiLabel('Reading…'), async () => {
			const ref = { book: 0, sheet: next, header: row, visible };
			const found = await worker.run('look', ref);
			const kept = next === sheet && column < found.headers.length;
			const start = kept ? column : await worker.run('suggest', ref);
			sheets = sheets.map((old, i) => (i === next ? found : old));
			column = start;
			if (next === sheet) chosen[sheet] = row;
			sheet = next;
		});
	}

	async function leaveOut(hidden: boolean) {
		downloads.reset();
		await opening.run(uiLabel('Reading…'), async () => {
			const found = await Promise.all(
				sheets.map((_, i) =>
					worker.run('look', { book: 0, sheet: i, header: chosen[i], visible: hidden })
				)
			);
			const { header, headers } = found[sheet]!;
			// The chosen column can be in another place now, or gone.
			const place = headers.indexOf(info!.headers[column]!);
			column =
				place < 0
					? await worker.run('suggest', { book: 0, sheet, header, visible: hidden })
					: place;
			sheets = found;
			visible = hidden;
		});
	}

	function stop() {
		worker.cancel();
		stops++;
	}

	function reset() {
		worker.close();
		downloads.reset();
		for (const task of [opening, planning, saving]) task.clear();
		file = undefined;
		sheets = parts = [];
		chosen = [];
		all = false;
	}

	function startAgain() {
		reset();
		void focusOn('split-file');
	}

	$effect(() => {
		const now = request;
		void stops;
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
		<h2 id="split-file" tabindex="-1">{tr('File to split')}</h2>
		<PrivateFile
			{takeFiles}
			variant={file ? 'compact' : 'hero'}
			title={file ? tr('Choose another file') : tr('Add an Excel, ODS or CSV file')}
			hint={file && ltr(file.name)}
			accept={['.xlsx', '.xlsm', '.xlsb', '.xls', '.ods', '.csv', '.tsv', ...accept]}
			onfile={open}
			onreject={(message: string) => (opening.error = message)}
			onsample={file ? undefined : () => open(splitSample())}
		/>
		<TaskStatus task={opening} oncancel={stop} />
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
								<span class="muted">· {rowCount(rows)}</span>
							</span>
						</label>
						{#if used.includes(i)}<SheetNotes info={sheets[i]!} />{/if}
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
			<HiddenParts
				rows={hiding.rows}
				columns={hiding.columns}
				leaveOut={visible}
				onchange={leaveOut}
			/>
			{#if by !== 'sheet'}<MergedNumbers counts={mergedNumbers} bind:repeat />{/if}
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
			{#if format === 'csv'}<FormulaGuard bind:checked={safe} />{/if}
			<div class="actions">
				<Button variant="ghost" icon="rotate-ccw" onclick={startAgain}>{tr('Start over')}</Button>
			</div>
		{/if}
	</section>

	{#if info}
		<section class="card pane" aria-labelledby="split-parts">
			<h2 id="split-parts" aria-live="polite">
				{parts.length === 1
					? tr('One file')
					: parts.length
						? tr('{count} files', { count: parts.length.toLocaleString(language.intl) })
						: tr('Files')}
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
				<TaskStatus task={saving} oncancel={stop} />
				<ul class="parts">
					{#each all ? parts : parts.slice(0, SHOWN) as part, i (part.name)}
						<li>
							<span>
								<strong><bdi>{part.name}</bdi></strong>
								<span class="hint muted">
									{rowCount(part.rows)}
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
						{tr('Show all {count}', { count: parts.length.toLocaleString(language.intl) })}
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
