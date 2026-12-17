<script lang="ts">
	import type { TFile } from '@tiffin/core';
	import { jsonTable, tableSql, type SqlOptions, type SqlTable } from '@tiffin/tools/lib/table-sql';
	import { makeFile } from '@tiffin/tools/lib/util';
	import Button from '#lib/ui/Button.svelte';
	import CopyButton from '#lib/ui/CopyButton.svelte';
	import DataTable from '#lib/ui/DataTable.svelte';
	import DataDesk from '../DataDesk.svelte';
	import { studioDownloads } from '../downloads';
	import { evaluate } from './desk';
	import TableInput from './TableInput.svelte';

	let { takeFiles, accept }: { takeFiles: () => TFile[]; accept: string[] } = $props();
	const downloads = studioDownloads();
	const example = 'code,city,amount\n000012,Pune,120\n000013,"Portland, OR",0';
	const defaults: SqlOptions = {
		dialect: 'sqlite',
		quote: 'always',
		types: 'raw',
		emptyNull: false,
		table: 'records',
		mode: 'insert',
		column: 0
	};
	let options = $state({ ...defaults });
	let table = $state.raw<SqlTable>();
	const output = $derived(table && evaluate(() => tableSql(table!, options)));

	function clear() {
		downloads.reset();
		table = undefined;
		options = { ...defaults };
	}
</script>

<DataDesk>
	<TableInput
		{takeFiles}
		{accept}
		action="Review table"
		{example}
		ontable={(t: SqlTable) => (table = t)}
		onjson={(text: string) => {
			table = jsonTable(text);
			options.types = 'typed';
		}}
		onclear={clear}
	/>
	<section class="card pane" aria-label="SQL export">
		<h2>Review and export</h2>
		<p class="hint">This only writes SQL text. It never opens a database or runs a query.</p>
		{#if table && output}
			<p>
				{table.rows.length} rows · {table.headers.length} columns · {table.json
					? 'Original JSON tokens'
					: 'Original fields'}
			</p>
			<DataTable label="Source table" columns={table.headers} rows={table.rows} height={220} />
			<div class="fields">
				<label>
					Dialect
					<select class="input" bind:value={options.dialect}>
						<option value="sqlite">SQLite</option>
						<option value="postgres">PostgreSQL</option>
					</select>
				</label>
				<label>
					SQL output
					<select class="input" bind:value={options.mode}>
						<option value="insert">INSERT statement</option>
						<option value="in">IN list</option>
					</select>
				</label>
				{#if options.mode === 'insert'}
					<label>
						Table name
						<input class="input" autocomplete="off" maxlength="128" bind:value={options.table} />
					</label>
					<label>
						Identifier quoting
						<select class="input" bind:value={options.quote}>
							<option value="always">Double quotes</option>
							<option value="bare">Bare simple names</option>
						</select>
					</label>
				{:else}
					<label>
						List column
						<select class="input" bind:value={options.column}>
							{#each table.headers as heading, index (index)}
								<option value={index}>{heading}</option>
							{/each}
						</select>
					</label>
				{/if}
				<label>
					Values
					<select class="input" bind:value={options.types}>
						<option value="raw">Raw text</option>
						<option value="typed">Typed values</option>
					</select>
				</label>
				{#if !table.json}
					<label>
						Empty CSV fields
						<select class="input" bind:value={options.emptyNull}>
							<option value={false}>Empty string</option>
							<option value={true}>SQL NULL</option>
						</select>
					</label>
				{/if}
			</div>
			<p class="muted hint">
				{table.json
					? 'Typed keeps JSON numbers and booleans. Strings stay quoted and null stays SQL NULL in either mode.'
					: 'Typed recognises numbers and lowercase true/false. Leading-zero codes, integers over 15 digits and literal NULL stay text. Empty includes quoted empty fields.'}
				Check destination column types and numeric limits before using this text.
				{#if options.mode === 'in'}NULL in a list does not match missing values.
				{:else if options.quote === 'bare'}Avoid reserved words or choose double quotes.
				{:else}Each name is a single identifier, including any dots.{/if}
			</p>
			{#if output.error}
				<p role="alert">{output.error}</p>
			{:else if output.result}
				{@const sql = output.result}
				<label>
					SQL preview
					<textarea class="input mono" rows="8" spellcheck="false" readonly value={sql}></textarea>
				</label>
				<div class="actions">
					<CopyButton text={sql} label="Copy SQL" />
					<Button
						variant="primary"
						icon="download"
						onclick={() => downloads.save(makeFile('export.sql', 'application/sql', sql))}
					>
						Download SQL
					</Button>
				</div>
			{/if}
		{:else}
			<p class="muted">
				Review source values, choose SQLite or PostgreSQL, then check the exact text before saving.
			</p>
		{/if}
	</section>
</DataDesk>
