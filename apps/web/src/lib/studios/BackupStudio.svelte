<script lang="ts">
	import { phrase, uiLabel, type UiMessage, type TFile } from '@tiffin/core';

	import { tr } from '#lib/i18n/messages.svelte.js';
	import { onMount } from 'svelte';
	import { SvelteMap } from 'svelte/reactivity';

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
	import { readSelection } from './file-selection';
	import PrivacyPanel from './PrivacyPanel.svelte';
	import PrivateDownload from './PrivateDownload.svelte';

	let { takeFiles }: { takeFiles: () => TFile[] } = $props();
	let mode = $state<'create' | 'verify'>('create');
	let files = $state.raw<BackupFile[]>([]);
	let manifest = $state.raw<File>();
	let report = $state.raw<BackupReport>();
	let folderInput = $state<HTMLInputElement>();
	let manifestInput = $state<HTMLInputElement>();
	let error = $state<UiMessage>('');
	let progress = $state<{ index: number; fraction: number }>();
	let job: AbortController | undefined;
	/** A dropped folder that's still being read. A manifest can be chosen meanwhile. */
	let reading: AbortController | undefined;
	let status = $state<UiMessage>('');
	const folderSupport = 'webkitdirectory' in HTMLInputElement.prototype;
	const summary = $derived.by(() => {
		const counts = new SvelteMap<string, number>();
		for (const row of report?.rows ?? []) counts.set(row.status, (counts.get(row.status) ?? 0) + 1);
		return [...counts].map(([name, count]) => `${tr(name)}: ${count}`).join(' · ');
	});

	function resetReport(message: UiMessage = '') {
		job?.abort();
		job = progress = report = undefined;
		error = message;
	}

	function clear() {
		resetFiles();
		manifest = undefined;
	}

	function resetFiles(message: UiMessage = '') {
		reading?.abort();
		reading = undefined;
		status = '';
		files = [];
		resetReport(message);
	}

	function select(list: Parameters<typeof backupSelection>[0], folder = false) {
		resetReport();
		try {
			files = backupSelection(list, folder);
		} catch (e) {
			resetFiles(fileError(e));
		}
	}

	/** Dropped or pasted: files, or one folder with what's in it. */
	async function receive(data: DataTransfer) {
		resetFiles();
		const { signal } = (reading = new AbortController());
		status = 'Reading selection…';
		try {
			const batch = await readSelection(data, maxBackupFiles + 1, signal, (count) => {
				status = phrase('Reading selection · {count} files…', { count });
			});
			if (signal.aborted) return;
			status = '';
			// A list with entries missing would pass for the whole folder.
			if (batch.skipped[0] && batch.files.length <= maxBackupFiles) resetFiles(batch.skipped[0]);
			else if (!batch.files.length)
				resetFiles(uiLabel('No files were returned. The folder may be empty or inaccessible.'));
			else
				select(
					batch.files,
					batch.files.some((f) => f.path.includes('/'))
				);
		} catch (e) {
			if (!signal.aborted) resetFiles(fileError(e));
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
			if (!signal.aborted)
				error = phrase('Check incomplete. {value}', { value: phrase(fileError(e)) });
		} finally {
			if (!signal.aborted) job = progress = undefined;
		}
	}
</script>

{#snippet folder()}
	<Button
		size={files.length ? 'md' : 'lg'}
		icon="folder-open"
		onclick={() => {
			resetFiles();
			folderInput?.click();
		}}
	>
		{tr('Choose folder')}
	</Button>
{/snippet}

<PrivacyPanel
	label={tr('Backup file set')}
	onclear={files.length || manifest || error ? clear : undefined}
>
	<label class="task-field">
		{tr('Operation')}
		<select
			class="input"
			bind:value={mode}
			onchange={() => {
				resetReport();
				manifest = undefined;
			}}
		>
			<option value="create">{tr('Create a manifest')}</option>
			<option value="verify">{tr('Verify against a manifest')}</option>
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
				variant={files.length && !manifest ? 'primary' : 'secondary'}
				onclick={() => {
					resetReport();
					manifest = undefined;
					manifestInput?.click();
				}}
			>
				{tr('Choose manifest')}
			</Button>
			<span>
				{manifest?.name ?? tr('Choose a trusted manifest separately from the files below.')}
			</span>
		</div>
	{/if}
	<DropZone
		variant={files.length ? 'compact' : 'hero'}
		title={tr('Add files or a folder')}
		hint={tr(
			'Choose up to {maxBackupFiles} files together. A new selection replaces the previous one.',
			{ maxBackupFiles }
		)}
		paste
		onchoose={resetFiles}
		onfiles={(list: File[]) => select(list.map((blob) => ({ name: blob.name, blob })))}
		ontransfer={receive}
		onreject={resetFiles}
		alternate={folderSupport ? folder : undefined}
	/>
	{#if folderSupport}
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
		<p class="muted">{tr('Keeps subfolders, not the name of the selected root.')}</p>
	{:else}
		<p class="muted">
			{tr('This browser cannot select folders. Choose files with distinct names.')}
		</p>
	{/if}
	<p class="muted">
		{tr(
			'Only files supplied by your browser are checked. Empty folders, permissions and omitted files are not recorded. Names are compared exactly. Keep manifests private and separate from the backup.'
		)}
	</p>
	{#if status}<p role="status">{tr(status)}</p>{/if}
	{#if files.length}
		<details>
			<summary>{tr('{count} files selected', { count: files.length })}</summary>
			<ul class="review-list">
				{#each files as f (f.path)}<li><bdi>{f.path}</bdi></li>{/each}
			</ul>
		</details>
	{/if}
	{#if progress}
		<p role="status">
			{tr('Checking file {value} of {count}…', { value: progress.index + 1, count: files.length })}
		</p>
		<progress
			aria-label={tr('File set progress')}
			value={progress.index + progress.fraction}
			max={files.length}
		></progress>
		<div class="task-actions">
			<Button
				onclick={() => resetReport(uiLabel('Cancelled. Check incomplete; no result was approved.'))}
			>
				{tr('Cancel')}
			</Button>
		</div>
	{:else}
		<div class="task-actions">
			<Button
				variant={report?.manifest ? 'secondary' : 'primary'}
				disabled={!files.length || (mode === 'verify' && !manifest)}
				onclick={run}
			>
				{mode === 'verify' ? tr('Verify files') : tr('Create manifest')}
			</Button>
		</div>
	{/if}
	{#if error}<p role="alert">{tr(error)}</p>{/if}
	{#if report}
		{#if report.outcome === 'incomplete'}
			<p role="alert">
				{tr(
					'Incomplete check. Some files could not be read or hashed. Check file access and make sure the tool is available offline.'
				)}
			</p>
		{:else if report.outcome === 'different'}
			<p role="status"><strong>{tr('Differences found')}</strong></p>
		{:else if report.outcome === 'match'}
			<p role="status"><strong>{tr('All selected files match the manifest')}</strong></p>
		{:else if report.manifest}
			<p role="status"><strong>{tr('Manifest ready')}</strong></p>
			<p>
				{tr(
					'Includes relative file names, byte counts and SHA-256 checksums. It is not digitally signed.'
				)}
			</p>
			<PrivateDownload file={report.manifest} label={tr('Download manifest')} />
		{/if}
		<p>{summary}</p>
		<ul class="review-list" aria-label={tr('File results')}>
			{#each report.rows as row (row.path)}
				<li class="review-row">
					<bdi>{row.path}</bdi>
					<strong class:warn={row.status !== 'Unchanged' && row.status !== 'Recorded'}>
						{tr(row.status)}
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
