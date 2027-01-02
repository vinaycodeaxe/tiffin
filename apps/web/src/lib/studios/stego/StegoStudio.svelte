<script lang="ts">
	import { onMount } from 'svelte';
	import { uiLabel, type TFile, type ToolMeta } from '@tiffin/core';
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { loadAhead } from '#lib/ahead.js';
	import Segmented from '#lib/ui/Segmented.svelte';
	import PrivacyPanel from '../PrivacyPanel.svelte';
	import Hide from './Hide.svelte';
	import Look from './Look.svelte';
	import { stegoWorker } from './worker';

	let { tool, takeFiles }: { tool: ToolMeta; takeFiles: () => TFile[] } = $props();
	let side = $state<'hide' | 'look'>('hide');
	let used = $state(false);
	/** A new one forgets both pictures. */
	let round = $state(0);
	function clear() {
		round++;
		used = false;
	}
	const use = () => (used = true);

	onMount(() =>
		// For when the connection is gone by the time somebody starts.
		loadAhead(async () => {
			const worker = stegoWorker();
			try {
				await worker.run('sample', { secrets: false });
			} finally {
				worker.close();
			}
		})
	);
</script>

<PrivacyPanel label={tr('Image steganography')} onclear={used ? clear : undefined}>
	<div class="start">
		<Segmented
			label={tr('What to do')}
			bind:value={side}
			options={[
				{ value: 'hide', label: uiLabel('Hide something'), icon: 'eye-off' },
				{ value: 'look', label: uiLabel('Look for something'), icon: 'scan-search' }
			]}
		/>
	</div>
	<!-- Both stay as they are while the other one shows. -->
	{#key round}
		<div class="side" hidden={side !== 'hide'}><Hide {takeFiles} onuse={use} /></div>
		<div class="side" hidden={side !== 'look'}><Look {tool} onuse={use} /></div>
	{/key}
</PrivacyPanel>

<style>
	.start {
		justify-self: start;
	}
	.side:not([hidden]) {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: var(--s-4);
	}
</style>
