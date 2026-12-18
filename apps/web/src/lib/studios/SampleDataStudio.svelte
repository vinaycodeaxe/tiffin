<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { onMount } from 'svelte';
	import { type TFile, type UiMessage } from '@tiffin/core';

	import { sampleData, sampleFields, type SampleField } from '@tiffin/tools/lib/sample-data';
	import { rowsToDelimited, type Row } from '@tiffin/tools/lib/table';
	import { makeFile } from '@tiffin/tools/lib/util';
	import type { SafeSettings } from '#lib/stores/tool-settings.js';
	import Button from '#lib/ui/Button.svelte';
	import DataTable from '#lib/ui/DataTable.svelte';
	import Segmented from '#lib/ui/Segmented.svelte';
	import ToolSettings from '#lib/ui/ToolSettings.svelte';
	import { evaluate } from './data/desk';
	import { studioDownloads } from './downloads';
	import DataDesk from './DataDesk.svelte';

	let { takeFiles }: { takeFiles: () => TFile[] } = $props();
	const downloads = studioDownloads();
	const defaults = () => sampleFields.map((f) => f.key);
	let fields = $state<SampleField[]>(defaults());
	let count = $state(25);
	let seed = $state(42);
	let format = $state<'csv' | 'json'>('csv');
	let records = $state.raw<Row[]>();
	let error = $state<UiMessage>('');

	onMount(() => {
		if (takeFiles().length) error = 'This generator does not read files. Choose fields instead.';
	});

	function clear() {
		downloads.reset();
		records = undefined;
		error = '';
	}

	function reset() {
		clear();
		fields = defaults();
		count = 25;
		seed = 42;
	}

	function generate() {
		clear();
		const checked = evaluate(() => sampleData(count, seed, fields));
		records = checked.result ?? undefined;
		error = checked.error;
	}

	function save() {
		if (!records) return;
		error = '';
		try {
			const csv = format === 'csv';
			const data = csv
				? rowsToDelimited(records, ',', true)
				: JSON.stringify(records, null, 2) + '\n';
			downloads.save(
				makeFile(`sample-data.${format}`, csv ? 'text/csv' : 'application/json', data)
			);
		} catch {
			error = 'Could not download the records. Try a smaller dataset.';
		}
	}
</script>

<DataDesk>
	<section class="card pane" aria-labelledby="sample-heading">
		<h2 id="sample-heading">{tr('Create records')}</h2>
		<div class="fields">
			<label>
				{tr('Records (1–2,000)')}
				<input
					class="input"
					type="number"
					inputmode="numeric"
					min="1"
					max="2000"
					autocomplete="off"
					bind:value={count}
					oninput={clear}
				/>
			</label>
			<label>
				{tr('Seed')}
				<input
					class="input"
					type="number"
					inputmode="numeric"
					min="0"
					max="4294967295"
					autocomplete="off"
					bind:value={seed}
					oninput={clear}
				/>
			</label>
		</div>
		<p class="muted hint">
			{tr('Repeat a seed to recreate the same values. Changing it leaves sequential IDs in order.')}
		</p>
		<fieldset>
			<legend>{tr('Fields')}</legend>
			{#each sampleFields as field (field.key)}
				<label>
					<input type="checkbox" value={field.key} bind:group={fields} onchange={clear} />
					{tr(field.label)}
				</label>
			{/each}
		</fieldset>
		<div class="actions">
			<Button variant="primary" onclick={generate}>{tr('Generate data')}</Button>
			<Button variant="ghost" icon="rotate-ccw" onclick={reset}>{tr('Reset')}</Button>
		</div>
		{#if error}<p role="alert">{tr(error)}</p>{/if}
	</section>
	<section class="card pane" aria-labelledby="sample-preview">
		<h2 id="sample-preview">{tr('Preview & download')}</h2>
		<p class="muted hint">
			{tr(
				'Aliases are fictional. Addresses use the reserved domain example.invalid. No real records are needed.'
			)}
		</p>
		<div class="actions">
			<Segmented
				label={tr('Export format')}
				bind:value={format}
				options={[
					{ value: 'csv', label: 'CSV' },
					{ value: 'json', label: 'JSON' }
				]}
			/>
			<Button icon="download" variant="primary" disabled={!records} onclick={save}>
				{tr('Download {format}', { format: format.toUpperCase() })}
			</Button>
		</div>
		{#if records}
			<p role="status">
				{tr('Showing {count} of {count2} records. Both formats include all rows.', {
					count: Math.min(records.length, 8),
					count2: records.length
				})}
			</p>
			<DataTable
				label={tr('Sample records')}
				columns={fields}
				rows={records.slice(0, 8).map((row) => fields.map((key) => row[key]))}
				height={340}
			/>
		{:else}
			<p>
				{tr('Choose at least one field, then generate data to preview the first eight records.')}
			</p>
		{/if}
		<ToolSettings
			tool="data.sample-data"
			label={tr('export format')}
			values={{ format }}
			onrestore={(s: SafeSettings) => {
				if (s.format === 'csv' || s.format === 'json') format = s.format;
			}}
		/>
	</section>
</DataDesk>

<style>
	fieldset {
		margin: 0;
		padding: 0;
		min-width: 0;
		border: 0;
	}
	legend {
		font-weight: 600;
	}
	fieldset label {
		display: flex;
		gap: var(--s-2);
		align-items: center;
		min-height: 44px;
		cursor: pointer;
	}
	input[type='checkbox'] {
		accent-color: var(--primary);
		width: 18px;
		height: 18px;
	}
</style>
