<script lang="ts">
	import { onDestroy } from 'svelte';
	import type { TFile } from '@tiffin/core';
	import { inspectFile } from '@tiffin/tools/security/inspect';
	import { fileError } from '#lib/files.js';
	import PrivacyPanel from './PrivacyPanel.svelte';
	import PrivateFile from './PrivateFile.svelte';

	let { takeFiles }: { takeFiles: () => TFile[] } = $props();
	let report = $state.raw<Awaited<ReturnType<typeof inspectFile>>>();
	let loading = $state(false);
	let error = $state('');
	let current = 0;

	function clear(message = '') {
		current++;
		report = undefined;
		loading = false;
		error = message;
	}
	onDestroy(clear);

	async function inspect(file: TFile) {
		clear();
		const job = current;
		loading = true;
		try {
			const result = await inspectFile(file);
			if (job === current) report = result;
		} catch (e) {
			if (job === current) error = fileError(e);
		} finally {
			if (job === current) loading = false;
		}
	}
</script>

<PrivacyPanel label="File evidence" onclear={() => clear()}>
	<PrivateFile
		{takeFiles}
		title="Drop or paste a file"
		hint="Only the first 128 KiB are read, even for large files."
		onfile={inspect}
		onreject={clear}
	/>
	{#if loading}<p role="status">Reading the header…</p>{/if}
	{#if error}<p role="alert">{error}</p>{/if}
	{#if report}
		<h2>{report.name}</h2>
		<p role="status" class:warning={report.status !== 'No mismatch found'}>
			<strong>{report.status}</strong>
			{#if report.conflicts.length}
				— the header disagrees with the {report.conflicts.join(' and ')}.
			{:else if report.status === 'Ambiguous' || report.status === 'Unknown'}
				— the header alone cannot establish a specific format.
				{#if report.labelsDiffer}The extension and declared type also disagree.{/if}
			{/if}
		</p>
		<dl class="readings">
			<div>
				<dt>Extension</dt>
				<dd>
					{report.extension ? `.${report.extension}` : 'None'}{report.expected
						? ` (${report.expected})`
						: ''}
				</dd>
			</div>
			<div>
				<dt>Declared MIME type</dt>
				<dd>{report.declared || 'Not supplied'}</dd>
			</div>
			<div>
				<dt>Byte evidence</dt>
				<dd>{report.evidence}</dd>
			</div>
			<div>
				<dt>Exact size</dt>
				<dd>{report.size.toLocaleString('en-US')} bytes</dd>
			</div>
			{#if report.dimensions}
				<div>
					<dt>Stored dimensions</dt>
					<dd>{report.dimensions.width} × {report.dimensions.height} px</dd>
				</div>
			{/if}
			{#if report.pdfVersion}<div>
					<dt>PDF header version</dt>
					<dd>{report.pdfVersion}</dd>
				</div>{/if}
		</dl>
	{/if}
	<p class="muted">
		Browsers may infer a type from the name. Header clues do not verify the full file. This is not a
		safety check or malware scan.
	</p>
</PrivacyPanel>

<style>
	.warning {
		color: var(--warning);
	}
</style>
