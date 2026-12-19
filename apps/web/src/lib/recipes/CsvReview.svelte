<script lang="ts">
	import type { TFile, UiMessage } from '@tiffin/core';
	import { tr } from '#lib/i18n/messages.svelte.js';

	let { inputs, outputs, checks }: { inputs: TFile[]; outputs: TFile[]; checks: UiMessage[][] } =
		$props();
	let index = $state(0);

	async function excerpt(file: TFile) {
		const limit = 2048;
		return (await file.blob.slice(0, limit).text()) + (file.blob.size > limit ? '…' : '');
	}
</script>

{#snippet preview(file: TFile)}
	{#await excerpt(file) then text}
		<pre dir="ltr">{text}</pre>
	{:catch}
		<p role="alert">{tr("Couldn't read the files")}</p>
	{/await}
{/snippet}

<section aria-label={tr('Review output')}>
	{#if inputs.length > 1}
		<select class="input" aria-label={tr('Input files')} bind:value={index}>
			{#each inputs as file, i (i)}
				<option value={i}>{i + 1} · {file.name}</option>
			{/each}
		</select>
	{/if}
	<strong>{tr('Input')} · <bdi>{inputs[index]!.name}</bdi></strong>
	{@render preview(inputs[index]!)}
	<strong>{tr('Output')} · <bdi>{outputs[index]!.name}</bdi></strong>
	<ul>
		{#each checks[index] ?? [] as message, i (i)}
			<li>{tr(message)}</li>
		{/each}
	</ul>
	<p class="muted">{tr('JSON syntax checked, not your import schema.')}</p>
	{#if outputs.length > 1 || outputs[index]!.blob.size >= 400_000}
		{@render preview(outputs[index]!)}
	{/if}
</section>

<style>
	section {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: var(--s-2);
		font-size: var(--fs-14);
		overflow-wrap: anywhere;
	}
	pre {
		padding: var(--s-3);
		border-radius: 12px;
		background: var(--tile);
		white-space: pre-wrap;
		font-size: var(--fs-12);
		margin: 0;
		max-height: 10rem;
		overflow: auto;
	}
	ul {
		margin: 0;
		padding-inline-start: 1.25em;
	}
</style>
