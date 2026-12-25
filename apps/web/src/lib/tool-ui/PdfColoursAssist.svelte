<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { onDestroy } from 'svelte';
	import { parsePageRanges, type UiMessage } from '@tiffin/core';
	import type { PDFDocument } from '@cantoo/pdf-lib';

	import { loadPdf, mayBeSigned } from '@tiffin/tools/lib/pdf';
	import { visiblePage } from '@tiffin/tools/lib/pdf-edit';
	import { printColours, singlePage } from '@tiffin/tools/lib/pdf-print-colours';
	import { closePdfjs, openPdfjs } from '@tiffin/tools/lib/pdfjs';
	import { printOptions } from '@tiffin/tools/pdf/print-colours.run';
	import { bytesOf } from '@tiffin/tools/lib/util';
	import { assetUrl } from '#lib/paths.js';
	import { fileError, pagePreview, previewUrl } from '#lib/studios/applicants/pdf.js';
	import type { AssistProps } from './assist';

	let { files, params }: AssistProps = $props();
	const file = $derived(files[0]);
	const password = $derived(String(params.password ?? ''));

	let source = $state.raw<PDFDocument>();
	let page = $state(1);
	let before = $state.raw<{ image: Blob; dark: number }>();
	let after = $state.raw<{ image: Blob; dark: number }>();
	let same = $state<'' | 'light' | 'unreadable'>('');
	let busy = $state(false);
	let error = $state<UiMessage>('');

	const chosen = $derived.by(() => {
		if (!source) return [];
		try {
			return parsePageRanges(String(params.pages ?? 'all'), source.getPageCount());
		} catch {
			return [];
		}
	});
	const shown = $derived(chosen.includes(page - 1) ? page : (chosen[0] ?? 0) + 1);

	/** The page's shape, so that nothing jumps when its pictures arrive. */
	const shape = $derived.by(() => {
		try {
			return visiblePage(source!.getPage(shown - 1), shown - 1);
		} catch {
			return { width: 4, height: 3 };
		}
	});

	$effect(() => {
		const current = file;
		const key = password;
		let stale = false;
		source = undefined;
		before = after = undefined;
		error = '';
		if (!current) return;
		void (async () => {
			try {
				const doc = await loadPdf(await bytesOf(current), current.name, key || undefined);
				if (stale) return;
				if (mayBeSigned(doc))
					error = 'This PDF may be digitally signed. Use an unsigned copy to change its colours.';
				else source = doc;
			} catch (e) {
				if (!stale) error = fileError(e);
			}
		})();
		return () => {
			stale = true;
		};
	});

	/** A picture of the page, and how much of it is dark on average. */
	async function look(bytes: Uint8Array, signal: AbortSignal) {
		const doc = await openPdfjs(bytes, 'preview.pdf', assetUrl, undefined, { signal });
		try {
			const image = await pagePreview(doc, 1, 900, { signal });
			const bitmap = await createImageBitmap(image);
			const canvas = document.createElement('canvas');
			canvas.width = canvas.height = 64;
			const g = canvas.getContext('2d', { willReadFrequently: true })!;
			g.fillStyle = '#fff';
			g.fillRect(0, 0, 64, 64);
			g.drawImage(bitmap, 0, 0, 64, 64);
			bitmap.close();
			const { data } = g.getImageData(0, 0, 64, 64);
			let light = 0;
			for (let i = 0; i < data.length; i += 4) light += data[i]! + data[i + 1]! + data[i + 2]!;
			canvas.width = canvas.height = 0;
			return { image, dark: Math.round(100 * (1 - light / (64 * 64 * 3 * 255))) };
		} finally {
			await closePdfjs(doc);
		}
	}

	let job: AbortController | undefined;
	$effect(() => {
		const doc = source;
		const index = shown - 1;
		const options = printOptions(params);
		if (!doc || !chosen.length) return;
		const controller = new AbortController();
		job = controller;
		const { signal } = controller;
		const compare = async () => {
			busy = true;
			error = '';
			try {
				const original = await singlePage(doc, index);
				const first = await look(original, signal);
				if (signal.aborted) return;
				before = first;
				const { bytes, report } = await printColours(
					original,
					'preview.pdf',
					{ ...options, pages: 'all', password: undefined },
					{ assetUrl, signal }
				);
				const second = report.changed.length ? await look(bytes, signal) : first;
				if (signal.aborted) return;
				same = report.kept.length ? 'unreadable' : report.changed.length ? '' : 'light';
				after = second;
			} catch (e) {
				if (!signal.aborted) error = fileError(e);
			} finally {
				if (!signal.aborted) busy = false;
			}
		};
		// Wait for a pause in typing.
		const timer = setTimeout(() => void compare(), 200);
		return () => {
			clearTimeout(timer);
			controller.abort();
		};
	});
	onDestroy(() => job?.abort());
</script>

<section class="card assist" aria-label={tr('Before and after')}>
	<header>
		<h2 class="eyebrow">{tr('Before and after')}</h2>
		{#if chosen.length > 1}
			<label class="row">
				{tr('Page')}
				<select class="input" bind:value={() => shown, (value: number) => (page = value)}>
					{#each chosen as index (index)}<option value={index + 1}>{index + 1}</option>{/each}
				</select>
			</label>
		{/if}
	</header>
	{#if error}
		<p role="alert">{tr(error)}</p>
	{:else if source && !chosen.length}
		<p role="status">{tr('No pages match that range. Try “all” or something like 1-3, 5.')}</p>
	{:else}
		<div
			class="pair"
			class:wide={shape.width > shape.height}
			style:--shape="{shape.width} / {shape.height}"
			aria-busy={busy}
		>
			{#each [{ label: tr('Before'), view: before }, { label: tr('After'), view: after }] as { label, view } (label)}
				<figure>
					<figcaption>{label}</figcaption>
					{#if view}
						<img
							{@attach previewUrl(view.image)}
							alt={tr('{label}: page {page}', { label, page: shown })}
						/>
					{:else}<div class="blank"></div>{/if}
				</figure>
			{/each}
		</div>
		<p class="muted small" role="status">
			{#if !before || !after}
				{tr('Preparing the preview…')}
			{:else if same === 'light'}
				{tr(
					'This page is light already, so it stays as it is. Turn off “Only dark pages” to swap it.'
				)}
			{:else if same}
				{tr(
					'This page can’t be read well enough to change its colours, so it stays as it is. Try Repair PDF first.'
				)}
			{:else}
				{tr(
					'Darkness of this page: {before}% before, {after}% after. A rough guide to how much ink it needs.',
					{
						before: before.dark,
						after: after.dark
					}
				)}
			{/if}
		</p>
	{/if}
	{#if files.length > 1}<p class="muted small">
			{tr('Preview of {name}. The other files change in the same way.', { name: file?.name ?? '' })}
		</p>{/if}
</section>

<style>
	.assist {
		padding: var(--s-4);
		display: grid;
		gap: var(--s-3);
	}
	header,
	.row {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: var(--s-2);
	}
	header {
		justify-content: space-between;
	}
	.row select {
		width: auto;
	}
	.pair {
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: var(--s-3);
		transition: opacity var(--t-micro) var(--ease);
	}
	/* Slides side by side would be too small to judge on a phone. */
	@media (width < 640px) {
		.pair.wide {
			grid-template-columns: 1fr;
		}
	}
	.pair[aria-busy='true'] {
		opacity: 0.6;
	}
	figure {
		margin: 0;
		display: grid;
		gap: var(--s-1);
		align-content: start;
		min-width: 0;
	}
	figcaption {
		font-size: var(--fs-12);
		font-weight: 600;
	}
	img,
	.blank {
		width: 100%;
		aspect-ratio: auto var(--shape);
		border: 1px solid var(--line);
		border-radius: 6px;
	}
	.blank {
		background: var(--tile);
	}
	.small {
		font-size: var(--fs-12);
	}
	[role='alert'] {
		color: var(--danger);
	}
</style>
