<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { onMount, type Snippet } from 'svelte';
	import { STILL_IMAGE_TYPES, type TFile } from '@tiffin/core';
	import type { Framing } from './screenshot';
	import { limits, StillSlot } from './stills.svelte';
	import ScreenshotEditor from './ScreenshotEditor.svelte';
	import StillPicker from './StillPicker.svelte';
	import Workspace from './Workspace.svelte';

	let {
		takeFiles,
		design,
		framing
	}: {
		takeFiles?: () => (File | TFile)[];
		design?: Snippet;
		framing?: Framing;
	} = $props();
	const source = new StillSlot();
	let heading = $state<HTMLElement>();

	onMount(() => {
		heading?.focus();
		const input = takeFiles?.();
		if (input?.length) void source.open(input);
		return () => source.clear();
	});
</script>

<Workspace>
	<section class="card panel" aria-label={tr('Private screenshot review')}>
		<h2 tabindex="-1" bind:this={heading}>{tr('Private screenshot review')}</h2>
		<p>
			{tr(
				'No upload or shelf copy. Replacing the screenshot or leaving this editor discards your work.'
			)}
		</p>
		<StillPicker
			{source}
			accept={STILL_IMAGE_TYPES}
			label={tr('screenshot')}
			title={tr('Add a picture')}
			action={tr('Choose screenshot')}
		/>
		{#if source.image}
			<p class="hint">
				{tr('{value}. The PNG has a white background behind transparent pixels.', {
					value: limits()
				})}
			</p>
		{/if}
	</section>
	{#if source.image}
		{#key source.image}
			<ScreenshotEditor image={source.image} {framing} {design} />
		{/key}
	{/if}
</Workspace>
