<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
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

<Desk {takeFiles} title={tr('Your pace')} output={tr('Even splits')} onreset={reset}>
	<Segmented
		label={tr('Distance unit')}
		bind:value={unit}
		options={[
			{ value: 'km', label: 'Kilometres' },
			{ value: 'mi', label: 'Miles' }
		]}
	/>
	<Entry
		label={tr('Total distance ({unit})', { unit })}
		inputmode="decimal"
		bind:value={distance}
		placeholder={tr('e.g. 10.5')}
	/>
	<Entry label={tr('Elapsed time')} bind:value={elapsed} placeholder={tr('e.g. 55:00')} />
	<p class="muted hint">
		{tr('Use H:MM:SS, M:SS or a value like 55min. Include milliseconds if needed.')}
	</p>
	<Entry
		label={tr('Split distance ({unit})', { unit })}
		inputmode="decimal"
		bind:value={interval}
	/>
	<p class="muted hint">
		{tr('Up to 500 splits. Changing units changes the labels, not the numbers you entered.')}
	</p>
	{#snippet results()}
		{#if answer.result}
			{@const plan = answer.result}
			<div role="status">
				<p class="answer mono">{clockText(plan.paceMs)} / {unit}</p>
				<p>{tr('Exact pace: {seconds} seconds per {unit}', { seconds: plan.seconds, unit })}</p>
			</div>
			<p class="hint muted">
				{tr(
					'Each split ends at the next mark or the finish. Times are rounded at each mark to the nearest millisecond.'
				)}
			</p>
			<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
			<div class="scroll" role="region" aria-label={tr('Split times')} tabindex="0">
				<table aria-label={tr('Split times')}>
					<thead>
						<tr>
							<th scope="col">{tr('Split number')}</th>
							<th scope="col" class="num">{tr('Length ({unit})', { unit })}</th>
							<th scope="col" class="num">{tr('Mark ({unit})', { unit })}</th>
							<th scope="col" class="num">{tr('Time')}</th>
							<th scope="col" class="num">{tr('Cumulative')}</th>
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
			<p role="alert">{tr(answer.error)}</p>
		{:else}
			<p>{tr('Enter distance and time to see your average pace and split table.')}</p>
		{/if}
	{/snippet}
</Desk>

<style>
	/* The other columns never wrap, so this one could shrink to a letter a line. */
	thead th {
		overflow-wrap: normal;
	}
</style>
