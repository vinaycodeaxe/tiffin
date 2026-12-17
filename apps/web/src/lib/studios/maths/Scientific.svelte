<script lang="ts">
	import type { TFile } from '@tiffin/core';
	import { scientific, type Angle } from '@tiffin/tools/lib/scientific';
	import Button from '#lib/ui/Button.svelte';
	import CopyButton from '#lib/ui/CopyButton.svelte';
	import Segmented from '#lib/ui/Segmented.svelte';
	import { evaluate } from '../data/desk';
	import Desk from './Desk.svelte';

	let { takeFiles }: { takeFiles: () => TFile[] } = $props();
	const keys =
		'sin( cos( tan( π sqrt( root( ^ ! ln( log( % e ( ) , ÷ 7 8 9 × 4 5 6 − 1 2 3 + 0 .'.split(' ');
	const names: Record<string, string> = {
		'^': 'Power (^)',
		'!': 'Factorial (!)',
		'%': 'Modulo (%)',
		'÷': 'Divide (÷)',
		'×': 'Multiply (×)',
		'−': 'Subtract (−)',
		'+': 'Add (+)',
		'.': 'Decimal point (.)',
		',': 'Separate arguments (,)',
		'(': 'Open parenthesis (',
		')': 'Close parenthesis )'
	};
	let field: HTMLInputElement;
	let expression = $state('');
	let angle = $state<Angle>('degrees');
	let precision = $state(12);
	const answer = $derived(evaluate(() => scientific(expression, angle, precision)));

	function insert(key: string) {
		let start = field.selectionStart ?? expression.length;
		const end = field.selectionEnd ?? start;
		if (!key && start === end) start = Math.max(0, start - 1);
		field.setRangeText(key, start, end, 'end');
		expression = field.value;
	}

	function reset() {
		expression = '';
		angle = 'degrees';
		precision = 12;
	}
</script>

<Desk {takeFiles} title="Settings" output="Calculator" onreset={reset}>
	<Segmented
		label="Angle unit"
		bind:value={angle}
		options={[
			{ value: 'degrees', label: 'Degrees' },
			{ value: 'radians', label: 'Radians' }
		]}
	/>
	<label>
		Significant digits
		<select class="input" bind:value={precision}>
			{#each Array.from({ length: 15 }, (_, i) => i + 1) as n (n)}
				<option value={n}>{n}</option>
			{/each}
		</select>
	</label>
	<details>
		<summary>Functions & examples</summary>
		<dl class="facts">
			<div>
				<dt>Constants</dt>
				<dd>pi (π), e</dd>
			</div>
			<div>
				<dt>Roots</dt>
				<dd>sqrt(9), cbrt(8), root(32, 5)</dd>
			</div>
			<div>
				<dt>Logs</dt>
				<dd>ln(e), log(100), log2(8), log(9, 3)</dd>
			</div>
			<div>
				<dt>Angles</dt>
				<dd>sin, cos, tan, asin, acos, atan</dd>
			</div>
			<div>
				<dt>Other functions</dt>
				<dd>abs(-3), exp(2), 5!</dd>
			</div>
		</dl>
		<p class="hint muted">
			Use * or × for multiplication and / or ÷ for division. Powers associate right: 2^3^2 means
			2^(3^2); -2^2 is -4. Both % and mod give a non-negative modulo, not a percentage. Factorials
			take whole numbers from 0 to 170.
		</p>
		<p class="hint muted">
			Floating-point results. Up to 512 characters, 256 tokens and 32 levels of nesting.
		</p>
	</details>
	{#snippet results()}
		<label>
			Calculation
			<input
				class="input mono"
				autocomplete="off"
				spellcheck="false"
				autocapitalize="off"
				bind:this={field}
				bind:value={expression}
				placeholder="e.g. 2^3 + sin(30)"
			/>
		</label>
		<div class="screen">
			{#if !expression}
				<p class="hint muted">Type or use the keypad. The answer updates as you go.</p>
			{:else if answer.result !== null}
				<p class="answer mono" role="status">{answer.result}</p>
			{:else}
				<p role="alert">{answer.error}</p>
			{/if}
		</div>
		<div class="keys no-print" role="group" aria-label="Keypad">
			{#each keys as key (key)}
				<Button aria-label={names[key]} onclick={() => insert(key)}>{key}</Button>
			{/each}
			<Button onclick={() => insert('')} disabled={!expression}>Delete</Button>
			<Button onclick={() => (expression = '')}>Clear</Button>
		</div>
		{#if answer.result !== null}
			{@const result = answer.result}
			<div class="actions no-print">
				<CopyButton label="Copy result" text={result} />
				<Button size="sm" onclick={() => (expression = result)}>Use rounded result</Button>
			</div>
		{/if}
	{/snippet}
</Desk>

<style>
	.screen {
		min-height: 4rem;
		text-align: right;
	}
	.keys {
		display: grid;
		grid-template-columns: repeat(4, minmax(0, 1fr));
		gap: var(--s-1);
	}
	.keys :global(.btn) {
		padding: 0;
	}
</style>
