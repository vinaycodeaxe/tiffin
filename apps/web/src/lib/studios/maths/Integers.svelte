<script lang="ts">
	import { ltr, tr } from '#lib/i18n/messages.svelte.js';
	import type { TFile } from '@tiffin/core';
	import { integerProperties, INTEGER_LIMIT } from '@tiffin/tools/lib/algebra';
	import { evaluate } from '../data/desk';
	import Desk from './Desk.svelte';
	import Entry from './Entry.svelte';

	let { takeFiles }: { takeFiles: () => TFile[] } = $props();
	let first = $state('');
	let second = $state('');
	const answer = $derived(evaluate(() => integerProperties(first, second)));

	function reset() {
		first = second = '';
	}
</script>

<Desk {takeFiles} title={tr('Whole numbers')} output={tr('Integer properties')} onreset={reset}>
	<Entry label={tr('First integer')} bind:value={first} placeholder={tr('e.g. -72')} />
	<Entry label={tr('Second integer (optional)')} bind:value={second} placeholder={tr('e.g. 42')} />
	<p class="muted hint">
		{tr(
			'Use integers from -{INTEGER_LIMIT} to {INTEGER_LIMIT2}. Enter both for the greatest common divisor (GCD) and least common multiple (LCM).',
			{ INTEGER_LIMIT, INTEGER_LIMIT2: INTEGER_LIMIT }
		)}
	</p>
	{#snippet results()}
		{#if answer.result}
			<div role="status">
				{#each answer.result.items as item, i (i)}
					<h3>
						{item.value} · {item.prime
							? tr('Prime')
							: item.value > 1
								? tr('Composite')
								: tr('Not prime')}
					</h3>
					{#if !item.value}
						<p>{tr('Zero has no prime factorisation.')}</p>
					{:else if !item.factors.length}
						<p>{tr('1 and −1 have no prime factors.')}</p>
					{:else}
						<p>
							{tr('Factorisation:')}
							<strong>
								{ltr((item.value < 0 ? '-1 × ' : '') + item.factors.join(' × '))}
							</strong>
						</p>
					{/if}
				{/each}
				{#if answer.result.common}
					<dl class="facts">
						<div>
							<dt>GCD</dt>
							<dd>{answer.result.common.gcd}</dd>
						</div>
						<div>
							<dt>LCM</dt>
							<dd>{answer.result.common.lcm}</dd>
						</div>
					</dl>
				{/if}
			</div>
			<p class="hint muted">
				{tr(
					'Only positive integers above 1 can be prime. GCD and LCM use magnitudes. Here GCD(0, 0) is 0 by convention, and any LCM with zero is 0.'
				)}
			</p>
		{:else if first || second}
			<p role="alert">{tr(answer.error)}</p>
		{:else}
			<p>{tr('Enter a number to check whether it is prime.')}</p>
		{/if}
	{/snippet}
</Desk>

<style>
	[role='status'] {
		display: grid;
		gap: var(--s-2);
	}
</style>
