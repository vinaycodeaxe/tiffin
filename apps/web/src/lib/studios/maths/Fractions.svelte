<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import type { TFile } from '@tiffin/core';
	import {
		calculateFraction,
		decimal,
		exact,
		proportion,
		type FractionOperation
	} from '@tiffin/tools/lib/rational';
	import CopyButton from '#lib/ui/CopyButton.svelte';
	import { evaluate } from '../data/desk';
	import Desk from './Desk.svelte';
	import Entry from './Entry.svelte';

	let { takeFiles }: { takeFiles: () => TFile[] } = $props();
	let operation = $state<FractionOperation | 'proportion'>('simplify');
	let left = $state('');
	let right = $state('');
	const letters = ['A', 'B', 'C', 'D'] as const;
	let terms = $state({ A: '', B: '', C: '', D: '' });
	const values = $derived(letters.map((letter) => terms[letter]));
	const solving = $derived(operation === 'proportion');
	const started = $derived(
		solving ? values.some(Boolean) : left || (operation !== 'simplify' && right)
	);
	const answer = $derived(
		evaluate(() =>
			operation === 'proportion'
				? proportion(values)
				: { name: '', value: calculateFraction(operation, left, right) }
		)
	);

	function reset() {
		operation = 'simplify';
		left = right = '';
		terms = { A: '', B: '', C: '', D: '' };
	}
</script>

<Desk {takeFiles} title={tr('Calculation')} output={tr('Exact answer')} onreset={reset}>
	<label>
		{tr('Operation')}
		<select class="input" bind:value={operation}>
			<option value="simplify">{tr('Simplify')}</option>
			<option value="add">{tr('Add (+)')}</option>
			<option value="subtract">{tr('Subtract (−)')}</option>
			<option value="multiply">{tr('Multiply (×)')}</option>
			<option value="divide">{tr('Divide (÷)')}</option>
			<option value="proportion">{tr('Solve a proportion')}</option>
		</select>
	</label>
	{#if solving}
		<p>
			<strong>{tr('A : B = C : D')}</strong>
			{tr('· Leave one box blank. B and D cannot be zero.')}
		</p>
		<div class="fields">
			{#each letters as letter (letter)}
				<Entry label={tr('Term {letter}', { letter })} bind:value={terms[letter]} />
			{/each}
		</div>
	{:else}
		<Entry label={tr('First value')} bind:value={left} placeholder={tr('e.g. 2/3')} />
		{#if operation !== 'simplify'}
			<Entry label={tr('Second value')} bind:value={right} placeholder={tr('e.g. 7/9')} />
		{/if}
	{/if}
	<p class="muted hint">
		{tr('Use signed fractions, whole numbers or decimals. Up to 60 digits per part.')}
	</p>
	{#snippet results()}
		{#if answer.result}
			{@const value = answer.result.value}
			<p class="answer mono" role="status">
				{answer.result.name ? `${answer.result.name} = ` : ''}{exact(value)}
			</p>
			{#if value.d !== 1n}
				<p>{tr('Decimal (rounded to 12 places):')} <strong>{decimal(value, 12)}</strong></p>
			{/if}
			<div class="actions"><CopyButton label={tr('Copy exact value')} text={exact(value)} /></div>
		{:else if started}
			<p role="alert">{tr(answer.error)}</p>
		{:else}
			<p>
				{solving
					? tr('Fill three boxes to find the fourth term.')
					: tr('Enter the values to see the result in lowest terms.')}
			</p>
		{/if}
	{/snippet}
</Desk>
