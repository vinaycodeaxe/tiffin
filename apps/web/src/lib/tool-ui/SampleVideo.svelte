<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { uiLabel, type TFile, type ToolMeta } from '@tiffin/core';
	import { MediaJob } from '#lib/studios/video/job.svelte.js';
	import Progress from '#lib/studios/video/Progress.svelte';
	import Button from '#lib/ui/Button.svelte';

	/** A short video drawn on the device, for trying a tool without a file of your own. */
	let { tool, onfiles }: { tool: ToolMeta; onfiles: (files: TFile[]) => void } = $props();
	// svelte-ignore state_referenced_locally (a page belongs to one tool)
	const job = new MediaJob(tool);

	async function make() {
		const files = await job.run([], { action: 'sample' }, uiLabel('Making the sample video…'));
		if (files) onfiles(files);
	}
</script>

<div class="sample">
	{#if !job.busy}
		<Button icon="play" onclick={make}>{tr('Try a sample video')}</Button>
	{/if}
	<Progress {job} label={tr('Sample video progress')} />
</div>

<style>
	.sample {
		display: grid;
		gap: var(--s-2);
		justify-items: start;
	}
	.sample :global(.progress) {
		width: 100%;
	}
	.sample :global(.row) {
		display: flex;
		align-items: center;
		gap: var(--s-3);
	}
</style>
