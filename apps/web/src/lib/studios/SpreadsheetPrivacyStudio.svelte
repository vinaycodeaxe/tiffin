<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { onDestroy } from 'svelte';
	import { phrase, OFFICE_TYPES, uiLabel, type UiMessage, type TFile } from '@tiffin/core';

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
	let error = $state<UiMessage>('');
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
			error = phrase('Incomplete review. Choose a workbook up to {limit} MiB on this device.', {
				limit
			});
			return;
		}
		busy = true;
		const result = await runner.run((id) => ({ id, blob }));
		if (result.status === 'superseded') return;
		busy = false;
		runner.dispose();
		if (result.status === 'timeout')
			error = 'Incomplete review. The workbook took too long. Choose a smaller file.';
		else if (result.status === 'failed')
			error = phrase('Incomplete review. {error}', { error: phrase(result.error) });
		else if ('error' in result.response) error = result.response.error;
		else counts = result.response.counts;
	}
</script>

<PrivacyPanel
	label={tr('Workbook review')}
	onclear={counts || busy || error ? () => clear() : undefined}
>
	<PrivateFile
		{takeFiles}
		variant={counts || busy ? 'compact' : 'hero'}
		title={counts ? tr('Choose another file') : tr('Add a {formats} file', { formats: '.xlsx' })}
		hint={tr('Up to {limit} MiB. No edits, formula evaluation or external connections.', { limit })}
		accept={['.xlsx', OFFICE_TYPES.xlsx]}
		onfile={review}
		onreject={clear}
	/>
	{#if busy}
		<div class="task-actions">
			<p role="status">{tr('Reviewing workbook structure…')}</p>
			<Button onclick={() => clear(uiLabel('Review cancelled. No complete counts are available.'))}>
				{tr('Cancel')}
			</Button>
		</div>
	{/if}
	{#if error}<p role="alert">{tr(error)}</p>{/if}
	{#if counts}
		<h2>{tr('Visibility and comments')}</h2>
		<p role="status">
			{tr('Reviewed {sheets} worksheets, including hidden sheets. Only counts are shown.', {
				sheets: counts.sheets
			})}
		</p>
		<dl class="readings">
			<div>
				<dt>{tr('Hidden sheets')}</dt>
				<dd>
					{tr('{hiddenSheets} ({veryHidden} very hidden)', {
						hiddenSheets: counts.hiddenSheets,
						veryHidden: counts.veryHidden
					})}
				</dd>
			</div>
			<div>
				<dt>{tr('Hidden rows')}</dt>
				<dd>{counts.hiddenRows}</dd>
			</div>
			<div>
				<dt>{tr('Hidden columns')}</dt>
				<dd>{counts.hiddenColumns}</dd>
			</div>
			<div>
				<dt>{tr('Filter ranges')}</dt>
				<dd>
					{tr('{filters} ({filtered} with criteria)', {
						filters: counts.filters,
						filtered: counts.filtered
					})}
				</dd>
			</div>
			<div>
				<dt>{tr('Comments (notes)')}</dt>
				<dd>{counts.comments}</dd>
			</div>
			<div>
				<dt>{tr('Threaded messages')}</dt>
				<dd>{counts.threaded}</dd>
			</div>
		</dl>
		<p>
			{tr(
				'Notes can mirror threaded messages. Filter ranges include tables; rows hidden by a filter can also count as hidden rows.'
			)}
		</p>
	{/if}
	<p class="muted">
		{tr(
			'This checks explicit hidden flags, filters and comments. It does not inspect cell content, formatting tricks, embedded objects, pivot caches or linked data. Zero counts are not a clearance to share.'
		)}
	</p>
</PrivacyPanel>
