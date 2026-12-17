<script lang="ts">
	import type { TFile } from '@tiffin/core';
	import type { CheckedTable } from '@tiffin/tools/lib/csv-check';
	import DataDesk from './DataDesk.svelte';
	import TableInput from './data/TableInput.svelte';

	let { takeFiles, accept }: { takeFiles: () => TFile[]; accept: string[] } = $props();
	let result = $state.raw<CheckedTable>();
	const example = 'item,quantity,quantity,\n"Tea, mint",2,3,\nRice,1\n"Unfinished,2,4,';
</script>

<DataDesk>
	<TableInput
		{takeFiles}
		{accept}
		action="Check CSV"
		{example}
		inspect
		ontable={(table: CheckedTable) => (result = table)}
		onclear={() => (result = undefined)}
	/>
	<section class="card pane" aria-labelledby="csv-result">
		<h2 id="csv-result">Structure check</h2>
		<p class="muted hint">
			Record 1 holds the original headings. Spaces at their edges are ignored for comparison, but
			case matters. A quoted line break stays inside its record.
		</p>
		{#if result}
			<div role="status">
				<p class="answer">
					{result.problemCount
						? `${result.problemCount} ${result.problemCount === 1 ? 'problem' : 'problems'} found`
						: 'No structural problems found'}
				</p>
				<p>
					{result.headers.length}
					{result.headers.length === 1 ? 'column' : 'columns'} ·
					{result.rows.length} data {result.rows.length === 1 ? 'record' : 'records'}
				</p>
			</div>
			{#if result.problemCount}
				{#if result.problems.length < result.problemCount}
					<p class="hint">Showing the first {result.problems.length} problems.</p>
				{/if}
				<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
				<div class="scroll" role="region" aria-label="Record problems" tabindex="0">
					<table aria-label="Problems">
						<thead><tr><th scope="col">Record</th><th scope="col">Problem</th></tr></thead>
						<tbody>
							{#each result.problems as problem, i (i)}
								<tr><th scope="row">{problem.record}</th><td>{problem.message}</td></tr>
							{/each}
						</tbody>
					</table>
				</div>
			{/if}
			<details open>
				<summary>Original headings</summary>
				<ol>
					{#each result.headers as name, i (i)}
						<li class="mono">{name.trim() ? name : '(empty)'}</li>
					{/each}
				</ol>
			</details>
		{:else}
			<p>
				Check a table for missing or duplicate headings, inconsistent field counts and incorrect
				quotes. Nothing is repaired or removed.
			</p>
		{/if}
	</section>
</DataDesk>

<style>
	ol {
		margin: 0;
		padding-left: var(--s-6);
		white-space: pre-wrap;
	}
</style>
