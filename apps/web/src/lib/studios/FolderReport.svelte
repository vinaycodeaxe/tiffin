<script lang="ts">
	import type { TFile } from '@tiffin/core';
	import { storageReport, type FileTotal, type SelectedFile } from '@tiffin/tools/lib/file-set';
	import type { SafeSettings } from '#lib/stores/tool-settings.js';
	import ToolSettings from '#lib/ui/ToolSettings.svelte';
	import FileRows from './FileRows.svelte';
	import FileSet from './FileSet.svelte';

	let { takeFiles, maxFiles }: { takeFiles: () => TFile[]; maxFiles: number } = $props();
	let sort = $state<'name' | 'size'>('size');
	let units = $state<'bytes' | 'decimal' | 'binary'>('bytes');

	function size(bytes: number) {
		if (units === 'bytes') return bytes.toLocaleString('en');
		const base = units === 'binary' ? 1024 : 1000;
		const labels =
			units === 'binary'
				? ['B', 'KiB', 'MiB', 'GiB', 'TiB', 'PiB']
				: ['B', 'kB', 'MB', 'GB', 'TB', 'PB'];
		let i = 0;
		while (bytes >= base && i < labels.length - 1) {
			bytes /= base;
			i++;
		}
		return `${Number(bytes.toFixed(2))} ${labels[i]}`;
	}

	function rows(totals: FileTotal[]) {
		return [...totals]
			.sort((a, b) => (sort === 'size' && b.bytes - a.bytes) || a.name.localeCompare(b.name))
			.map((e) => [e.name, e.count, size(e.bytes)]);
	}

	function report(files: SelectedFile[]) {
		try {
			return storageReport(files);
		} catch (e) {
			return { error: e instanceof Error ? e.message : 'Could not total this selection.' };
		}
	}
</script>

<FileSet {takeFiles} limit={maxFiles}>
	{#snippet children(files: SelectedFile[], incomplete: boolean)}
		{@const data = report(files)}
		{#if 'error' in data}
			<p role="alert">{data.error}</p>
		{:else}
			<div role="status">
				<h2>
					{incomplete ? 'Partial total' : 'Selected files'} · {data.total.toLocaleString('en')} bytes
				</h2>
			</div>
			<div class="row">
				<label>
					Display sizes
					<select class="input" bind:value={units}>
						<option value="bytes">Exact bytes</option>
						<option value="decimal">Decimal (kB, MB)</option>
						<option value="binary">Binary (KiB, MiB)</option>
					</select>
				</label>
				<label>
					Sort totals
					<select class="input" bind:value={sort}>
						<option value="size">Largest first</option>
						<option value="name">Name A–Z</option>
					</select>
				</label>
			</div>
			<p class="muted">
				File sizes, not allocated disk space. Types are based on the last extension, not file
				contents.
			</p>
			<FileRows
				label="Storage by type"
				columns={['File type', 'Files', units === 'bytes' ? 'Bytes' : 'Size']}
				rows={rows(data.types)}
			/>
			<p class="muted">Each folder includes its subfolders, so parent and child totals overlap.</p>
			<FileRows
				label="Storage by folder"
				columns={['Relative folder', 'Files', units === 'bytes' ? 'Bytes' : 'Size']}
				rows={rows(data.folders)}
			/>
			<ToolSettings
				tool="archive.storage"
				label="sort order and units"
				values={{ sort, units }}
				onrestore={(s: SafeSettings) => {
					units = s.units ?? units;
					if (s.sort === 'name' || s.sort === 'size') sort = s.sort;
				}}
			/>
		{/if}
	{/snippet}
</FileSet>

<style>
	label {
		flex: 0 1 220px;
		min-width: 0;
	}
	.input {
		margin-top: var(--s-1);
	}
</style>
