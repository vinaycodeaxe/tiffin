<script lang="ts">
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

<Desk {takeFiles} title="Whole numbers" output="Integer properties" onreset={reset}>
	<Entry label="First integer" bind:value={first} placeholder="e.g. -72" />
	<Entry label="Second integer (optional)" bind:value={second} placeholder="e.g. 42" />
	<p class="muted hint">
		Use integers from -{INTEGER_LIMIT} to {INTEGER_LIMIT}. Enter both for the greatest common
		divisor (GCD) and least common multiple (LCM).
	</p>
	{#snippet results()}
		{#if answer.result}
			<div role="status">
				{#each answer.result.items as item, i (i)}
					<h3>
						{item.value} · {item.prime ? 'Prime' : item.value > 1 ? 'Composite' : 'Not prime'}
					</h3>
					{#if !item.value}
						<p>Zero has no prime factorisation.</p>
					{:else if !item.factors.length}
						<p>A unit has no prime factors.</p>
					{:else}
						<p>
							Factorisation: <strong>
								{item.value < 0 ? '-1 × ' : ''}{item.factors.join(' × ')}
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
				Only positive integers above 1 can be prime. GCD and LCM use magnitudes. Here GCD(0, 0) is 0
				by convention, and any LCM with zero is 0.
			</p>
		{:else if first || second}
			<p role="alert">{answer.error}</p>
		{:else}
			<p>Enter a number to check whether it is prime.</p>
		{/if}
	{/snippet}
</Desk>

<style>
	[role='status'] {
		display: grid;
		gap: var(--s-2);
	}
</style>
