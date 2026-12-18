<script lang="ts">
	import { type UiMessage } from '@tiffin/core';
	import { tr } from '#lib/i18n/messages.svelte.js';
	import CanvasDownload from '../publishing/CanvasDownload.svelte';
	import { problem } from '../publishing/stills.svelte';
	let {
		draw,
		label,
		name
	}: {
		draw: (canvas: HTMLCanvasElement) => void;
		label: string;
		name: string;
	} = $props();
	let canvas = $state<HTMLCanvasElement>();
	let error = $state<UiMessage>('');

	$effect(() => {
		const target = canvas;
		if (!target) return;
		try {
			draw(target);
			error = '';
		} catch (e) {
			error = problem(e, 'Could not create the card. Try another browser.');
		}
		return () => {
			target.width = target.height = 0;
		};
	});
</script>

<div class="card-preview">
	<div class="stage" hidden={!!error} role="img" aria-label={label}>
		<canvas bind:this={canvas} aria-hidden="true"></canvas>
	</div>
	{#if error}
		<p role="alert">{tr(error)}</p>
	{:else}
		<CanvasDownload {canvas} {name} />
	{/if}
</div>

<style>
	.card-preview {
		display: grid;
		justify-items: center;
		gap: var(--s-3);
		grid-template-columns: minmax(0, 1fr);
	}
	.stage {
		max-width: 100%;
		grid-template-columns: minmax(0, 1fr);
	}
	.stage[hidden] {
		display: none;
	}
</style>
