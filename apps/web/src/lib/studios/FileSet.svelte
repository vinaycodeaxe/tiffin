<script lang="ts">
	import { onMount, type Snippet } from 'svelte';
	import type { TFile } from '@tiffin/core';
	import { SET_LIMIT, type SelectedFile } from '@tiffin/tools/lib/file-set';
	import Button from '#lib/ui/Button.svelte';
	import DropZone from '#lib/ui/DropZone.svelte';
	import { picked, readSelection } from './file-selection';

	let {
		takeFiles,
		limit = SET_LIMIT,
		onreset,
		children
	}: {
		takeFiles: () => TFile[];
		limit?: number;
		onreset?: (clear: boolean) => void;
		children: Snippet<[files: SelectedFile[], incomplete: boolean]>;
	} = $props();
	let files = $state.raw<SelectedFile[]>([]);
	let skipped = $state.raw<string[]>([]);
	let folder = $state<HTMLInputElement>();
	let job = $state.raw<AbortController>();
	let status = $state('');
	let handoff = $state(false);
	const flat = $derived(files.filter((f) => !f.path.includes('/')).length);
	const supportsFolders = 'webkitdirectory' in HTMLInputElement.prototype;

	onMount(() => {
		const batch = takeFiles();
		if (batch.length) {
			handoff = true;
			void add(batch);
		}
		return clear;
	});

	function clear() {
		onreset?.(true);
		job?.abort();
		job = undefined;
		files = [];
		skipped = [];
		handoff = false;
		status = '';
	}

	async function add(input: TFile[] | DataTransfer) {
		onreset?.(false);
		job?.abort();
		job = new AbortController();
		const { signal } = job;
		status = 'Reading selection…';
		try {
			const batch = await readSelection(input, limit - files.length, signal, (n) => {
				status = `Reading selection · ${n} files…`;
			});
			if (signal.aborted) return;
			if (!batch.files.length && !batch.skipped.length) {
				batch.skipped.push('No files were returned. The folder may be empty or inaccessible.');
			}
			files = [...files, ...batch.files];
			skipped = [...skipped, ...batch.skipped];
			status = '';
		} catch {
			if (!signal.aborted)
				skipped = [...skipped, 'Could not read this selection. Try choosing files instead.'];
		} finally {
			if (!signal.aborted) job = undefined;
		}
	}
</script>

<section class="card selection" aria-label="Local files">
	<DropZone
		title="Drop files or a folder"
		paste
		onfiles={(batch: File[]) => add(batch.map(picked))}
		ontransfer={add}
	>
		{#snippet children(choose)}
			<div class="row picker">
				<div class="grow">
					<h2>Drop files or a folder</h2>
					<p class="muted">
						Or paste files · Up to {limit.toLocaleString('en')} files · Not saved to the shelf
					</p>
				</div>
				<Button
					variant="primary"
					icon="files"
					onclick={choose}
					disabled={!!job || files.length >= limit}
				>
					{files.length ? 'Add files' : 'Choose files'}
				</Button>
				{#if supportsFolders}
					<Button
						icon="folder-open"
						onclick={() => folder?.click()}
						disabled={!!job || files.length >= limit}
					>
						{files.length ? 'Add folder' : 'Choose folder'}
					</Button>
				{:else}
					<p class="muted">Folder picking is unavailable here. Choose multiple files instead.</p>
				{/if}
			</div>
		{/snippet}
	</DropZone>
	{#if supportsFolders}
		<input
			bind:this={folder}
			hidden
			type="file"
			webkitdirectory
			multiple
			onchange={(e) => {
				void add([...(e.currentTarget.files ?? [])].map(picked));
				e.currentTarget.value = '';
			}}
		/>
	{/if}
	<div class="row">
		<p class="grow muted" role="status">
			{status ||
				(files.length || skipped.length
					? `${files.length} file${files.length === 1 ? '' : 's'} included · ${skipped.length ? `${skipped.length} selection ${skipped.length === 1 ? 'issue' : 'issues'}` : 'No reported skips'}`
					: 'Only entries your browser returns are included, even hidden files. Empty folders are not counted.')}
		</p>
		{#if job}
			<Button
				onclick={() => {
					job?.abort();
					job = undefined;
					status = 'Cancelled. No new files added.';
				}}
			>
				Cancel
			</Button>
		{/if}
		{#if files.length || skipped.length || status}
			<Button icon="x" onclick={clear}>Clear</Button>
		{/if}
	</div>
	{#if skipped.length}
		<div role="alert">
			<strong>Incomplete selection. Only the included files are shown.</strong>
			<!-- svelte-ignore a11y_no_noninteractive_tabindex (keyboard scrolling for long lists) -->
			<ul tabindex="0" aria-label="Skipped entries and read errors">
				{#each skipped as reason, i (i)}<li>{reason}</li>{/each}
			</ul>
		</div>
	{/if}
	{#if flat || handoff}
		<p class="muted">
			{#if flat}Folder paths unavailable for {flat} file{flat === 1 ? '' : 's'}.{/if}
			{#if handoff}Home and other tools can omit folder entries.{/if}
			Choose a folder here for a breakdown by path.
		</p>
	{/if}
	{#if files.length && !job}
		{#key files}
			{@render children(files, !!skipped.length)}
		{/key}
	{/if}
</section>

<style>
	.selection {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: var(--s-4);
		padding: clamp(12px, 3vw, 28px);
		overflow-wrap: anywhere;
	}
	.picker {
		padding: var(--s-4);
	}
	.grow {
		flex: 1 1 240px;
	}
	.selection :global(.row) {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: var(--s-2);
	}
	.selection :global(h2) {
		font-size: var(--fs-20);
	}
	.selection :global(.muted) {
		font-size: var(--fs-14);
	}
	.selection :global([role='alert']) {
		color: var(--danger);
	}
	ul {
		max-height: 12rem;
		overflow: auto;
		margin: var(--s-2) 0 0;
		padding-left: var(--s-5);
	}
</style>
