<script lang="ts">
	import { onDestroy } from 'svelte';
	import { OFFICE_TYPES, type TFile } from '@tiffin/core';
	import type { SpreadsheetReview } from '@tiffin/tools/security/spreadsheet';
	import { GuardedWorker } from '#lib/guarded-worker.js';
	import { getDevice } from '#lib/engine/executor.js';
	import Button from '#lib/ui/Button.svelte';
	import PrivacyPanel from './PrivacyPanel.svelte';
	import PrivateFile from './PrivateFile.svelte';
	import type { ReviewRequest, ReviewResponse } from './spreadsheet.worker';

	let { takeFiles }: { takeFiles: () => TFile[] } = $props();
	const runner = new GuardedWorker<ReviewRequest, ReviewResponse>(
		() =>
			new Worker(new URL('./spreadsheet.worker.ts', import.meta.url), {
				type: 'module',
				name: 'tiffin-spreadsheet'
			}),
		{ limit: 15_000 }
	);
	const limit = getDevice().memoryBudget < 512 * 1024 * 1024 ? 4 : 12;
	let counts = $state.raw<SpreadsheetReview>();
	let error = $state('');
	let busy = $state(false);

	function clear(message = '') {
		runner.dispose();
		busy = false;
		counts = undefined;
		error = message;
	}
	onDestroy(clear);

	async function review({ blob }: TFile) {
		clear();
		if (blob.size > limit * 1024 * 1024) {
			error = `Incomplete review. Choose a workbook up to ${limit} MiB on this device.`;
			return;
		}
		busy = true;
		const result = await runner.run((id) => ({ id, blob }));
		if (result.status === 'superseded') return;
		busy = false;
		runner.dispose();
		if (result.status === 'timeout')
			error = 'Incomplete review. The workbook took too long. Choose a smaller file.';
		else if (result.status === 'failed') error = `Incomplete review. ${result.error}`;
		else if ('error' in result.response) error = result.response.error;
		else counts = result.response.counts;
	}
</script>

<PrivacyPanel label="Workbook review" onclear={() => clear()}>
	<PrivateFile
		{takeFiles}
		title="Drop an XLSX workbook"
		hint="Up to {limit} MiB. No edits, formula evaluation or external connections."
		accept={['.xlsx', OFFICE_TYPES.xlsx]}
		onfile={review}
		onreject={clear}
	/>
	{#if busy}
		<div class="task-actions">
			<p role="status">Reviewing workbook structure…</p>
			<Button onclick={() => clear('Review cancelled. No complete counts are available.')}>
				Cancel
			</Button>
		</div>
	{/if}
	{#if error}<p role="alert">{error}</p>{/if}
	{#if counts}
		<h2>Visibility and comments</h2>
		<p role="status">
			Reviewed {counts.sheets} worksheets, including hidden sheets. Only counts are shown.
		</p>
		<dl class="readings">
			<div>
				<dt>Hidden sheets</dt>
				<dd>{counts.hiddenSheets} ({counts.veryHidden} very hidden)</dd>
			</div>
			<div>
				<dt>Hidden rows</dt>
				<dd>{counts.hiddenRows}</dd>
			</div>
			<div>
				<dt>Hidden columns</dt>
				<dd>{counts.hiddenColumns}</dd>
			</div>
			<div>
				<dt>Filter ranges</dt>
				<dd>{counts.filters} ({counts.filtered} with criteria)</dd>
			</div>
			<div>
				<dt>Comments (notes)</dt>
				<dd>{counts.comments}</dd>
			</div>
			<div>
				<dt>Threaded messages</dt>
				<dd>{counts.threaded}</dd>
			</div>
		</dl>
		<p>
			Notes can mirror threaded messages. Filter ranges include tables; rows hidden by a filter can
			also count as hidden rows.
		</p>
	{/if}
	<p class="muted">
		This checks explicit hidden flags, filters and comments. It does not inspect cell content,
		formatting tricks, embedded objects, pivot caches or linked data. Zero counts are not a
		clearance to share.
	</p>
</PrivacyPanel>
