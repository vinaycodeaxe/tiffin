<script lang="ts">
	import { onDestroy } from 'svelte';
	import { SvelteMap } from 'svelte/reactivity';
	import { extOf, ToolError, type TFile } from '@tiffin/core';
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
	let format = $state<'auto' | DataKind>('auto');
	let doc = $state.raw<ReturnType<typeof maskDocument>>();
	const actions = new SvelteMap<string, MaskAction>();
	let result = $state.raw<Awaited<ReturnType<typeof maskData>>>();
	let error = $state('');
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
	function clear(message = '') {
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
		const id = current;
		progress = 'Opening data…';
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
		progress = 'Preparing and reopening the copy…';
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

<PrivacyPanel label="Mask data" onclear={() => clear()}>
	<PrivateFile
		{takeFiles}
		title="Drop a CSV or JSON file"
		hint="UTF-8, up to 512 KiB. For CSV, include a header and use commas."
		accept={['.csv', '.json', 'text/csv', 'application/json']}
		onfile={load}
		onreject={clear}
	/>
	<label class="task-field">
		Original data
		<textarea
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
		<select class="input" aria-label="Data format" bind:value={format} onchange={clearFields}>
			<option value="auto">Detect format</option>
			<option value="csv">CSV</option>
			<option value="json">JSON</option>
		</select>
		<Button onclick={review} disabled={!source || !!progress}>Review fields</Button>
	</div>
	{#if doc}
		<h2>Choose what to change</h2>
		<p role="status">
			{doc.count}
			{doc.kind === 'csv' ? 'data rows' : 'top-level records'} · {doc.fields.length} fields
		</p>
		<p class="muted">
			Equal values get matching labels for this copy only.
			{#if doc.kind === 'json'}<code>[*]</code> means every array item. You can drop properties, not array
				entries.{/if}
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
							<option value="keep">Keep</option>
							<option value="replace">Replace</option>
							{#if field.canDrop}<option value="drop">Drop</option>{/if}
						</select>
					</label>
				</li>
			{/each}
		</ul>
		<div class="task-actions">
			<Button variant="primary" onclick={prepare} disabled={!actions.size || !!progress}>
				Prepare masked copy
			</Button>
		</div>
	{/if}
	{#if progress}<p role="status">{progress}</p>{/if}
	{#if error}<p role="alert">{error}</p>{/if}
	{#if result}
		<h2>Rechecked copy</h2>
		<p role="status">
			Reopened {result.rows}
			{doc?.kind === 'csv' ? 'data rows' : 'top-level records'}. Review the copy before sharing.
			Masking does not guarantee anonymity.
		</p>
		{#if result.protectedCells}
			<p>
				Prefixed {result.protectedCells} possible formula cells with an apostrophe for spreadsheet use.
			</p>
		{/if}
		<textarea
			class="input"
			readonly
			rows="6"
			aria-label="Masked data"
			value={result.copy}
			spellcheck="false"></textarea>
		<PrivateDownload file={result.file} label="Download masked {doc?.kind.toUpperCase()}" />
	{/if}
</PrivacyPanel>

<style>
	select {
		width: min(100%, 12rem);
	}
</style>
