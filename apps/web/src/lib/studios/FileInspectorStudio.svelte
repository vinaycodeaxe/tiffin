<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { onDestroy } from 'svelte';
	import { type TFile, type UiMessage } from '@tiffin/core';

	import { inspectFile } from '@tiffin/tools/security/inspect';
	import { fileError } from '#lib/files.js';
	import PrivacyPanel from './PrivacyPanel.svelte';
	import PrivateFile from './PrivateFile.svelte';

	let { takeFiles }: { takeFiles: () => TFile[] } = $props();
	let report = $state.raw<Awaited<ReturnType<typeof inspectFile>>>();
	let loading = $state(false);
	let error = $state<UiMessage>('');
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

<PrivacyPanel
	label={tr('File evidence')}
	onclear={report || loading || error ? () => clear() : undefined}
>
	<PrivateFile
		{takeFiles}
		variant={report || loading ? 'compact' : 'hero'}
		title={report ? tr('Choose another file') : tr('Open a file')}
		hint={tr('Only the first 128 KiB are read, even for large files.')}
		onfile={inspect}
		onreject={clear}
	/>
	{#if loading}<p role="status">{tr('Reading the header…')}</p>{/if}
	{#if error}<p role="alert">{tr(error)}</p>{/if}
	{#if report}
		<h2><bdi>{report.name}</bdi></h2>
		<p role="status" class:warning={report.status !== 'No mismatch found'}>
			<strong>{tr(report.status)}</strong>
			{#if report.conflicts.length}
				{tr('— the header disagrees with the {value}.', {
					value: report.conflicts.map((c) => tr(c)).join(' ' + tr('and') + ' ')
				})}
			{:else if report.status === 'Ambiguous' || report.status === 'Unknown'}
				{tr('— the header alone cannot establish a specific format.')}
				{#if report.labelsDiffer}{tr('The extension and declared type also disagree.')}{/if}
			{/if}
		</p>
		<dl class="readings">
			<div>
				<dt>{tr('Extension')}</dt>
				<dd>
					{report.extension ? `.${report.extension}` : tr('No extension')}{report.expected
						? ` (${report.expected})`
						: ''}
				</dd>
			</div>
			<div>
				<dt>{tr('Declared MIME type')}</dt>
				<dd>{report.declared || tr('Not supplied')}</dd>
			</div>
			<div>
				<dt>{tr('Byte evidence')}</dt>
				<dd>{tr(report.evidence)}</dd>
			</div>
			<div>
				<dt>{tr('Exact size')}</dt>
				<dd>{tr('{size} bytes', { size: report.size.toLocaleString('en-US') })}</dd>
			</div>
			{#if report.dimensions}
				<div>
					<dt>{tr('Stored dimensions')}</dt>
					<dd>
						{tr('{width} × {height} px', {
							width: report.dimensions.width,
							height: report.dimensions.height
						})}
					</dd>
				</div>
			{/if}
			{#if report.pdfVersion}<div>
					<dt>{tr('PDF header version')}</dt>
					<dd>{report.pdfVersion}</dd>
				</div>{/if}
		</dl>
	{/if}
	<p class="muted">
		{tr(
			'Browsers may infer a type from the name. Header clues do not verify the full file. This is not a safety check or malware scan.'
		)}
	</p>
</PrivacyPanel>

<style>
	.warning {
		color: var(--warning);
	}
</style>
