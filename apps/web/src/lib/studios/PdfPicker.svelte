<script lang="ts">
	import type { Snippet } from 'svelte';
	import type { TFile, UiMessage } from '@tiffin/core';
	import type { PdfLimits } from '@tiffin/tools/lib/pdf-review';
	import { language, tr } from '#lib/i18n/messages.svelte.js';
	import Button from '#lib/ui/Button.svelte';
	import DropZone from '#lib/ui/DropZone.svelte';
	import { picked } from './file-selection';

	/** Where the PDF tools take their file. Before there is one, it's all they show. */
	interface Props {
		/** For the front and back of a stack: one or two PDFs. */
		pair?: boolean;
		/** Instead of 25 MB and 100 pages. */
		limits?: PdfLimits;
		opening: boolean;
		/** How many are open. */
		count?: number;
		error: UiMessage;
		onfiles: (files: TFile[]) => void;
		oncancel: () => void;
		onclear?: () => void;
		onsample?: () => void;
		/** Where the keyboard goes when this goes away. */
		next?: () => HTMLElement | null | undefined;
		children?: Snippet;
	}
	let {
		pair = false,
		limits,
		opening,
		count = 0,
		error,
		onfiles,
		oncancel,
		onclear,
		onsample,
		next,
		children
	}: Props = $props();
	const started = $derived(opening || count > 0);
	const missingBacks = $derived(pair && count === 1);
	const take = (files: File[]) => onfiles(files.map(picked));
</script>

{#snippet row(choose: () => void)}
	<div class="row picker">
		{#if opening}
			<span class="prompt" role="status">{tr('Opening PDF…')}</span>
			<Button onclick={oncancel}>{tr('Cancel')}</Button>
		{:else}
			{#if missingBacks}<h2 class="prompt">{tr('Add the back stack')}</h2>{/if}
			<Button variant={missingBacks ? 'primary' : 'secondary'} icon="folder-open" onclick={choose}>
				{pair ? (missingBacks ? tr('Choose backs') : tr('New stacks')) : tr('Replace PDF')}
			</Button>
			<Button icon="x" variant="ghost" onclick={onclear}>{tr('Clear')}</Button>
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
		onfiles={take}
		ontransfer={(data: DataTransfer) => take([...data.files])}
		{onsample}
		{next}
	/>
	{#if error}<p role="alert">{tr(error)}</p>{/if}
	{@render children?.()}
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
