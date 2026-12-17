<script lang="ts">
	import { onMount, type Snippet } from 'svelte';
	import { formatBytes, type TFile } from '@tiffin/core';
	import { reviewPdf, type ReviewPdf } from '@tiffin/tools/lib/pdf-review';
	import { link } from '#lib/paths.js';
	import Button from '#lib/ui/Button.svelte';
	import DropZone from '#lib/ui/DropZone.svelte';
	import { fileError } from './applicants/pdf';
	import { picked } from './file-selection';

	let {
		takeFiles,
		documents = $bindable(),
		pair = false,
		readOnly = false,
		onreset,
		children
	}: {
		takeFiles: () => TFile[];
		documents: ReviewPdf[];
		pair?: boolean;
		readOnly?: boolean;
		onreset: () => void;
		children: Snippet;
	} = $props();

	let job = $state.raw<AbortController>();
	let error = $state('');
	const missingBacks = $derived(pair && documents.length === 1);
	const checkOnly = $derived(!readOnly && documents.some((d) => d.signed !== false));

	onMount(() => {
		const files = takeFiles();
		if (files.length) void select(files);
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
			for (const file of files) picked.push(await reviewPdf(file, signal));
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

	function onfiles(files: File[]) {
		void select(files.map(picked));
	}
</script>

<section class="card workspace" aria-label="PDF workspace">
	<DropZone
		title={pair ? 'Select scan stacks' : 'Select a PDF'}
		accept={['application/pdf']}
		multiple={pair}
		paste
		{onfiles}
		ontransfer={(data: DataTransfer) => onfiles([...data.files])}
	>
		{#snippet children(choose)}
			<div class="row picker">
				<div class="prompt">
					<h2>
						{pair
							? missingBacks
								? 'Add the back stack'
								: 'Fronts first, then backs'
							: 'Drop or paste a PDF'}
					</h2>
					<p class="muted">Up to 25 MB and 100 pages per PDF · Not saved to the shelf</p>
				</div>
				{#if job}
					<span role="status">Opening PDF…</span>
					<Button
						onclick={() => {
							clear();
							error = 'Cancelled. No files changed.';
						}}
					>
						Cancel
					</Button>
				{:else}
					<Button
						variant={documents.length && !missingBacks ? 'secondary' : 'primary'}
						icon="folder-open"
						onclick={choose}
					>
						{pair
							? missingBacks
								? 'Choose backs'
								: documents.length
									? 'New stacks'
									: 'Choose PDFs'
							: documents.length
								? 'Replace PDF'
								: 'Choose PDF'}
					</Button>
					{#if documents.length || error}<Button icon="x" variant="ghost" onclick={clear}>
							Clear
						</Button>{/if}
				{/if}
			</div>
		{/snippet}
	</DropZone>
	{#if error}<p role="alert">{error}</p>{/if}
	{#if documents.length}
		<div class="sources" role="status">
			{#each documents as pdf, i (pdf)}
				{@const count = pdf.doc.getPageCount()}
				<p>
					{#if pair}<strong>{i === 0 ? 'Fronts' : 'Backs'}:</strong>{/if}
					<bdi>{pdf.file.name}</bdi> · {count}
					{count === 1 ? 'page' : 'pages'} · {formatBytes(pdf.file.blob.size)}
				</p>
			{/each}
		</div>
		{#if checkOnly}
			<p role="alert">
				{documents.some((d) => d.signed)
					? 'This PDF may be digitally signed.'
					: 'Digital signature status unavailable.'}
				Check only. Rewriting can invalidate a signature. Choose an unsigned copy or open the original
				in
				<a href={link('/tools/pdf-inspector')}>PDF inspector</a>.
			</p>
		{:else if !missingBacks}
			{@render children()}
		{/if}
	{/if}
</section>

<style>
	.workspace {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: var(--s-4);
		padding: clamp(12px, 3vw, 28px);
		overflow-wrap: anywhere;
	}
	.prompt {
		flex: 1 1 220px;
	}
	.picker {
		padding: var(--s-4);
	}
	.sources {
		display: grid;
		gap: var(--s-1);
	}
	.workspace :global(.row) {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: var(--s-2);
	}
	.workspace :global(h2) {
		font-size: var(--fs-20);
	}
	.workspace :global(.muted) {
		font-size: var(--fs-14);
	}
	.workspace :global([role='alert']) {
		color: var(--danger);
	}
	.workspace :global(select.input) {
		width: auto;
		max-width: 100%;
	}
</style>
