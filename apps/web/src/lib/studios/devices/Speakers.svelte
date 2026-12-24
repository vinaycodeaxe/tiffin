<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { onDestroy } from 'svelte';
	import { uiLabel } from '@tiffin/core';

	import { sideTone, type Side } from '@tiffin/tools/lib/device-test';
	import { releaseMedia } from '#lib/files.js';
	import Button from '#lib/ui/Button.svelte';
	import type { DeviceList } from './access.svelte.js';
	import Choice from './Choice.svelte';

	let { devices, sink = $bindable() }: { devices: DeviceList; sink: string } = $props();

	const SIDES: { side: Side; label: string }[] = [
		{ side: 'left', label: uiLabel('Left') },
		{ side: 'right', label: uiLabel('Right') },
		{ side: 'both', label: uiLabel('Both') }
	];
	let playing = $state<Side>();
	let error = $state('');
	let player: HTMLAudioElement | undefined;
	let url = '';
	const outputs = $derived(
		typeof HTMLMediaElement !== 'undefined' && 'setSinkId' in HTMLMediaElement.prototype
			? devices.of('audiooutput')
			: []
	);

	function stop() {
		playing = undefined;
		if (player) player.onended = null;
		releaseMedia(player, url);
		player = undefined;
		url = '';
	}

	async function play(side: Side) {
		stop();
		error = '';
		url = URL.createObjectURL(new Blob([sideTone(side)], { type: 'audio/wav' }));
		const sound = (player = new Audio(url));
		sound.onended = stop;
		playing = side;
		try {
			if (sink) await sound.setSinkId(sink);
			await sound.play();
		} catch {
			if (player !== sound) return;
			stop();
			error =
				'Could not play the sound. Check that this tab may play sound, or choose other speakers.';
		}
	}

	onDestroy(stop);
</script>

<svelte:window onpagehide={stop} />

<section class="card panel" aria-labelledby="speaker-title">
	<h2 id="speaker-title">{tr('Speakers')}</h2>
	<p class="hint">{tr('Play two notes on one side at a time. No permission needed.')}</p>
	<div class="sides">
		{#each SIDES as { side, label } (side)}
			<Button full variant={playing === side ? 'primary' : 'secondary'} onclick={() => play(side)}>
				{tr(label)}
			</Button>
		{/each}
	</div>
	<p class="visually-hidden" role="status">
		{#if playing === 'left'}
			{tr('Playing on the left…')}
		{:else if playing === 'right'}
			{tr('Playing on the right…')}
		{:else if playing}
			{tr('Playing on both sides…')}
		{/if}
	</p>
	<Choice label={tr('Speakers')} options={outputs} automatic bind:value={sink} />
	<p class="hint">
		{tr(
			'Wrong side? Swap your headphones or check the balance in your system’s sound settings. Many phones and single Bluetooth speakers mix both sides into one.'
		)}
	</p>
	{#if error}<p role="alert">{tr(error)}</p>{/if}
</section>

<style>
	.sides {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(4.5rem, 1fr));
		gap: var(--s-2);
	}
</style>
