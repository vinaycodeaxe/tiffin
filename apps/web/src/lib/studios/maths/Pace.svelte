<script lang="ts">
	import type { TFile } from '@tiffin/core';
	import { clockText } from '@tiffin/tools/lib/duration';
	import { pacePlan } from '@tiffin/tools/lib/time-plans';
	import Segmented from '#lib/ui/Segmented.svelte';
	import { evaluate } from '../data/desk';
	import Desk from './Desk.svelte';
	import Entry from './Entry.svelte';

	let { takeFiles }: { takeFiles: () => TFile[] } = $props();
	let unit = $state<'km' | 'mi'>('km');
	let distance = $state('');
	let elapsed = $state('');
	let interval = $state('1');
	const answer = $derived(evaluate(() => pacePlan(distance, elapsed, interval)));

	function reset() {
		distance = elapsed = '';
		interval = '1';
		unit = 'km';
	}
</script>

<Desk {takeFiles} title="Your pace" output="Even splits" onreset={reset}>
	<Segmented
		label="Distance unit"
		bind:value={unit}
		options={[
			{ value: 'km', label: 'Kilometres' },
			{ value: 'mi', label: 'Miles' }
		]}
	/>
	<Entry
		label="Total distance ({unit})"
		inputmode="decimal"
		bind:value={distance}
		placeholder="e.g. 10.5"
	/>
	<Entry label="Elapsed time" bind:value={elapsed} placeholder="e.g. 55:00" />
	<p class="muted hint">Use H:MM:SS, M:SS or a value like 55min. Include milliseconds if needed.</p>
	<Entry label="Split distance ({unit})" inputmode="decimal" bind:value={interval} />
	<p class="muted hint">
		Up to 500 splits. Changing units changes the labels, not the numbers you entered.
	</p>
	{#snippet results()}
		{#if answer.result}
			{@const plan = answer.result}
			<div role="status">
				<p class="answer mono">{clockText(plan.paceMs)} / {unit}</p>
				<p>Exact pace: {plan.seconds} seconds per {unit}</p>
			</div>
			<p class="hint muted">
				Each split ends at the next mark or the finish. Times are rounded at each mark to the
				nearest millisecond.
			</p>
			<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
			<div class="scroll" role="region" aria-label="Split details" tabindex="0">
				<table aria-label="Split times">
					<thead>
						<tr>
							<th scope="col">Split</th>
							<th scope="col" class="num">Length ({unit})</th>
							<th scope="col" class="num">Mark ({unit})</th>
							<th scope="col" class="num">Time</th>
							<th scope="col" class="num">Cumulative</th>
						</tr>
					</thead>
					<tbody>
						{#each plan.rows as row, i (i)}
							<tr>
								<th scope="row">{i + 1}</th>
								<td class="num">{row.distance}</td>
								<td class="num">{row.mark}</td>
								<td class="num">{clockText(row.ms)}</td>
								<td class="num">{clockText(row.at)}</td>
							</tr>
						{/each}
					</tbody>
				</table>
			</div>
		{:else if distance || elapsed || interval !== '1'}
			<p role="alert">{answer.error}</p>
		{:else}
			<p>Enter distance and time to see your average pace and split table.</p>
		{/if}
	{/snippet}
</Desk>
