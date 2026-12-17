<script lang="ts">
	import { onMount } from 'svelte';
	import { ToolError, type TFile } from '@tiffin/core';
	import { checkCsv, MAX_INPUT, type Delimiter } from '@tiffin/tools/lib/csv-check';
	import { editColumns, exportColumns, type ColumnEdit } from '@tiffin/tools/lib/csv-columns';
	import { makeFile } from '@tiffin/tools/lib/util';
	import Button from '#lib/ui/Button.svelte';
	import DataTable from '#lib/ui/DataTable.svelte';
	import { studioDownloads } from '../downloads';
	import { evaluate } from './desk';

	let { source }: { source: TFile } = $props();
	const downloads = studioDownloads();
	const tab = '\t';
	let text = $state('');
	let error = $state('');
	let input = $state<Delimiter>(',');
	let delimiter = $state<Delimiter | '|'>(',');
	let quotes = $state(false);
	let edit = $state<ColumnEdit>({
		action: 'keep',
		column: 0,
		second: 1,
		separator: ' ',
		heading: ''
	});
	const original = $derived(
		text
			? evaluate(() => {
					const checked = checkCsv(text, input);
					const issue = checked.problems[0];
					if (issue)
						throw new ToolError(
							`Record ${issue.record}: ${issue.message} Check the delimiter or use CSV validator.`
						);
					return checked;
				})
			: null
	);
	const result = $derived(
		original?.result &&
			evaluate(() => {
				const table = editColumns(original.result, edit);
				return { table, ...exportColumns(table, delimiter, quotes) };
			})
	);

	onMount(() => {
		if (source.blob.size > MAX_INPUT) {
			error =
				'Column edits support up to 1 MiB. The original table and quick exports are still available.';
			return;
		}
		if (source.type === 'text/tab-separated-values') input = delimiter = tab;
		const reader = new FileReader();
		reader.onerror = () => (error = 'Could not read this table.');
		reader.onload = () => {
			if (!(reader.result instanceof ArrayBuffer)) return;
			try {
				text = new TextDecoder('utf-8', { fatal: true }).decode(reader.result);
				if (!text) error = 'The source table is empty.';
			} catch (e) {
				if (!(e instanceof TypeError)) throw e;
				error = 'Column edits require UTF-8 text.';
			}
		};
		reader.readAsArrayBuffer(source.blob);
		return () => reader.abort();
	});
</script>

<section class="card editor" aria-label="Column editor">
	<h2>Columns and export</h2>
	<p class="muted">
		Uses the original CSV or TSV, before type detection, filtering or sorting. Up to 1 MiB, 10,000
		rows, 128 columns and 100,000 cells.
	</p>
	{#if error}<p role="alert">{error}</p>
	{:else if !original}<p role="status">Reading original fields…</p>
	{:else}
		<label>
			Input delimiter
			<select
				class="input"
				bind:value={input}
				onchange={() => {
					edit.column = 0;
					edit.second = 1;
				}}
			>
				<option value=",">Comma</option><option value={tab}>Tab</option><option value=";">
					Semicolon
				</option>
			</select>
		</label>
		{#if original.error}<p role="alert">{original.error}</p>
		{:else if original.result}
			{@const data = original.result}
			<h3>Original fields</h3>
			<DataTable columns={data.headers} rows={data.rows} label="Original fields" height={170} />
			<div class="fields">
				<label>
					Operation
					<select class="input" bind:value={edit.action}>
						<option value="keep">Keep or rename</option>
						<option value="split">Split column</option>
						<option value="join">Join columns</option>
					</select>
				</label>
				<label>
					Source column
					<select class="input" bind:value={edit.column}>
						{#each data.headers as header, i (i)}<option value={i}>{header}</option>{/each}
					</select>
				</label>
				{#if edit.action === 'join'}
					<label>
						Join with
						<select class="input" bind:value={edit.second}>
							{#each data.headers as header, i (i)}<option value={i}>{header}</option>{/each}
						</select>
					</label>
				{/if}
				{#if edit.action !== 'keep'}
					<label>
						Literal separator<input
							class="input"
							bind:value={edit.separator}
							autocomplete="off"
							maxlength="32"
						/>
					</label>
				{/if}
				<label>
					New heading (optional)<input
						class="input"
						placeholder={data.headers[edit.column]}
						autocomplete="off"
						bind:value={edit.heading}
						maxlength="128"
					/>
				</label>
				<label>
					Export delimiter
					<select class="input" bind:value={delimiter}>
						<option value=",">Comma</option><option value={tab}>Tab</option>
						<option value=";">Semicolon</option><option value="|">Pipe</option>
					</select>
				</label>
				<label>
					Quoting
					<select class="input" bind:value={quotes}>
						<option value={false}>As needed</option><option value={true}>Every field</option>
					</select>
				</label>
			</div>
			{#if edit.action === 'split'}<p class="muted">
					Split at every match. Shorter rows get empty fields; headings are numbered.
				</p>
			{:else if edit.action === 'join'}<p class="muted">
					The joined field replaces both columns. Separators inside values may make this
					irreversible.
				</p>{/if}
			{#if result && result.error}
				<p role="alert">{result.error}</p>
			{:else if result && result.result}
				{@const output = result.result}
				{@const tsv = delimiter === tab}
				<label>
					Export preview
					<textarea class="input mono" rows="5" readonly spellcheck="false" value={output.text}
					></textarea>
				</label>
				<p role="status">
					{output.table.rows.length} rows · {output.table.headers.length} columns · {output.guarded} fields
					prefixed to guard against formulas
				</p>
				<Button
					variant="primary"
					icon="download"
					onclick={() =>
						downloads.save(
							makeFile(
								tsv ? 'columns.tsv' : 'columns.csv',
								tsv ? 'text/tab-separated-values' : 'text/csv',
								output.text
							)
						)}
				>
					Download edited {tsv ? 'TSV' : 'CSV'}
				</Button>
			{/if}
		{/if}
	{/if}
</section>

<style>
	.editor,
	.fields,
	label {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: var(--s-3);
		min-width: 0;
		font-size: var(--fs-14);
	}
	.editor {
		padding: var(--s-4);
		overflow-wrap: anywhere;
	}
	.fields {
		grid-template-columns: repeat(auto-fit, minmax(min(100%, 190px), 1fr));
	}
	label {
		gap: var(--s-1);
	}
	.input {
		min-width: 0;
	}
	h2 {
		font-size: var(--fs-20);
	}
	h3 {
		font-size: var(--fs-16);
	}
	[role='alert'] {
		color: var(--danger);
	}
</style>
