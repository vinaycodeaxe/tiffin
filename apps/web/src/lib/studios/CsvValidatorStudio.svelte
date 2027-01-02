<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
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
		action={tr('Check CSV')}
		{example}
		inspect
		ontable={(table: CheckedTable) => (result = table)}
		onclear={() => (result = undefined)}
	/>
	<section class="card pane" aria-labelledby="csv-result">
		<h2 id="csv-result">{tr('Structure check')}</h2>
		<p class="muted hint">
			{tr(
				'Record 1 holds the original headings. Spaces at their edges are ignored for comparison, but case matters. A quoted line break stays inside its record.'
			)}
		</p>
		{#if result}
			<div role="status">
				<p class="answer">
					{result.problemCount
						? tr('{problemCount} {value} found', {
								problemCount: result.problemCount,
								value: result.problemCount === 1 ? tr('problem') : tr('problems')
							})
						: tr('No structural problems found')}
				</p>
				<p>
					{tr('{count} {value} · {count2} data {value2}', {
						count: result.headers.length,
						value: result.headers.length === 1 ? tr('column') : tr('columns'),
						count2: result.rows.length,
						value2: result.rows.length === 1 ? tr('record') : tr('records')
					})}
				</p>
			</div>
			{#if result.problemCount}
				{#if result.problems.length < result.problemCount}
					<p class="hint">
						{tr('Showing the first {count} problems.', { count: result.problems.length })}
					</p>
				{/if}
				<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
				<div class="scroll" role="region" aria-label={tr('Record problems')} tabindex="0">
					<table aria-label={tr('Problems')}>
						<thead>
							<tr>
								<th scope="col">{tr('Record number')}</th><th scope="col">{tr('Problem')}</th>
							</tr>
						</thead>
						<tbody>
							{#each result.problems as problem, i (i)}
								<tr><th scope="row">{problem.record}</th><td>{tr(problem.detail)}</td></tr>
							{/each}
						</tbody>
					</table>
				</div>
			{/if}
			<details open>
				<summary>{tr('Original headings')}</summary>
				<ol>
					{#each result.headers as name, i (i)}
						<li class="mono"><bdi>{name.trim() ? name : tr('(empty)')}</bdi></li>
					{/each}
				</ol>
			</details>
		{:else}
			<p>
				{tr(
					'Check a table for missing or duplicate headings, inconsistent field counts and incorrect quotes. Nothing is repaired or removed.'
				)}
			</p>
		{/if}
	</section>
</DataDesk>

<style>
	ol {
		margin: 0;
		padding-inline-start: var(--s-6);
		white-space: pre-wrap;
	}
</style>
