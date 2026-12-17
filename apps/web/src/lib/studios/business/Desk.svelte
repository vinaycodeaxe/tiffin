<script lang="ts">
	import { onMount, type Snippet } from 'svelte';
	import type { TFile } from '@tiffin/core';
	import { CURRENCIES } from '@tiffin/tools/lib/invoice';
	import Button from '#lib/ui/Button.svelte';
	import DataDesk from '../DataDesk.svelte';

	let {
		takeFiles,
		heading,
		output,
		code = $bindable(),
		error,
		onreset,
		fields,
		children
	}: {
		takeFiles?: () => TFile[];
		heading: string;
		output: string;
		code?: string;
		error: string;
		onreset: () => void;
		fields: Snippet;
		children: Snippet;
	} = $props();
	let edited = $state(false);
	let unexpectedFiles = $state(false);

	onMount(() => {
		if (takeFiles?.().length) unexpectedFiles = true;
		return onreset;
	});

	function reset() {
		edited = unexpectedFiles = false;
		if (code) code = 'INR';
		onreset();
	}
</script>

<div class="business">
	<DataDesk>
		<section
			class="pane card no-print"
			aria-labelledby="inputs-heading"
			oninput={() => (edited = true)}
			onchange={() => (edited = true)}
		>
			<h2 id="inputs-heading">{heading}</h2>
			<p class="hint muted">
				On this page only. Reset or leave to discard your entries. No drafts or values in links.
			</p>
			{#if unexpectedFiles}
				<p role="alert">Enter the details below. This tool does not read files.</p>
			{/if}
			{#if code !== undefined}
				<label>
					Currency
					<select class="input" autocomplete="off" bind:value={code}>
						{#each CURRENCIES as cur (cur.code)}
							<option value={cur.code}>{cur.code} · {cur.major[1]}</option>
						{/each}
					</select>
				</label>
				<p class="hint muted">
					{code === 'JPY' ? 'Enter whole yen' : 'Enter amounts with up to two decimal places'},
					without grouping marks. Changing currency does not convert amounts.
				</p>
			{/if}
			{@render fields()}
			{#if error && edited}<p role="alert">{error}</p>{/if}
			<div class="actions">
				<Button variant="ghost" icon="rotate-ccw" onclick={reset}>Reset</Button>
			</div>
		</section>
		<section class="pane card result" aria-labelledby="output-heading">
			<h2 id="output-heading">{output}{code ? ` · ${code}` : ''}</h2>
			{#if error}
				<p class="muted">Complete the details to see {output.toLowerCase()} here.</p>
			{:else}
				{@render children()}
				<div class="actions no-print">
					<Button icon="printer" onclick={() => window.print()}>Print</Button>
				</div>
			{/if}
		</section>
	</DataDesk>
</div>

<style>
	.business :global(fieldset) {
		border: 1px solid var(--line);
		border-radius: var(--r-input);
		margin: 0;
		min-width: 0;
		padding: var(--s-3);
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: var(--s-3);
	}
	.business :global(legend) {
		padding: 0 var(--s-1);
		font-weight: 650;
	}
	.business :global(.facts dd) {
		white-space: pre-line;
	}
	@media print {
		.result {
			display: block;
			border: 0;
			padding: 0;
		}
		.result :global(> *) {
			margin-bottom: 12px;
		}
		.result :global(tr),
		.result :global(.facts div) {
			break-inside: avoid;
		}
	}
</style>
