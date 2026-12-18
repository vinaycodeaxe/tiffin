<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import Button from '#lib/ui/Button.svelte';

	let {
		label,
		columns,
		rows
	}: {
		label: string;
		columns: string[];
		rows: (string | number)[][];
	} = $props();
	const pageSize = 40;
	let start = $state(0);
	const end = $derived(Math.min(start + pageSize, rows.length));
</script>

<div>
	{#if rows.length > pageSize}
		<div class="row">
			<Button size="sm" disabled={!start} onclick={() => (start -= pageSize)}>
				{tr('Previous')}
			</Button>
			<span role="status">
				{tr('{value}–{end} of {count}', { value: start + 1, end, count: rows.length })}
			</span>
			<Button size="sm" disabled={end >= rows.length} onclick={() => (start += pageSize)}>
				{tr('Next')}
			</Button>
		</div>
	{/if}
	<table aria-label={label}>
		<thead>
			<tr>
				{#each columns as column (column)}<th scope="col">{tr(column)}</th>{/each}
			</tr>
		</thead>
		<tbody>
			{#each rows.slice(start, end) as row, i (i)}
				<tr>
					{#each row as cell, j (j)}<td><bdi>{cell}</bdi></td>{/each}
				</tr>
			{/each}
		</tbody>
	</table>
</div>

<style>
	table {
		width: 100%;
		table-layout: fixed;
		border-collapse: collapse;
		font-size: var(--fs-14);
		text-align: start;
	}
	th,
	td {
		border-bottom: 1px solid var(--line);
		padding: var(--s-2);
		vertical-align: top;
		white-space: pre-wrap;
		overflow-wrap: anywhere;
	}
	th {
		background: var(--tile);
	}
	.row {
		margin-bottom: var(--s-2);
	}
</style>
