<script lang="ts">
	import { language, tr } from '#lib/i18n/messages.svelte.js';
	import { type TFile, type UiMessage } from '@tiffin/core';

	import { exportImages, MAX_IMAGE_KIB } from '@tiffin/tools/lib/pdf-images';
	import type { ReviewPdf } from '@tiffin/tools/lib/pdf-review';
	import Button from '#lib/ui/Button.svelte';
	import { fileError, previewUrl } from './applicants/pdf';
	import { studioDownloads } from './downloads';
	import PdfIntake from './PdfIntake.svelte';

	let { takeFiles }: { takeFiles: () => TFile[] } = $props();
	const downloads = studioDownloads();
	let documents = $state.raw<ReviewPdf[]>([]);
	let limit = $state(16384);
	let job = $state.raw<AbortController>();
	let result = $state.raw<Awaited<ReturnType<typeof exportImages>>>();
	let error = $state<UiMessage>('');

	function discard() {
		job?.abort();
		job = result = undefined;
		error = '';
		downloads.reset();
	}

	async function extract() {
		const pdf = documents[0];
		if (!pdf) return;
		discard();
		job = new AbortController();
		const { signal } = job;
		try {
			const review = await exportImages(pdf, limit, signal);
			if (!signal.aborted) result = review;
		} catch (e) {
			if (!signal.aborted) error = fileError(e);
		} finally {
			if (!signal.aborted) job = undefined;
		}
	}
</script>

<PdfIntake
	{takeFiles}
	bind:documents
	readOnly
	onreset={() => {
		discard();
		limit = 16384;
	}}
>
	<h2>{tr('Original image objects')}</h2>
	<p>
		{tr(
			'Full embedded images can reveal cropped or hidden content. JPEG files keep their original metadata. Only export images you have permission to use.'
		)}
	</p>
	<p class="muted">
		{tr(
			'Shared images appear once. Page numbers refer to resources, not necessarily visible pictures. Inline images, drawings and page screenshots are not collected. Up to 256 objects, 8 megapixels each, 32 megapixels total.'
		)}
	</p>
	<div class="row">
		<label>
			{tr('Total output limit (KiB)')}
			<input
				class="input"
				type="number"
				min="1"
				max={MAX_IMAGE_KIB}
				bind:value={limit}
				oninput={discard}
			/>
		</label>
		<Button variant="primary" busy={!!job} disabled={!!job} onclick={extract}>
			{tr('Extract images')}
		</Button>
		{#if job}<Button onclick={discard}>{tr('Cancel')}</Button>{/if}
	</div>
	{#if error}<p role="alert">{tr(error)}</p>{/if}
	{#if result}
		<p role="status">
			{tr('{count} of {count2} image objects ready · {bytes} bytes', {
				count: result.files.length,
				count2: result.count,
				bytes: result.bytes.toLocaleString(language.intl)
			})}
		</p>
		{#if !result.files.length}<p>
				{tr('No supported images within this limit. Use PDF to images for page snapshots.')}
			</p>{/if}
		{#if result.warnings.length}
			<section class="skipped" aria-label={tr('Skipped objects')}>
				<h3>{tr('Skipped objects')}</h3>
				<ul>
					{#each result.warnings as warning, i (i)}<li>{tr(warning)}</li>{/each}
				</ul>
			</section>
		{/if}
		<div class="pictures">
			{#each result.files as item (item.id)}
				<figure>
					<figcaption>
						<strong>
							{tr('{width} × {height} px', { width: item.width, height: item.height })}
						</strong>
						{tr('· {size} bytes', { size: item.file.blob.size.toLocaleString(language.intl) })}
						<br />{item.pages.length > 1 ? tr('Pages') : tr('Page')}
						{item.pages.join(', ')}
					</figcaption>
					<img
						{@attach previewUrl(item.file.blob)}
						alt={tr('Image object {id}', { id: item.id })}
						loading="lazy"
					/>
					<Button icon="download" onclick={() => downloads.save(item.file)}>
						{tr('Download {name}', { name: item.file.name })}
					</Button>
				</figure>
			{/each}
		</div>
	{/if}
</PdfIntake>

<style>
	.pictures {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(min(100%, 250px), 1fr));
		gap: var(--s-3);
	}
	figure,
	.skipped {
		background: var(--tile);
		border-radius: var(--r-input);
		padding: var(--s-3);
		margin: 0;
		font-size: var(--fs-14);
	}
	figure {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		align-content: start;
		gap: var(--s-2);
	}
	img {
		width: 100%;
		height: 180px;
		object-fit: contain;
	}
	figure :global(.btn) {
		white-space: normal;
	}
	.skipped ul {
		margin: var(--s-2) 0 0;
		padding-inline-start: var(--s-4);
	}
	label {
		display: grid;
		gap: var(--s-1);
	}
</style>
