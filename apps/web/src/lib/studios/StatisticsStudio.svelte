<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import type { TFile } from '@tiffin/core';
	import type { Table } from '@tiffin/tools/lib/table';
	import { numberList, statistics } from '@tiffin/tools/lib/table-analysis';
	import { numericColumn } from './data/columns';
	import DataDesk from './DataDesk.svelte';
	import TableInput from './data/TableInput.svelte';

	let { takeFiles, accept }: { takeFiles: () => TFile[]; accept: string[] } = $props();
	let table = $state.raw<Table>();
	let list = $state(false);
	let value = $state(0);
	let weight = $state(-1);
	const result = $derived(table && statistics(table, value, weight < 0 ? undefined : weight));
	const show = (n: number) => Number(n.toPrecision(12)).toString();

	function load(data: Table, isList = false) {
		table = data;
		list = isList;
		value = list ? 0 : numericColumn(data);
		weight = list && data.headers.length > 1 ? 1 : -1;
	}
</script>

<DataDesk>
	<TableInput
		{takeFiles}
		{accept}
		action={tr('Calculate')}
		example="13, -2, 7"
		ontable={load}
		onlist={(numbers: string, weights: string) => load(numberList(numbers, weights), true)}
		onclear={() => {
			table = undefined;
			value = 0;
			weight = -1;
		}}
	/>
	<section class="card pane" aria-labelledby="stats-heading">
		<h2 id="stats-heading">{tr('Summary')}</h2>
		{#if result && table}
			{#if !list}
				<div class="fields">
					<label>
						{tr('Value column')}
						<select class="input" bind:value>
							{#each table.headers as name, i (i)}<option value={i}>{name}</option>{/each}
						</select>
					</label>
					<label>
						{tr('Weight column')}
						<select class="input" bind:value={weight}>
							<option value={-1}>{tr('No weights')}</option>
							{#each table.headers as name, i (i)}<option value={i}>{name}</option>{/each}
						</select>
					</label>
				</div>
			{/if}
			{@const s = result.stats}
			{@const x = result.excluded}
			<div role="status">
				{#if s}
					<p class="answer">{weight < 0 ? tr('Mean') : tr('Weighted mean')}: {show(s.mean)}</p>
					<p>
						{tr('{count} of {count2} values included', {
							count: s.count,
							count2: table.rows.length
						})}
					</p>
				{:else}
					<p>{tr('No usable numbers. Check the values and any weights.')}</p>
				{/if}
				<p class="muted hint">
					{tr('Excluded: {blank} blank, {invalid} non-numeric or out of range', {
						blank: x.blank,
						invalid: x.invalid
					})}{#if weight >= 0}{tr(
							', {badWeight} with missing, invalid or negative weights, {zeroWeight} with zero weight',
							{ badWeight: x.badWeight, zeroWeight: x.zeroWeight }
						)}{/if}.
				</p>
			</div>
			{#if s}
				<dl class="facts">
					{#if weight >= 0}<div>
							<dt>{tr('Sum of weights')}</dt>
							<dd>{show(s.weight)}</dd>
						</div>{/if}
					<div>
						<dt>{weight < 0 ? tr('Sum') : tr('Weighted sum')}</dt>
						<dd>{show(s.total)}</dd>
					</div>
					<div>
						<dt>{tr('Minimum')}</dt>
						<dd>{show(s.min)}</dd>
					</div>
					<div>
						<dt>{tr('25th percentile')}</dt>
						<dd>{show(s.q1)}</dd>
					</div>
					<div>
						<dt>{tr('Median')}</dt>
						<dd>{show(s.median)}</dd>
					</div>
					<div>
						<dt>{tr('75th percentile')}</dt>
						<dd>{show(s.q3)}</dd>
					</div>
					<div>
						<dt>{tr('90th percentile')}</dt>
						<dd>{show(s.p90)}</dd>
					</div>
					<div>
						<dt>{tr('95th percentile')}</dt>
						<dd>{show(s.p95)}</dd>
					</div>
					<div>
						<dt>{tr('Maximum')}</dt>
						<dd>{show(s.max)}</dd>
					</div>
					<div>
						<dt>{tr('Range')}</dt>
						<dd>{show(s.max - s.min)}</dd>
					</div>
					<div>
						<dt>{tr('Interquartile range')}</dt>
						<dd>{show(s.q3 - s.q1)}</dd>
					</div>
				</dl>
				<h3>{tr('Spread')}</h3>
				<dl class="facts">
					<div>
						<dt>{tr('Population variance')}</dt>
						<dd>{show(s.populationVariance)}</dd>
					</div>
					<div>
						<dt>{tr('Population standard deviation')}</dt>
						<dd>{show(Math.sqrt(s.populationVariance))}</dd>
					</div>
					<div>
						<dt>{tr('Sample variance')}</dt>
						<dd>{s.sampleVariance === null ? tr('Undefined') : show(s.sampleVariance)}</dd>
					</div>
					<div>
						<dt>{tr('Sample standard deviation')}</dt>
						<dd>
							{s.sampleVariance === null ? tr('Undefined') : show(Math.sqrt(s.sampleVariance))}
						</dd>
					</div>
				</dl>
				{#if s.sampleVariance === null}<p class="hint">
						{tr('Sample spread needs at least two included values.')}
					</p>{/if}
			{/if}
		{:else}
			<p>
				{tr(
					'Enter numbers, or choose a table format and pick a column. To give some values more influence, supply one positive weight per value.'
				)}
			</p>
		{/if}
		<details>
			<summary>{tr('How weights and spread work')}</summary>
			<div class="stack hint">
				<p>
					{tr(
						'With equal or no weights, percentiles interpolate between sorted values, including both endpoints. Population variance divides by the count; sample variance divides by one less.'
					)}
				</p>
				<p>
					{tr(
						'Unequal weights represent relative importance, not repeated observations. A percentile is the first value reaching that share of total weight. At an exact boundary, it averages the two neighbours.'
					)}
				</p>
				<p>
					{tr(
						'Weighted population variance divides the weighted squared deviations by total weight. For a sample, subtract the sum of squared weights divided by total weight from that divisor.'
					)}
				</p>
				<p>
					{tr(
						'Use decimal or scientific notation. Nonzero magnitudes must be between 1e-100 and 1e100. Results show up to 12 significant digits.'
					)}
				</p>
			</div>
		</details>
	</section>
</DataDesk>
