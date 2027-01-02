<script lang="ts">
	import { onMount } from 'svelte';
	import { phrase, ToolError, type TFile, type UiMessage } from '@tiffin/core';
	import { readListFile, readRows, rowsText, type Separator } from '@tiffin/tools/lib/list-table';
	import { language, tr } from '#lib/i18n/messages.svelte.js';
	import { fileError } from '#lib/files.js';
	import { focusFile } from '#lib/focus.js';
	import Button from '#lib/ui/Button.svelte';
	import DropZone from '#lib/ui/DropZone.svelte';
	import { picked } from '../file-selection.js';
	import { settle } from './settle.js';

	let {
		takeFiles,
		accept,
		most,
		label,
		placeholder,
		example,
		text = $bindable(''),
		onrows,
		onnew
	}: {
		takeFiles: () => TFile[];
		accept: string[];
		/** Rows allowed, not counting headings. */
		most: number;
		label: string;
		placeholder: string;
		/** The list that “Try a sample” starts. */
		example: string;
		text?: string;
		/** Rows as they're typed or opened, or none while the list is empty or can't be read. */
		onrows: (rows: string[][]) => void;
		/** Another list has taken this one's place, so what was chosen for the last one no longer applies. */
		onnew: () => void;
	} = $props();
	const tab: Separator = '\t';
	let separator = $state<Separator>('auto');
	let error = $state<UiMessage>('');
	let status = $state<UiMessage>('');
	/** A file or the sample has been here, so adding a file is no longer what to do first. */
	let started = $state(false);
	/** Cut or damaged before the list got here. They'd print as they show. */
	const damaged = $derived(text.split('\ufffd').length - 1);
	let turn = 0;

	function renew(between: Separator = 'auto') {
		separator = between;
		onnew();
	}

	function start(next: string) {
		turn++;
		status = '';
		text = next;
		started = !!next;
		renew();
	}

	$effect(() => {
		const [input, between] = [text, separator];
		if (!input.trim()) {
			renew();
			onrows([]);
			error = '';
			return;
		}
		return settle(() => {
			try {
				onrows(readRows(input, between, most, 'ditto'));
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
			const rows = await readListFile(file, 'auto', most, 'ditto');
			if (id !== turn) return;
			// Shown as text, so an opened list can be corrected like a typed one.
			const opened = rowsText(rows);
			text = opened.text;
			started = true;
			renew(opened.separator);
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
	variant={started ? 'compact' : 'hero'}
	main={!text.trim()}
	title={started ? tr('Choose another file') : tr('Add a CSV or Excel table')}
	hint={tr('or type and paste below')}
	onfiles={([file]: File[]) => file && void open(picked(file))}
	onreject={(message: string) => (error = message)}
	onsample={started ? undefined : () => start(example)}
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
		onbeforeinput={({ currentTarget: { selectionStart, selectionEnd, value } }) => {
			// Typing or pasting over all of it.
			if (selectionStart === 0 && selectionEnd === value.length) renew();
		}}
		oninput={() => (status = '')}></textarea>
</label>
{#if text || started}
	<div class="row">
		<Button
			variant="ghost"
			icon="x"
			onclick={() => {
				start('');
				void focusFile();
			}}
		>
			{tr('Clear list')}
		</Button>
	</div>
{/if}
{#if error}
	<p role="alert">{tr(error)}</p>
{:else if status}
	<p role="status" class="hint">{tr(status)}</p>
{/if}
{#if damaged}
	<p role="alert">
		{tr('Letters that are damaged in this file: {count}. They show as �.', {
			count: damaged.toLocaleString(language.intl)
		})}
	</p>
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
