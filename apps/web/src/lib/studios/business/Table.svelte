<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { csvField, csvNumber } from '@tiffin/tools/lib/money';
	import { makeFile } from '@tiffin/tools/lib/util';
	import Button from '#lib/ui/Button.svelte';
	import { studioDownloads } from '../downloads';
	import { figures } from './figures';

	let {
		label,
		columns,
		rows,
		code = 'INR',
		rowLabel,
		filename
	}: {
		label: string;
		columns: string[];
		rows: (number | string)[][];
		code?: string;
		rowLabel?: (index: number) => string;
		filename?: string;
	} = $props();
	const fmt = $derived(figures(code));
	const isDate = (value: unknown) => /^\d{4}-\d\d-\d\d$/.test(String(value));
	const downloads = studioDownloads();
	let failed = $state(false);
	let available = $state(0);
	let width = $state(0);

	function save() {
		if (!filename) return;
		const values = rows.map((row) => [
			code,
			...row.map((value) =>
				typeof value === 'number' ? csvNumber(value / fmt.scale, fmt.decimals) : value
			)
		]);
		const csv = [['Currency', ...columns], ...values]
			.map((row) => row.map(csvField).join(','))
			.join('\r\n');
		try {
			downloads.save(makeFile(filename, 'text/csv', `${csv}\r\n`));
			failed = false;
		} catch {
			failed = true;
		}
	}
</script>

{#if width > available}
	<p class="hint muted no-print">{tr('Scroll sideways in the table for all columns.')}</p>
{/if}
<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
<div
	class="scroll"
	role="region"
	aria-label={tr('{label} details', { label })}
	tabindex="0"
	bind:clientWidth={available}
>
	<table aria-label={label} bind:offsetWidth={width}>
		<thead>
			<tr>
				{#each columns as column, i (i)}
					<th scope="col" class:right={i > 0}>{tr(column)}</th>
				{/each}
			</tr>
		</thead>
		<tbody>
			{#each rows as row, i (i)}
				<tr>
					<th scope="row" class:date={isDate(row[0])}>{rowLabel ? rowLabel(i) : row[0]}</th>
					{#each row.slice(1) as value, j (j)}
						<td class:num={typeof value === 'number'} class:right={typeof value !== 'number'}>
							{typeof value === 'number' ? fmt.amount(value) : value}
						</td>
					{/each}
				</tr>
			{/each}
		</tbody>
	</table>
</div>
{#if filename}
	<div class="actions no-print">
		<Button icon="download" onclick={save}>{tr('Download CSV')}</Button>
		{#if failed}<p role="alert">
				{tr("Could not start the download. Check your browser's download settings.")}
			</p>{/if}
	</div>
{/if}

<style>
	.scroll table .right {
		text-align: end;
	}
	th,
	td {
		overflow-wrap: normal;
		white-space: pre-line;
	}
	@media screen {
		tbody th {
			max-width: 16rem;
			overflow-wrap: break-word;
		}
		tbody .date {
			white-space: nowrap;
		}
	}
	@media print {
		table {
			table-layout: fixed;
		}
		.scroll table :is(th, td, .num) {
			white-space: pre-line;
			overflow-wrap: anywhere;
			font-size: 9pt;
			padding: 4pt;
		}
	}
</style>
