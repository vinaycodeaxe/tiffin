<script lang="ts">
	import { language, tr } from '#lib/i18n/messages.svelte.js';
	import { onMount, type Snippet } from 'svelte';
	import { formatBytes, type TFile, type UiMessage } from '@tiffin/core';

	import { reviewPdf, type PdfLimits, type ReviewPdf } from '@tiffin/tools/lib/pdf-review';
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
		limits,
		example,
		onreset,
		children
	}: {
		takeFiles: () => TFile[];
		documents: ReviewPdf[];
		pair?: boolean;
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
	const started = $derived(!!job || !!documents.length);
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

	function onfiles(files: File[]) {
		void select(files.map(picked));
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

{#snippet row(choose: () => void)}
	<div class="row picker">
		{#if job}
			<span class="prompt" role="status">{tr('Opening PDF…')}</span>
			<Button
				onclick={() => {
					clear();
					error = 'Cancelled. No files changed.';
				}}
			>
				{tr('Cancel')}
			</Button>
		{:else}
			{#if missingBacks}<h2 class="prompt">{tr('Add the back stack')}</h2>{/if}
			<Button variant={missingBacks ? 'primary' : 'secondary'} icon="folder-open" onclick={choose}>
				{pair ? (missingBacks ? tr('Choose backs') : tr('New stacks')) : tr('Replace PDF')}
			</Button>
			<Button icon="x" variant="ghost" onclick={clear}>{tr('Clear')}</Button>
		{/if}
	</div>
{/snippet}

<section class="card workspace" aria-label={tr('PDF workspace')}>
	<DropZone
		variant={started ? 'compact' : 'hero'}
		title={pair ? tr('Fronts first, then backs') : tr('Add a PDF')}
		hint={limits
			? tr('Up to {megabytes} MB and {pages} pages · Not saved to the shelf', {
					megabytes: limits.megabytes,
					pages: limits.pages.toLocaleString(language.current)
				})
			: tr('Up to 25 MB and 100 pages per PDF · Not saved to the shelf')}
		action={pair ? tr('Choose PDFs') : tr('Choose PDF')}
		accept={['application/pdf']}
		multiple={pair}
		paste
		children={started ? row : undefined}
		{onfiles}
		ontransfer={(data: DataTransfer) => onfiles([...data.files])}
		onsample={example && tryExample}
	/>
	{#if error}<p role="alert">{tr(error)}</p>{/if}
	{#if documents.length}
		<div class="sources" role="status">
			{#each documents as pdf, i (pdf)}
				{@const count = pdf.doc.getPageCount()}
				<p>
					{#if pair}<strong>{i === 0 ? tr('Fronts') : tr('Backs')}:</strong>{/if}
					<bdi>{pdf.file.name}</bdi> · {count}
					{count === 1 ? tr('page') : tr('pages')} · {formatBytes(pdf.file.blob.size)}
				</p>
			{/each}
		</div>
		{#if checkOnly}
			<p role="alert">
				{tr(
					'{value} Check only. Rewriting can invalidate a signature. Choose an unsigned copy or open the original in',
					{
						value: documents.some((d) => d.signed)
							? tr('This PDF may be digitally signed.')
							: tr('Digital signature status unavailable.')
					}
				)}
				<a href={link('/tools/pdf-inspector')}>{tr('PDF inspector')}</a>.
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
		padding: var(--s-3);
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
