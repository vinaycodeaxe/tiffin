<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { onMount, type Snippet } from 'svelte';
	import type { TFile } from '@tiffin/core';
	import Button from '#lib/ui/Button.svelte';
	import DataDesk from '../DataDesk.svelte';

	let {
		takeFiles,
		title,
		output,
		onreset,
		children,
		actions,
		results
	}: {
		takeFiles: () => TFile[];
		title: string;
		output: string;
		onreset: () => void;
		children: Snippet;
		actions?: Snippet;
		results: Snippet;
	} = $props();

	let rejected = $state(false);
	onMount(() => {
		rejected = takeFiles().length > 0;
		return onreset;
	});
</script>

<DataDesk>
	<section class="card pane no-print" aria-labelledby="entry-title">
		<h2 id="entry-title">{title}</h2>
		{#if rejected}<p role="alert">
				{tr('Enter values directly. This tool cannot open files.')}
			</p>{/if}
		{@render children()}
		<div class="actions">
			{@render actions?.()}
			<Button
				variant="ghost"
				icon="rotate-ccw"
				onclick={() => {
					rejected = false;
					onreset();
				}}
			>
				{tr('Reset')}
			</Button>
		</div>
	</section>
	<section class="card pane" aria-labelledby="answer-title">
		<h2 id="answer-title">{output}</h2>
		{@render results()}
	</section>
</DataDesk>
