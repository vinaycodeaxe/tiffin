<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { getContext, onMount, type Snippet } from 'svelte';
	import { formatBytes, type TFile, type UiMessage } from '@tiffin/core';

	import {
		reviewPdf,
		SIGNED_COPY,
		type PdfLimits,
		type ReviewPdf
	} from '@tiffin/tools/lib/pdf-review';
	import Icon from '#lib/ui/Icon.svelte';
	import { fileError } from './applicants/pdf';
	import { EXAMPLE } from './pdf-tools';
	import PdfPicker from './PdfPicker.svelte';

	let {
		takeFiles,
		documents = $bindable(),
		pair = false,
		readOnly = false,
		limits,
		example,
		onreset,
		children
	}: {
		takeFiles: () => TFile[];
		documents: ReviewPdf[];
		pair?: boolean;
		/** What it saves, if anything, isn't a changed PDF. */
		readOnly?: boolean;
		/** Instead of 25 MB and 100 pages. */
		limits?: PdfLimits;
		/** Makes an invented file to try the tool with. */
		example?: () => Promise<TFile>;
		onreset: () => void;
		children: Snippet;
	} = $props();

	let job = $state.raw<AbortController>();
	let error = $state<UiMessage>('');
	const withExample = getContext<(() => boolean) | undefined>(EXAMPLE);
	const missingBacks = $derived(pair && documents.length === 1);
	const signed = $derived(!readOnly && documents.some((d) => d.signed !== false));

	onMount(() => {
		const files = takeFiles();
		if (files.length) void select(files);
		else if (example && withExample?.()) void tryExample();
		return clear;
	});

	function clear() {
		job?.abort();
		job = undefined;
		onreset();
		documents = [];
		error = '';
	}

	async function select(files: TFile[]) {
		if (!files.length || files.length > (pair ? 2 : 1)) {
			if (!pair) clear();
			error = pair
				? 'Choose a front stack and a back stack, one or two PDFs at a time.'
				: 'Choose one PDF at a time.';
			return;
		}
		const previous = missingBacks && files.length === 1 ? documents : [];
		clear();
		job = new AbortController();
		const { signal } = job;
		try {
			const picked = [...previous];
			for (const file of files) picked.push(await reviewPdf(file, signal, limits));
			if (!signal.aborted) documents = picked;
		} catch (e) {
			if (!signal.aborted) {
				documents = previous;
				error = fileError(e);
			}
		} finally {
			if (!signal.aborted) job = undefined;
		}
	}

	async function tryExample() {
		clear();
		job = new AbortController();
		const { signal } = job;
		try {
			const file = await example!();
			if (!signal.aborted) await select([file]);
		} catch (e) {
			if (signal.aborted) return;
			job = undefined;
			error = fileError(e);
		}
	}
</script>

<PdfPicker
	{pair}
	{limits}
	opening={!!job}
	count={documents.length}
	{error}
	onfiles={(files: TFile[]) => void select(files)}
	oncancel={() => {
		clear();
		error = 'Cancelled. No files changed.';
	}}
	onclear={clear}
	onsample={example && tryExample}
>
	{#if documents.length}
		<div class="sources" role="status">
			{#each documents as pdf, i (pdf)}
				{@const count = pdf.doc.getPageCount()}
				<p>
					{#if pair}<strong>{i === 0 ? tr('Fronts') : tr('Backs')}:</strong>{/if}
					<bdi>{pdf.file.name}</bdi> ·
					{tr(count === 1 ? '{count} page · {size}' : '{count} pages · {size}', {
						count,
						size: formatBytes(pdf.file.blob.size)
					})}
				</p>
			{/each}
		</div>
		{#if signed}
			<p class="signed" role="status"><Icon name="info" size={16} /> {tr(SIGNED_COPY)}</p>
		{/if}
		{#if !missingBacks}
			{@render children()}
		{/if}
	{/if}
</PdfPicker>

<style>
	.sources {
		display: grid;
		gap: var(--s-1);
	}
	.signed {
		display: flex;
		align-items: center;
		gap: var(--s-2);
		color: var(--warning);
		font-size: var(--fs-14);
		line-height: var(--lines, 1.4);
	}
	.signed > :global(svg) {
		flex: none;
	}
</style>
