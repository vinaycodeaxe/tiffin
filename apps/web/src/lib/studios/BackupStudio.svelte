<script lang="ts">
	import { onMount } from 'svelte';
	import { SvelteMap } from 'svelte/reactivity';
	import type { TFile } from '@tiffin/core';
	import {
		backupSelection,
		checkBackup,
		maxBackupFiles,
		type BackupFile,
		type BackupReport
	} from '@tiffin/tools/security/backup';
	import { fileError } from '#lib/files.js';
	import Button from '#lib/ui/Button.svelte';
	import DropZone from '#lib/ui/DropZone.svelte';
	import PrivacyPanel from './PrivacyPanel.svelte';
	import PrivateDownload from './PrivateDownload.svelte';

	let { takeFiles }: { takeFiles: () => TFile[] } = $props();
	let mode = $state<'create' | 'verify'>('create');
	let files = $state.raw<BackupFile[]>([]);
	let manifest = $state.raw<File>();
	let report = $state.raw<BackupReport>();
	let folderInput = $state<HTMLInputElement>();
	let manifestInput = $state<HTMLInputElement>();
	let error = $state('');
	let progress = $state<{ index: number; fraction: number }>();
	let job: AbortController | undefined;
	const folderSupport = 'webkitdirectory' in HTMLInputElement.prototype;
	const summary = $derived.by(() => {
		const counts = new SvelteMap<string, number>();
		for (const row of report?.rows ?? []) counts.set(row.status, (counts.get(row.status) ?? 0) + 1);
		return [...counts].map(([name, count]) => `${name}: ${count}`).join(' · ');
	});

	function resetReport(message = '') {
		job?.abort();
		job = progress = report = undefined;
		error = message;
	}

	function clear() {
		resetReport();
		files = [];
		manifest = undefined;
	}

	function resetFiles(message = '') {
		files = [];
		resetReport(message);
	}

	function select(list: Pick<TFile, 'name' | 'blob'>[], folder = false) {
		resetReport();
		try {
			files = backupSelection(list, folder);
		} catch (e) {
			resetFiles(fileError(e));
		}
	}
	onMount(() => {
		const initial = takeFiles();
		if (initial.length) select(initial);
		return clear;
	});

	async function run() {
		resetReport();
		if (!files.length || (mode === 'verify' && !manifest)) {
			error = 'Choose the files to check and, for verification, a manifest.';
			return;
		}
		job = new AbortController();
		const { signal } = job;
		progress = { index: 0, fraction: 0 };
		let updated = 0;
		try {
			const result = await checkBackup(
				files,
				mode === 'verify' ? manifest! : null,
				signal,
				(index, fraction) => {
					const now = performance.now();
					if (signal.aborted || now - updated < 100) return;
					updated = now;
					progress = { index, fraction };
				}
			);
			if (!signal.aborted) report = result;
		} catch (e) {
			if (!signal.aborted) error = `Check incomplete. ${fileError(e)}`;
		} finally {
			if (!signal.aborted) job = progress = undefined;
		}
	}
</script>

<PrivacyPanel label="Backup file set" onclear={clear}>
	<label class="task-field">
		Operation
		<select
			class="input"
			bind:value={mode}
			onchange={() => {
				resetReport();
				manifest = undefined;
			}}
		>
			<option value="create">Create a manifest</option>
			<option value="verify">Verify against a manifest</option>
		</select>
	</label>
	{#if mode === 'verify'}
		<div class="task-actions">
			<input
				class="visually-hidden"
				type="file"
				aria-hidden="true"
				tabindex="-1"
				accept=".json,application/json"
				bind:this={manifestInput}
				onchange={(e) => {
					resetReport();
					manifest = e.currentTarget.files?.[0];
					e.currentTarget.value = '';
				}}
			/>
			<Button
				icon="file-braces"
				onclick={() => {
					resetReport();
					manifest = undefined;
					manifestInput?.click();
				}}
			>
				Choose manifest
			</Button>
			<span>{manifest?.name ?? 'Choose a trusted manifest separately from the files below.'}</span>
		</div>
	{/if}
	<DropZone
		title="Drop individual files"
		hint="Choose up to {maxBackupFiles} files together. A new selection replaces the previous one."
		paste
		onchoose={resetFiles}
		onfiles={(list: File[]) => select(list.map((blob) => ({ name: blob.name, blob })))}
		onreject={resetFiles}
	/>
	{#if folderSupport}
		<div class="task-actions">
			<input
				class="visually-hidden"
				type="file"
				multiple
				webkitdirectory
				aria-hidden="true"
				tabindex="-1"
				bind:this={folderInput}
				onchange={(e) => {
					select(
						[...(e.currentTarget.files ?? [])].map((blob) => ({ name: blob.name, blob })),
						true
					);
					e.currentTarget.value = '';
				}}
			/>
			<Button
				icon="folder-open"
				onclick={() => {
					resetFiles();
					folderInput?.click();
				}}
			>
				Choose folder
			</Button>
			<span class="muted">Keeps subfolders, not the name of the selected root.</span>
		</div>
	{:else}
		<p class="muted">This browser cannot select folders. Choose files with distinct names.</p>
	{/if}
	<p class="muted">
		Only files supplied by your browser are checked. Empty folders, permissions and omitted files
		are not recorded. Names are compared exactly. Keep manifests private and separate from the
		backup.
	</p>
	{#if files.length}
		<details>
			<summary>{files.length} files selected</summary>
			<ul class="review-list">
				{#each files as f (f.path)}<li><bdi>{f.path}</bdi></li>{/each}
			</ul>
		</details>
	{/if}
	{#if progress}
		<p role="status">Checking file {progress.index + 1} of {files.length}…</p>
		<progress
			aria-label="File set progress"
			value={progress.index + progress.fraction}
			max={files.length}
		></progress>
		<div class="task-actions">
			<Button onclick={() => resetReport('Cancelled. Check incomplete; no result was approved.')}>
				Cancel
			</Button>
		</div>
	{:else}
		<div class="task-actions">
			<Button
				variant="primary"
				disabled={!files.length || (mode === 'verify' && !manifest)}
				onclick={run}
			>
				{mode === 'verify' ? 'Verify files' : 'Create manifest'}
			</Button>
		</div>
	{/if}
	{#if error}<p role="alert">{error}</p>{/if}
	{#if report}
		{#if report.outcome === 'incomplete'}
			<p role="alert">
				Incomplete check. Some files could not be read or hashed. Check file access and make sure
				the tool is available offline.
			</p>
		{:else if report.outcome === 'different'}
			<p role="status"><strong>Differences found</strong></p>
		{:else if report.outcome === 'match'}
			<p role="status"><strong>All selected files match the manifest</strong></p>
		{:else if report.manifest}
			<p role="status"><strong>Manifest ready</strong></p>
			<p>
				Includes relative file names, byte counts and SHA-256 checksums. It is not digitally signed.
			</p>
			<PrivateDownload file={report.manifest} label="Download manifest" />
		{/if}
		<p>{summary}</p>
		<ul class="review-list" aria-label="File results">
			{#each report.rows as row (row.path)}
				<li class="review-row">
					<bdi>{row.path}</bdi>
					<strong class:warn={row.status !== 'Unchanged' && row.status !== 'Recorded'}>
						{row.status}
					</strong>
				</li>
			{/each}
		</ul>
	{/if}
</PrivacyPanel>

<style>
	summary {
		cursor: pointer;
		padding: 12px 0;
	}
	progress {
		width: 100%;
		accent-color: var(--accent);
	}
	.warn {
		color: color-mix(in srgb, var(--warning) 85%, var(--text));
	}
</style>
