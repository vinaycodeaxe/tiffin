<script lang="ts">
	import { ToolError, type TFile, type UiMessage } from '@tiffin/core';
	import type { PDFDocumentProxy } from '@tiffin/tools/lib/pdfjs';
	import { pageText } from '@tiffin/tools/pdf/to-text.run';
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { fileError, openDocument, pagePreview, previewUrl } from '#lib/studios/applicants/pdf.js';
	import CopyButton from '#lib/ui/CopyButton.svelte';

	let {
		file,
		inputs,
		checked = $bindable(false)
	}: { file: TFile; inputs: TFile[]; checked: boolean } = $props();
	let pdf = $state.raw<PDFDocumentProxy>();
	let pages = $state.raw<string[]>([]);
	let error = $state<UiMessage>('');
	let index = $state(0);
	let query = $state('');
	const term = $derived(query.trim().toLowerCase());
	const matches = $derived(pages.map((text) => text.toLowerCase().includes(term)));
	const found = $derived(pages.filter(Boolean).length);
	const page = $derived(matches[index] ? index + 1 : 0);

	async function check(output: TFile, signal: AbortSignal) {
		try {
			const { doc } = await openDocument(output, signal);
			const text: string[] = [];
			let total = 0;
			for (let n = 1; n <= doc.numPages; n++) {
				signal.throwIfAborted();
				const { lines } = await pageText(doc, n);
				const content = lines.join('\n').trim();
				total += content.length;
				if (total > 1_000_000)
					throw new ToolError('Text layer exceeds one million characters. Choose fewer pages.');
				text.push(content);
			}
			signal.throwIfAborted();
			pdf = doc;
			pages = text;
			checked = text.length === inputs.length && text.every(Boolean);
		} catch (e) {
			if (!signal.aborted) error = fileError(e);
		}
	}

	$effect(() => {
		const controller = new AbortController();
		void check(file, controller.signal);
		return () => controller.abort();
	});

	let image = $state.raw<Blob>();
	let previewError = $state<UiMessage>('');
	$effect(() => {
		if (!pdf || !page) return;
		const controller = new AbortController();
		const { signal } = controller;
		image = undefined;
		previewError = '';
		void pagePreview(pdf, page, 900, { signal, staticOnly: true }).then(
			(blob) => {
				if (!signal.aborted) image = blob;
			},
			(e: unknown) => {
				if (!signal.aborted) previewError = fileError(e);
			}
		);
		return () => controller.abort();
	});
</script>

<section aria-label={tr('Review PDF')}>
	{#if error}
		<p role="alert">{tr('Preview unavailable. {error}', { error: tr(error) })}</p>
	{:else if !pdf}
		<p role="status">{tr('Working…')}</p>
	{:else}
		<strong role="status" class:warn={!checked}>
			{tr('Pages with text: {found}/{total}', { found, total: pages.length })}
		</strong>
		<div class="row">
			<label>
				{tr('Find in text')}
				<input
					type="search"
					class="input"
					autocomplete="off"
					spellcheck="false"
					maxlength="256"
					value={query}
					oninput={(e) => {
						query = e.currentTarget.value;
						index = Math.max(0, matches.indexOf(true));
					}}
				/>
			</label>
			{#if page}
				<label>
					{tr('Go to page')}
					<select class="input" bind:value={index}>
						{#each pages as text, i (i)}
							{#if matches[i]}
								<option value={i}>
									{tr('Page {index}: {name}', { index: i + 1, name: inputs[i]?.name ?? '' })}
									{text ? '' : tr('· Review')}
								</option>
							{/if}
						{/each}
					</select>
				</label>
			{/if}
		</div>
		{#if !page}
			<p role="status">{tr('No matches')}</p>
		{:else}
			<div class="comparison">
				{#if previewError}
					<p role="alert">{tr(previewError)}</p>
				{:else if image}
					<img {@attach previewUrl(image)} alt={tr('PDF page {page}', { page })} />
				{:else}
					<p role="status">{tr('Rendering page…')}</p>
				{/if}
				{#if pages[index]}
					<pre dir="ltr" aria-label={tr('Extracted text · Page {index}', { index: page })}>{pages[
							index
						]}</pre>
				{:else}
					<p class="warn" role="status">{tr('No selectable text on this page.')}</p>
				{/if}
			</div>
		{/if}
		{#if found}
			<CopyButton text={() => pages.join('\n\n')} label={tr('Copy all text')} />
		{/if}
	{/if}
</section>

<style>
	section {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: var(--s-3);
		font-size: var(--fs-14);
		overflow-wrap: anywhere;
	}
	.row,
	.comparison {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(min(100%, 180px), 1fr));
		gap: var(--s-3);
	}
	label {
		min-width: 0;
	}
	img {
		width: 100%;
		max-height: 390px;
		object-fit: contain;
		border: 1px solid var(--line);
	}
	pre {
		background: var(--tile);
		border-radius: 12px;
		padding: var(--s-3);
		margin: 0;
		max-height: 390px;
		overflow: auto;
		white-space: pre-wrap;
	}
	.warn {
		color: var(--warning);
	}
</style>
