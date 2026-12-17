<script lang="ts">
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
		action="Calculate"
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
		<h2 id="stats-heading">Summary</h2>
		{#if result && table}
			{#if !list}
				<div class="fields">
					<label>
						Value column
						<select class="input" bind:value>
							{#each table.headers as name, i (i)}<option value={i}>{name}</option>{/each}
						</select>
					</label>
					<label>
						Weight column
						<select class="input" bind:value={weight}>
							<option value={-1}>No weights</option>
							{#each table.headers as name, i (i)}<option value={i}>{name}</option>{/each}
						</select>
					</label>
				</div>
			{/if}
			{@const s = result.stats}
			{@const x = result.excluded}
			<div role="status">
				{#if s}
					<p class="answer">{weight < 0 ? 'Mean' : 'Weighted mean'}: {show(s.mean)}</p>
					<p>{s.count} of {table.rows.length} values included</p>
				{:else}
					<p>No usable numbers. Check the values and any weights.</p>
				{/if}
				<p class="muted hint">
					Excluded: {x.blank} blank, {x.invalid} non-numeric or out of range{#if weight >= 0},
						{x.badWeight} with missing, invalid or negative weights, {x.zeroWeight} with zero weight{/if}.
				</p>
			</div>
			{#if s}
				<dl class="facts">
					{#if weight >= 0}<div>
							<dt>Sum of weights</dt>
							<dd>{show(s.weight)}</dd>
						</div>{/if}
					<div>
						<dt>{weight < 0 ? 'Sum' : 'Weighted sum'}</dt>
						<dd>{show(s.total)}</dd>
					</div>
					<div>
						<dt>Minimum</dt>
						<dd>{show(s.min)}</dd>
					</div>
					<div>
						<dt>25th percentile</dt>
						<dd>{show(s.q1)}</dd>
					</div>
					<div>
						<dt>Median</dt>
						<dd>{show(s.median)}</dd>
					</div>
					<div>
						<dt>75th percentile</dt>
						<dd>{show(s.q3)}</dd>
					</div>
					<div>
						<dt>90th percentile</dt>
						<dd>{show(s.p90)}</dd>
					</div>
					<div>
						<dt>95th percentile</dt>
						<dd>{show(s.p95)}</dd>
					</div>
					<div>
						<dt>Maximum</dt>
						<dd>{show(s.max)}</dd>
					</div>
					<div>
						<dt>Range</dt>
						<dd>{show(s.max - s.min)}</dd>
					</div>
					<div>
						<dt>Interquartile range</dt>
						<dd>{show(s.q3 - s.q1)}</dd>
					</div>
				</dl>
				<h3>Spread</h3>
				<dl class="facts">
					<div>
						<dt>Population variance</dt>
						<dd>{show(s.populationVariance)}</dd>
					</div>
					<div>
						<dt>Population standard deviation</dt>
						<dd>{show(Math.sqrt(s.populationVariance))}</dd>
					</div>
					<div>
						<dt>Sample variance</dt>
						<dd>{s.sampleVariance === null ? 'Undefined' : show(s.sampleVariance)}</dd>
					</div>
					<div>
						<dt>Sample standard deviation</dt>
						<dd>{s.sampleVariance === null ? 'Undefined' : show(Math.sqrt(s.sampleVariance))}</dd>
					</div>
				</dl>
				{#if s.sampleVariance === null}<p class="hint">
						Sample spread needs at least two included values.
					</p>{/if}
			{/if}
		{:else}
			<p>
				Enter numbers, or choose a table format and pick a column. To give some values more
				influence, supply one positive weight per value.
			</p>
		{/if}
		<details>
			<summary>How weights and spread work</summary>
			<div class="stack hint">
				<p>
					With equal or no weights, percentiles interpolate between sorted values, including both
					endpoints. Population variance divides by the count; sample variance divides by one less.
				</p>
				<p>
					Unequal weights represent relative importance, not repeated observations. A percentile is
					the first value reaching that share of total weight. At an exact boundary, it averages the
					two neighbours.
				</p>
				<p>
					Weighted population variance divides the weighted squared deviations by total weight. For
					a sample, subtract the sum of squared weights divided by total weight from that divisor.
				</p>
				<p>
					Use decimal or scientific notation. Nonzero magnitudes must be between 1e-100 and 1e100.
					Results show up to 12 significant digits.
				</p>
			</div>
		</details>
	</section>
</DataDesk>
