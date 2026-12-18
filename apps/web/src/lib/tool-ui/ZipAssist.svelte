<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { formatBytes, type UiMessage } from '@tiffin/core';

	import { parseSelection, selectionParam } from '@tiffin/tools/lib/archive-tree';
	import { listZip, zipSystemFile, type ListedZipFile } from '@tiffin/tools/lib/zip';
	import { fileError } from '#lib/files.js';
	import Button from '#lib/ui/Button.svelte';
	import type { AssistProps } from './assist';

	let { files, params, onparams }: AssistProps = $props();
	const file = $derived(files.length === 1 ? files[0] : undefined);
	let entries = $state.raw<ListedZipFile[]>();
	let error = $state<UiMessage>('');
	let offset = $state(0);
	const limit = 100;
	const visible = $derived(
		entries?.filter((e) => !params.skipHidden || !zipSystemFile(e.path)) ?? []
	);
	const selected = $derived(
		new Set(parseSelection(String(params.only ?? ''))?.paths ?? visible.map((e) => e.path))
	);
	const chosen = $derived(visible.filter((e) => selected.has(e.path)));
	const bytes = $derived(chosen.reduce((n, e) => n + e.size, 0));
	const start = $derived(offset < visible.length ? offset : 0);

	$effect(() => {
		entries = undefined;
		error = '';
		offset = 0;
		if (!file) return;
		const controller = new AbortController();
		const { signal } = controller;
		void listZip(file, signal).then(
			(items) => {
				if (!signal.aborted) entries = items;
			},
			(e: unknown) => {
				if (!signal.aborted) error = fileError(e);
			}
		);
		return () => controller.abort();
	});

	function select(paths: string[]) {
		if (!file) return;
		onparams({
			...params,
			only: paths.length === visible.length ? '' : selectionParam({ name: file.name, paths })
		});
	}

	function toggle(path: string, checked: boolean) {
		select(
			visible.filter((e) => (e.path === path ? checked : selected.has(e.path))).map((e) => e.path)
		);
	}
</script>

<section class="card list" aria-label={tr('ZIP contents')}>
	<h2 class="eyebrow">{tr('ZIP contents')}</h2>
	{#if !file}
		<p>{tr('Batch mode extracts all eligible files. Open one ZIP to choose individual paths.')}</p>
	{:else if error}
		<p role="alert">{tr(error)}</p>
	{:else if !entries}
		<p role="status">{tr('Listing files…')}</p>
	{:else}
		<p role="status">
			{tr('{count} of {count2} files selected · {bytes} expanded', {
				count: chosen.length,
				count2: visible.length,
				bytes: formatBytes(bytes)
			})}
			{#if entries.length > visible.length}
				{tr('· {value} system files hidden', { value: entries.length - visible.length })}{/if}
		</p>
		{#if visible.length}
			<div class="actions">
				<Button size="sm" onclick={() => select(visible.map((e) => e.path))}>
					{tr('Select all')}
				</Button>
				<Button size="sm" onclick={() => select([])}>{tr('Select none')}</Button>
			</div>
			<ul aria-label={tr('Files in ZIP')}>
				{#each visible.slice(start, start + limit) as entry (entry.path)}
					<li>
						<label>
							<input
								type="checkbox"
								checked={selected.has(entry.path)}
								aria-label={entry.path}
								onchange={(e) => toggle(entry.path, e.currentTarget.checked)}
							/>
							<bdi>{entry.path}</bdi>
							<span class="muted">
								{formatBytes(entry.size)}{entry.encrypted ? ' ' + tr('· protected') : ''}
							</span>
						</label>
					</li>
				{/each}
			</ul>
			{#if visible.length > limit}
				<div class="actions">
					<Button size="sm" disabled={!start} onclick={() => (offset = start - limit)}>
						{tr('Previous')}
					</Button>
					<span>{start + 1}–{Math.min(start + limit, visible.length)}</span>
					<Button
						size="sm"
						disabled={start + limit >= visible.length}
						onclick={() => (offset = start + limit)}
					>
						{tr('Next')}
					</Button>
				</div>
			{/if}
			{#if !chosen.length}<p>{tr('Tick at least one file before extracting.')}</p>{/if}
			<p class="muted">
				{tr(
					'Names and sizes only. Selected files are checked when extracted. The selection is not saved in recipes.'
				)}
			</p>
		{:else}
			<p>{tr('No files are listed. Check the system files option or choose another ZIP.')}</p>
		{/if}
	{/if}
</section>

<style>
	.list {
		padding: var(--s-4);
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: var(--s-3);
		overflow-wrap: anywhere;
		font-size: var(--fs-14);
	}
	.actions,
	label {
		display: flex;
		align-items: center;
		gap: var(--s-2);
		flex-wrap: wrap;
	}
	ul {
		margin: 0;
		padding: var(--s-2);
		list-style: none;
		max-height: 26rem;
		overflow: auto;
		border: 1px solid var(--line);
		border-radius: var(--r-input);
	}
	label {
		min-height: 44px;
		cursor: pointer;
	}
	input {
		width: 20px;
		height: 20px;
		accent-color: var(--primary);
	}
	bdi {
		flex: 1 1 120px;
		white-space: pre-wrap;
	}
	[role='alert'] {
		color: var(--danger);
	}
</style>
