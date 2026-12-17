<script lang="ts">
	import { formatBytes, type TFile } from '@tiffin/core';
	import { findDuplicates, type SelectedFile } from '@tiffin/tools/lib/file-set';
	import type { SafeSettings } from '#lib/stores/tool-settings.js';
	import Button from '#lib/ui/Button.svelte';
	import ToolSettings from '#lib/ui/ToolSettings.svelte';
	import { fileError } from './applicants/pdf';
	import FileRows from './FileRows.svelte';
	import FileSet from './FileSet.svelte';

	let { takeFiles, maxFiles }: { takeFiles: () => TFile[]; maxFiles: number } = $props();
	let job = $state.raw<AbortController>();
	let result = $state.raw<Awaited<ReturnType<typeof findDuplicates>>>();
	let status = $state('');
	let error = $state('');
	let sort = $state<'name' | 'size'>('size');
	const groups = $derived(
		[...(result?.groups ?? [])].sort(
			(a, b) =>
				(sort === 'size' && b[0]!.blob.size - a[0]!.blob.size) ||
				a[0]!.path.localeCompare(b[0]!.path)
		)
	);

	function reset() {
		job?.abort();
		job = undefined;
		result = undefined;
		status = error = '';
	}

	async function compare(files: SelectedFile[]) {
		reset();
		job = new AbortController();
		const { signal } = job;
		status = 'Grouping by size…';
		try {
			const checked = await findDuplicates(files, signal, (text) => {
				if (!signal.aborted) status = text;
			});
			if (!signal.aborted) {
				result = checked;
				status = '';
			}
		} catch (e) {
			if (!signal.aborted) {
				status = '';
				error = `No comparison result. ${fileError(e)}`;
			}
		} finally {
			if (!signal.aborted) job = undefined;
		}
	}
</script>

<FileSet {takeFiles} limit={maxFiles} onreset={reset}>
	{#snippet children(files: SelectedFile[], incomplete: boolean)}
		<p>
			Equal sizes narrow the search. Tiffin streams SHA-256 checksums, then compares matching files
			byte for byte. Nothing is deleted.
		</p>
		<div class="row">
			<Button
				variant="primary"
				icon="search"
				disabled={!!job || files.length < 2}
				busy={!!job}
				onclick={() => compare(files)}
			>
				Find duplicates
			</Button>
			{#if job}<Button
					onclick={() => {
						reset();
						status = 'Cancelled. No comparison result.';
					}}
				>
					Cancel
				</Button>{/if}
			<p role="status">{files.length < 2 ? 'Add at least one more file.' : status}</p>
		</div>
		{#if error}<p role="alert">{error}</p>{/if}
		{#if result}
			{@const copies = groups.reduce((n, g) => n + g.length - 1, 0)}
			{@const bytes = groups.reduce((n, g) => n + (g.length - 1) * g[0]!.blob.size, 0)}
			<div role="status">
				<h2>
					{incomplete ? 'Partial results · ' : ''}{groups.length
						? `${groups.length} identical ${groups.length === 1 ? 'group' : 'groups'} · ${copies} extra ${copies === 1 ? 'copy' : 'copies'} (${formatBytes(bytes)})`
						: 'No identical files among included files'}
				</h2>
			</div>
			<p>
				{result.uniqueSizes} with a unique size · {result.unmatched.length} same-size files without a
				byte match · {files.filter((f) => f.blob.size === 0).length} empty
			</p>
			{#if groups.length}
				<label class="row">
					Sort groups
					<select class="input" bind:value={sort}>
						<option value="size">Largest first</option>
						<option value="name">First path A–Z</option>
					</select>
				</label>
				<FileRows
					label="Identical files"
					columns={['Group', 'File', 'Size each']}
					rows={groups.flatMap((group, i) =>
						group.map((f) => [
							i + 1,
							f.path,
							f.blob.size ? formatBytes(f.blob.size) : 'Empty (0 B)'
						])
					)}
				/>
			{/if}
			{#if result.unmatched.length}
				<FileRows
					label="Same size, different contents"
					columns={['Same size, different contents', 'Bytes']}
					rows={result.unmatched.map((f) => [f.path, f.blob.size])}
				/>
			{/if}
			{#if groups.length}
				<ToolSettings
					tool="archive.duplicates"
					label="sort order"
					values={{ sort }}
					onrestore={(s: SafeSettings) => {
						if (s.sort === 'name' || s.sort === 'size') sort = s.sort;
					}}
				/>
			{/if}
		{:else}
			<FileRows
				label="Files to compare"
				columns={['File', 'Bytes']}
				rows={files.map((f) => [f.path, f.blob.size])}
			/>
		{/if}
	{/snippet}
</FileSet>

<style>
	select.input {
		width: auto;
	}
</style>
