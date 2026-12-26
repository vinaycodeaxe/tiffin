<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { onDestroy } from 'svelte';
	import { SvelteMap } from 'svelte/reactivity';
	import { extOf, ToolError, uiLabel, type TFile, type UiMessage } from '@tiffin/core';

	import {
		maskData,
		maskDocument,
		maskLimit,
		type DataKind,
		type MaskAction
	} from '@tiffin/tools/security/mask';
	import { readUtf8 } from '@tiffin/tools/security/private-text';
	import { fileError } from '#lib/files.js';
	import Button from '#lib/ui/Button.svelte';
	import PrivacyPanel from './PrivacyPanel.svelte';
	import PrivateDownload from './PrivateDownload.svelte';
	import PrivateFile from './PrivateFile.svelte';

	let { takeFiles }: { takeFiles: () => TFile[] } = $props();
	let source = $state('');
	/** A file has been here, so adding one is no longer what to do first. */
	let started = $state(false);
	let format = $state<'auto' | DataKind>('auto');
	let doc = $state.raw<ReturnType<typeof maskDocument>>();
	const actions = new SvelteMap<string, MaskAction>();
	let result = $state.raw<Awaited<ReturnType<typeof maskData>>>();
	let error = $state<UiMessage>('');
	let progress = $state('');
	let current = 0;

	function invalidate() {
		current++;
		progress = error = '';
		result = undefined;
	}
	function clearFields() {
		invalidate();
		doc = undefined;
		actions.clear();
	}
	function clear(message: UiMessage = '') {
		clearFields();
		source = '';
		format = 'auto';
		error = message;
	}
	onDestroy(clear);

	function review() {
		clearFields();
		try {
			const kind = format === 'auto' ? (/^\s*[[{]/.test(source) ? 'json' : 'csv') : format;
			doc = maskDocument(source, kind);
		} catch (e) {
			error = fileError(e);
		}
	}

	async function load(file: TFile) {
		clear();
		started = true;
		const id = current;
		progress = uiLabel('Opening data…');
		try {
			const ext = extOf(file.name);
			if (ext === 'csv' || ext === 'json') format = ext;
			else if (file.type !== 'application/json' && file.type !== 'text/csv')
				throw new ToolError('Choose a CSV or JSON file.');
			const text = await readUtf8(file.blob, maskLimit);
			if (id !== current) return;
			source = text;
			review();
		} catch (e) {
			if (id === current) clear(fileError(e));
		}
	}

	function choose(id: string, value: string) {
		invalidate();
		if (value === 'drop' || value === 'replace') actions.set(id, value);
		else actions.delete(id);
	}

	async function prepare() {
		if (!doc) return;
		invalidate();
		const id = current;
		progress = uiLabel('Preparing and reopening the copy…');
		try {
			const out = await maskData(doc, actions);
			if (id === current) result = out;
		} catch (e) {
			if (id === current) error = fileError(e);
		} finally {
			if (id === current) progress = '';
		}
	}
</script>

<PrivacyPanel
	label={tr('Mask data')}
	onclear={source || started || error
		? () => {
				clear();
				started = false;
			}
		: undefined}
>
	<PrivateFile
		{takeFiles}
		variant={started ? 'compact' : 'hero'}
		main={!source}
		title={started ? tr('Choose another file') : tr('Add a CSV or JSON file')}
		hint={tr('UTF-8, up to 512 KiB. For CSV, include a header and use commas.')}
		accept={['.csv', '.json', 'text/csv', 'application/json']}
		onfile={load}
		onreject={clear}
	/>
	<label class="task-field">
		{tr('Original data')}
		<textarea
			dir="auto"
			class="input"
			rows="5"
			bind:value={source}
			oninput={clearFields}
			autocomplete="off"
			spellcheck="false"
			autocorrect="off"
			autocapitalize="off"></textarea>
	</label>
	<div class="task-actions">
		<select class="input" aria-label={tr('Data format')} bind:value={format} onchange={clearFields}>
			<option value="auto">{tr('Detect format')}</option>
			<option value="csv">CSV</option>
			<option value="json">JSON</option>
		</select>
		<Button
			variant={doc ? 'secondary' : 'primary'}
			disabled={!source || !!progress}
			onclick={review}
		>
			{tr('Review fields')}
		</Button>
	</div>
	{#if doc}
		<h2>{tr('Choose what to change')}</h2>
		<p role="status">
			{tr('{count} {value} · {count2} fields', {
				count: doc.count,
				value: doc.kind === 'csv' ? tr('data rows') : tr('top-level records'),
				count2: doc.fields.length
			})}
		</p>
		<p class="muted">
			{tr('Equal values get matching labels for this copy only.')}
			{#if doc.kind === 'json'}<code>[*]</code>
				{tr('means every array item. You can drop properties, not array entries.')}{/if}
		</p>
		<ul class="review-list">
			{#each doc.fields as field (field.id)}
				<li>
					<label class="review-row">
						<code>{field.label}</code>
						<select
							class="input"
							value={actions.get(field.id) ?? 'keep'}
							onchange={(e) => choose(field.id, e.currentTarget.value)}
						>
							<option value="keep">{tr('Keep')}</option>
							<option value="replace">{tr('Replace')}</option>
							{#if field.canDrop}<option value="drop">{tr('Drop')}</option>{/if}
						</select>
					</label>
				</li>
			{/each}
		</ul>
		<div class="task-actions">
			<Button
				variant={result ? 'secondary' : 'primary'}
				disabled={!actions.size || !!progress}
				onclick={prepare}
			>
				{tr('Prepare masked copy')}
			</Button>
		</div>
	{/if}
	{#if progress}<p role="status">{tr(progress)}</p>{/if}
	{#if error}<p role="alert">{tr(error)}</p>{/if}
	{#if result}
		<h2>{tr('Rechecked copy')}</h2>
		<p role="status">
			{tr(
				'Reopened {rows} {value}. Review the copy before sharing. Masking does not guarantee anonymity.',
				{
					rows: result.rows,
					value: doc?.kind === 'csv' ? tr('data rows') : tr('top-level records')
				}
			)}
		</p>
		{#if result.protectedCells}
			<p>
				{tr(
					'Prefixed {protectedCells} possible formula cells with an apostrophe for spreadsheet use.',
					{ protectedCells: result.protectedCells }
				)}
			</p>
		{/if}
		<textarea
			dir="auto"
			class="input"
			readonly
			rows="6"
			aria-label={tr('Masked data')}
			value={result.copy}
			spellcheck="false"></textarea>
		<PrivateDownload
			file={result.file}
			label={tr('Download masked {kind}', { kind: doc?.kind.toUpperCase() })}
		/>
	{/if}
</PrivacyPanel>

<style>
	select {
		width: min(100%, 12rem);
	}
</style>
