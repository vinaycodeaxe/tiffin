<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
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
		action={tr('Review table')}
		{example}
		ontable={(t: SqlTable) => (table = t)}
		onjson={(text: string) => {
			table = jsonTable(text);
			options.types = 'typed';
		}}
		onclear={clear}
	/>
	<section class="card pane" aria-label={tr('SQL export')}>
		<h2>{tr('Review and export')}</h2>
		<p class="hint">
			{tr('This only writes SQL text. It never opens a database or runs a query.')}
		</p>
		{#if table && output}
			<p>
				{tr('{count} rows · {count2} columns · {value}', {
					count: table.rows.length,
					count2: table.headers.length,
					value: table.json ? tr('Original JSON tokens') : tr('Original fields')
				})}
			</p>
			<DataTable
				label={tr('Source table')}
				columns={table.headers}
				rows={table.rows}
				height={220}
			/>
			<div class="fields">
				<label>
					{tr('Dialect')}
					<select class="input" bind:value={options.dialect}>
						<option value="sqlite">SQLite</option>
						<option value="postgres">{tr('PostgreSQL')}</option>
					</select>
				</label>
				<label>
					{tr('SQL output')}
					<select class="input" bind:value={options.mode}>
						<option value="insert">{tr('INSERT statement')}</option>
						<option value="in">{tr('IN list')}</option>
					</select>
				</label>
				{#if options.mode === 'insert'}
					<label>
						{tr('Table name')}
						<input class="input" autocomplete="off" maxlength="128" bind:value={options.table} />
					</label>
					<label>
						{tr('Identifier quoting')}
						<select class="input" bind:value={options.quote}>
							<option value="always">{tr('Double quotes')}</option>
							<option value="bare">{tr('Bare simple names')}</option>
						</select>
					</label>
				{:else}
					<label>
						{tr('List column')}
						<select class="input" bind:value={options.column}>
							{#each table.headers as heading, index (index)}
								<option value={index}>{heading}</option>
							{/each}
						</select>
					</label>
				{/if}
				<label>
					{tr('Values')}
					<select class="input" bind:value={options.types}>
						<option value="raw">{tr('Raw text')}</option>
						<option value="typed">{tr('Typed values')}</option>
					</select>
				</label>
				{#if !table.json}
					<label>
						{tr('Empty CSV fields')}
						<select class="input" bind:value={options.emptyNull}>
							<option value={false}>{tr('Empty string')}</option>
							<option value={true}>SQL NULL</option>
						</select>
					</label>
				{/if}
			</div>
			<p class="muted hint">
				{tr('{value} Check destination column types and numeric limits before using this text.', {
					value: table.json
						? tr(
								'“Typed values” keeps JSON numbers and booleans. Strings stay quoted and null stays SQL NULL in either mode.'
							)
						: tr(
								'“Typed values” recognises numbers and lowercase true/false. Leading-zero codes, integers over 15 digits and literal NULL stay text. Empty includes quoted empty fields.'
							)
				})}
				{#if options.mode === 'in'}{tr('NULL in a list does not match missing values.')}
				{:else if options.quote === 'bare'}{tr('Avoid reserved words or choose double quotes.')}
				{:else}{tr('Each name is a single identifier, including any dots.')}{/if}
			</p>
			{#if output.error}
				<p role="alert">{tr(output.error)}</p>
			{:else if output.result}
				{@const sql = output.result}
				<label>
					{tr('SQL preview')}
					<textarea dir="ltr" class="input mono" rows="8" spellcheck="false" readonly value={sql}
					></textarea>
				</label>
				<div class="actions">
					<CopyButton text={sql} label={tr('Copy SQL')} />
					<Button
						variant="primary"
						icon="download"
						onclick={() => downloads.save(makeFile('export.sql', 'application/sql', sql))}
					>
						{tr('Download SQL')}
					</Button>
				</div>
			{/if}
		{:else}
			<p class="muted">
				{tr(
					'Review source values, choose SQLite or PostgreSQL, then check the exact text before saving.'
				)}
			</p>
		{/if}
	</section>
</DataDesk>
