<script lang="ts">
	import { phrase, uiLabel, type UiMessage, type TFile } from '@tiffin/core';

	import { tr } from '#lib/i18n/messages.svelte.js';
	import { onMount, type Snippet } from 'svelte';

	import type { SelectedFile } from '@tiffin/tools/lib/file-set';
	import { focusFile } from '#lib/focus.js';
	import Button from '#lib/ui/Button.svelte';
	import DropZone from '#lib/ui/DropZone.svelte';
	import { picked, readSelection } from './file-selection';

	let {
		takeFiles,
		limit,
		least = 1,
		onreset,
		children
	}: {
		takeFiles: () => TFile[];
		limit: number;
		/** How many files the tool needs. Until then, adding more is the main step. */
		least?: number;
		onreset?: (clear: boolean) => void;
		children: Snippet<[files: SelectedFile[], incomplete: boolean]>;
	} = $props();
	let files = $state.raw<SelectedFile[]>([]);
	let skipped = $state.raw<UiMessage[]>([]);
	let folder = $state<HTMLInputElement>();
	let job = $state.raw<AbortController>();
	let status = $state<UiMessage>('');
	let handoff = $state(false);
	const started = $derived(!!job || !!files.length);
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
				status = phrase('Reading selection · {count} files…', { count: n });
			});
			if (signal.aborted) return;
			if (!batch.files.length && !batch.skipped.length) {
				batch.skipped.push(
					uiLabel('No files were returned. The folder may be empty or inaccessible.')
				);
			}
			files = [...files, ...batch.files];
			skipped = [...skipped, ...batch.skipped];
			status = '';
		} catch {
			if (!signal.aborted)
				skipped = [
					...skipped,
					uiLabel('Could not read this selection. Try choosing files instead.')
				];
		} finally {
			if (!signal.aborted) job = undefined;
		}
	}
</script>

{#snippet folders()}
	{#if supportsFolders}
		<Button
			size={started ? 'md' : 'lg'}
			icon="folder-open"
			onclick={() => folder?.click()}
			disabled={!!job || files.length >= limit}
		>
			{files.length ? tr('Add folder') : tr('Choose folder')}
		</Button>
	{:else}
		<p class="muted">
			{tr('Folder picking is unavailable here. Choose multiple files instead.')}
		</p>
	{/if}
{/snippet}

{#snippet row(choose: () => void)}
	<div class="row picker">
		<Button
			icon="files"
			variant={files.length && files.length < least ? 'primary' : 'secondary'}
			onclick={choose}
			disabled={!!job || files.length >= limit}
		>
			{files.length ? tr('Add files') : tr('Choose files')}
		</Button>
		{@render folders()}
	</div>
{/snippet}

<section class="card selection" aria-label={tr('Local files')}>
	<DropZone
		variant={started ? 'compact' : 'hero'}
		title={tr('Add files or a folder')}
		hint={`${tr('Up to {count} files', { count: limit.toLocaleString('en') })} · ${tr('Not saved to shelf')}`}
		paste
		children={started ? row : undefined}
		alternate={folders}
		onfiles={(batch: File[]) => add(batch.map(picked))}
		ontransfer={add}
	/>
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
			{tr(status) ||
				(files.length || skipped.length
					? tr(
							files.length === 1
								? '{count} file included · {value2}'
								: '{count} files included · {value2}',
							{
								count: files.length,
								value2: skipped.length
									? tr('{count} selection {value}', {
											count: skipped.length,
											value: skipped.length === 1 ? tr('issue') : tr('issues')
										})
									: tr('No reported skips')
							}
						)
					: tr(
							'Only entries your browser returns are included, even hidden files. Empty folders are not counted.'
						))}
		</p>
		{#if job}
			<Button
				onclick={() => {
					job?.abort();
					job = undefined;
					status = 'Cancelled. No new files added.';
				}}
			>
				{tr('Cancel')}
			</Button>
		{/if}
		{#if files.length || skipped.length || status}
			<Button
				icon="x"
				onclick={() => {
					clear();
					void focusFile();
				}}
			>
				{tr('Clear')}
			</Button>
		{/if}
	</div>
	{#if skipped.length}
		<div role="alert">
			<strong>{tr('Incomplete selection. Only the included files are shown.')}</strong>
			<!-- svelte-ignore a11y_no_noninteractive_tabindex (keyboard scrolling for long lists) -->
			<ul tabindex="0" aria-label={tr('Skipped entries and read errors')}>
				{#each skipped as reason, i (i)}<li>{tr(reason)}</li>{/each}
			</ul>
		</div>
	{/if}
	{#if flat || handoff}
		<p class="muted">
			{#if flat}{tr(
					flat === 1
						? 'Folder paths unavailable for {flat} file.'
						: 'Folder paths unavailable for {flat} files.',
					{ flat }
				)}{/if}
			{#if handoff}{tr('Home and other tools can omit folder entries.')}{/if}
			{tr('Choose a folder here for a breakdown by path.')}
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
		padding: var(--s-3);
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
		padding-inline-start: var(--s-5);
	}
</style>
