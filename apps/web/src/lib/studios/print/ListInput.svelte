<script lang="ts">
	import { onMount, type Snippet } from 'svelte';
	import { phrase, ToolError, type TFile, type UiMessage } from '@tiffin/core';
	import { readListFile, readRows, rowsText, type Separator } from '@tiffin/tools/lib/list-table';
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { fileError } from '#lib/files.js';
	import DropZone from '#lib/ui/DropZone.svelte';
	import { picked } from '../file-selection.js';
	import { settle } from './settle.js';

	let {
		takeFiles,
		accept,
		most,
		label,
		placeholder,
		text = $bindable(''),
		onrows,
		children
	}: {
		takeFiles: () => TFile[];
		accept: string[];
		/** Rows allowed, not counting headings. */
		most: number;
		label: string;
		placeholder: string;
		text?: string;
		/** Rows as they're typed or opened, or none while the list is empty or can't be read. */
		onrows: (rows: string[][]) => void;
		/** Buttons for the list. */
		children: Snippet;
	} = $props();
	const tab: Separator = '\t';
	let separator = $state<Separator>('auto');
	let error = $state<UiMessage>('');
	let status = $state<UiMessage>('');
	let turn = 0;

	$effect(() => {
		const [input, between] = [text, separator];
		if (!input.trim()) {
			onrows([]);
			error = '';
			return;
		}
		return settle(() => {
			try {
				onrows(readRows(input, between, most));
				error = '';
			} catch (e) {
				if (!(e instanceof ToolError)) throw e;
				onrows([]);
				error = e.detail;
			}
		});
	});

	async function open(file: TFile) {
		const id = ++turn;
		status = 'Reading the list…';
		error = '';
		try {
			const rows = await readListFile(file, 'auto', most);
			if (id !== turn) return;
			// Shown as text, so an opened list can be corrected like a typed one.
			({ text, separator } = rowsText(rows));
			status = phrase('Opened {name}', { name: file.name });
		} catch (e) {
			if (id !== turn) return;
			status = '';
			error = fileError(e);
		}
	}

	onMount(() => {
		const [file] = takeFiles();
		if (file) void open(file);
		return () => turn++;
	});
</script>

<DropZone
	accept={['.csv', '.tsv', '.txt', '.xlsx', '.xls', ...accept]}
	multiple={false}
	title={tr('Drop a CSV or Excel file')}
	hint={tr('or type and paste below')}
	onfiles={([file]: File[]) => file && void open(picked(file))}
	onreject={(message: string) => (error = message)}
/>
<label>
	{label}
	<textarea
		class="input"
		dir="auto"
		rows="7"
		autocomplete="off"
		spellcheck="false"
		{placeholder}
		bind:value={text}
		oninput={() => (status = '')}></textarea>
</label>
<div class="row">{@render children()}</div>
{#if error}
	<p role="alert">{tr(error)}</p>
{:else if status}
	<p role="status" class="hint">{tr(status)}</p>
{/if}
{#if text.trim()}
	<label>
		{tr('Between columns')}
		<select class="input" bind:value={separator}>
			<option value="auto">{tr('Detect automatically')}</option>
			<option value="line">{tr('Nothing, one value on each line')}</option>
			<option value=",">{tr('Comma')}</option>
			<option value={tab}>{tr('Tab')}</option>
			<option value=";">{tr('Semicolon')}</option>
		</select>
	</label>
{/if}
