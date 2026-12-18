<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { uiLabel, type TFile } from '@tiffin/core';

	import { solveQuadratic, type Solution } from '@tiffin/tools/lib/algebra';
	import { significant } from '@tiffin/tools/lib/units';
	import CopyButton from '#lib/ui/CopyButton.svelte';
	import { evaluate } from '../data/desk';
	import Desk from './Desk.svelte';
	import Entry from './Entry.svelte';

	let { takeFiles }: { takeFiles: () => TFile[] } = $props();
	let a = $state('');
	let b = $state('');
	let c = $state('');
	const answer = $derived(evaluate(() => describe(solveQuadratic(a, b, c))));
	const number = (v: number) => significant(v, 15);

	function describe(solution: Solution) {
		switch (solution.kind) {
			case 'all':
				return { label: 'Identity', result: uiLabel('Every value of x works.') };
			case 'none':
				return { label: 'Constant equation', result: uiLabel('No solution.') };
			case 'linear':
				return { label: 'Linear equation', result: `x = ${number(solution.root)}` };
			case 'repeated':
				return { label: 'Repeated real root', result: `x = ${number(solution.root)}` };
			case 'real':
				return {
					label: 'Two real roots',
					result: `x = ${solution.roots.map(number).join(' or ')}`
				};
			case 'complex':
				return {
					label: 'Complex conjugate roots',
					result: `x = ${number(solution.real)} ± ${number(solution.imaginary)}i`
				};
		}
	}

	function reset() {
		a = b = c = '';
	}
</script>

<Desk {takeFiles} title="ax² + bx + c = 0" output={tr('Solutions')} onreset={reset}>
	<Entry label={tr('a (quadratic)')} bind:value={a} placeholder={tr('e.g. 1')} />
	<Entry label={tr('b (linear)')} bind:value={b} placeholder={tr('e.g. -3')} />
	<Entry label={tr('c (constant)')} bind:value={c} placeholder={tr('e.g. 2')} />
	<p class="muted hint">
		{tr('Include zero coefficients. Enter up to 15 digits, with an optional exponent like 1e-6.')}
	</p>
	{#snippet results()}
		{#if answer.result}
			<div role="status">
				<strong>{tr(answer.result.label)}</strong>
				<p class="answer mono">{tr(answer.result.result)}</p>
			</div>
			<p class="hint muted">{tr('Numbers are approximate, shown to 15 significant digits.')}</p>
			<div class="actions">
				<CopyButton label={tr('Copy answer')} text={answer.result.result} />
			</div>
		{:else if a || b || c}
			<p role="alert">{tr(answer.error)}</p>
		{:else}
			<p>{tr('Enter all three coefficients to classify and solve the equation.')}</p>
		{/if}
	{/snippet}
</Desk>
