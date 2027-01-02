<script lang="ts">
	import { extOf, formatBytes, type TFile } from '@tiffin/core';
	import { tr } from '#lib/i18n/messages.svelte.js';
	import ConfirmButton from '#lib/ui/ConfirmButton.svelte';
	import FileThumb from '#lib/ui/FileThumb.svelte';
	import Icon from '#lib/ui/Icon.svelte';

	interface Props {
		files: TFile[];
		/** Whether clearing them would cost a lot of work. */
		precious: boolean;
		onclear?: () => void;
	}
	/** The files of a run on one line. While it works, nothing here can change or replace them. */
	let { files, precious, onclear }: Props = $props();
	const one = $derived(files.length === 1 ? files[0] : undefined);
	const size = $derived(formatBytes(files.reduce((n, f) => n + f.blob.size, 0)));
</script>

<section class="card" aria-label={tr('Input files')}>
	<div class="files">
		{#if one}
			<FileThumb file={one} size={32} />
			<strong title={one.name} dir="auto">{one.name}</strong>
			<span>{[extOf(one.name).toUpperCase(), size].filter(Boolean).join(' · ')}</span>
		{:else}
			<Icon name="files" size={20} />
			<strong>{tr('{count} files', { count: files.length })}</strong>
			<span><bdi>{size}</bdi></span>
		{/if}
	</div>
	{#if onclear}
		<ConfirmButton
			size="sm"
			icon="trash"
			label={tr('Clear')}
			ask={precious}
			question={tr('What’s done so far would be lost.')}
			confirm={tr('Clear')}
			onconfirm={onclear}
		/>
	{/if}
</section>

<style>
	section {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 4px var(--s-3);
		min-block-size: 56px;
		padding: var(--s-2) var(--s-4);
		color: var(--muted);
		font-size: var(--fs-14);
	}
	/* Where the name would get too short, “Clear” takes a line of its own. */
	.files {
		display: flex;
		flex: 1 1 215px;
		align-items: center;
		gap: var(--s-3);
		min-inline-size: 0;
	}
	/* The name gives way, so that the size stays beside it. */
	strong {
		min-inline-size: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		color: var(--text);
		font-size: var(--fs-16);
		font-weight: 600;
	}
	.files > :global(svg),
	span {
		flex: none;
	}
</style>
