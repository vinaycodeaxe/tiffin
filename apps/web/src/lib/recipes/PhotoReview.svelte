<script lang="ts">
	import { onMount } from 'svelte';
	import { formatBytes, type TFile } from '@tiffin/core';
	import { kbReview } from '@tiffin/tools/lib/byte-limits';
	import { language, tr } from '#lib/i18n/messages.svelte.js';
	import { isPreviewableImage } from '#lib/files.js';
	import { previewUrl } from '#lib/studios/applicants/pdf.js';
	import Button from '#lib/ui/Button.svelte';
	import CompareSlider from '#lib/ui/CompareSlider.svelte';
	import FileThumb from '#lib/ui/FileThumb.svelte';
	import type { PhotoPack } from './photo-pack.js';

	let {
		inputs,
		photos,
		total,
		onsave,
		pack
	}: {
		inputs: TFile[];
		photos: PhotoPack;
		total: number;
		onsave: (file: TFile) => void;
		pack?: () => void;
	} = $props();
	let panel: HTMLElement;
	let index = $state(0);
	const { entries, limit, sizes, warnings } = $derived(photos);
	const before = $derived(inputs[index]!);
	const after = $derived(entries[index]!);

	onMount(() => {
		panel.focus({ preventScroll: true });
		panel.scrollIntoView({ block: 'start', behavior: 'instant' });
	});
</script>

<section class="card" aria-label={tr('Files in ZIP')} tabindex="-1" data-task bind:this={panel}>
	<h2>{tr('Review before saving')}</h2>
	<p role="status" class:warn={warnings || entries.length !== total}>
		{tr('ZIP: {count} of {total} photos · {review} size warnings', {
			count: entries.length,
			total,
			review: warnings
		})}
	</p>
	<ul>
		{#each entries as file, i (file.name)}
			<li class:selected={index === i}>
				<button type="button" aria-pressed={index === i} onclick={() => (index = i)}>
					<FileThumb {file} size={60} />
					<span>
						<bdi>{inputs[i]!.name}</bdi> · {formatBytes(inputs[i]!.blob.size)}
						<strong>{tr('Preview')} <bdi>{file.name}</bdi></strong>
						<span class:warn={sizes[i] !== 'pass'}>
							{tr('{size} bytes · {value}{max} KB — {value2}', {
								size: file.blob.size.toLocaleString(language.current),
								value: tr('Max') + ' ',
								max: limit,
								value2:
									sizes[i] === 'pass'
										? tr('Meets size limit')
										: sizes[i] === 'review'
											? tr(kbReview)
											: tr('Size target missed')
							})}
						</span>
					</span>
				</button>
				<Button
					icon="download"
					size="sm"
					aria-label={tr('Download {name}', { name: file.name })}
					onclick={() => onsave(file)}
				>
					{tr('Download')}
				</Button>
			</li>
		{/each}
	</ul>
	<strong>{tr('Photo preview')} · <bdi>{after.name}</bdi></strong>
	{#if isPreviewableImage(before.type)}
		<CompareSlider {before} {after} />
	{:else}
		<img {@attach previewUrl(after.blob)} alt={after.name} />
	{/if}
	{#if pack}
		<Button variant="primary" icon="download" onclick={pack}>{tr('Download ZIP')}</Button>
	{/if}
</section>

<style>
	section {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: var(--s-3);
		padding: var(--s-4);
		overflow-wrap: anywhere;
		font-size: var(--fs-14);
	}
	h2 {
		font-size: var(--fs-20);
	}
	ul {
		margin: 0;
		padding: 0;
		list-style: none;
		display: grid;
		gap: var(--s-2);
		max-height: 22rem;
		overflow: auto;
	}
	li {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--s-2);
		background: var(--tile);
		border: 1px solid var(--line);
		border-radius: 12px;
		padding: var(--s-2);
	}
	.selected {
		border-color: var(--accent);
	}
	button {
		flex: 1 1 200px;
		min-width: 0;
		display: flex;
		align-items: center;
		gap: var(--s-2);
		background: none;
		border: none;
		padding: 4px;
		color: inherit;
		text-align: start;
		cursor: pointer;
	}
	strong {
		display: block;
	}
	.warn {
		color: var(--warning);
	}
	img {
		max-width: 100%;
		max-height: 400px;
		justify-self: center;
	}
</style>
