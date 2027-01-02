<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { onMount } from 'svelte';
	import {
		phrase,
		accepts,
		ToolError,
		messageDetail,
		type UiMessage,
		type TFile
	} from '@tiffin/core';

	import { toTFile } from '#lib/stores/shelf.svelte.js';
	import Button from '#lib/ui/Button.svelte';
	import DropZone from '#lib/ui/DropZone.svelte';
	import type { Intake } from './stills.svelte.js';

	let {
		takeFiles,
		accept,
		label,
		value,
		maxBytes,
		limitInput = false,
		inspect = false,
		example,
		exampleLabel = 'Try a practice puzzle',
		readLinks,
		onvalue
	}: Intake & {
		label: string;
		value: string;
		maxBytes: number;
		limitInput?: boolean;
		inspect?: boolean;
		example?: string;
		exampleLabel?: UiMessage;
		/** Turns pasted HTML into a text that also names the addresses behind its links. */
		readLinks?: (html: string) => string;
		onvalue: (content: string) => void;
	} = $props();
	let loading = $state(false);
	let error = $state<UiMessage>('');
	let version = 0;

	function change(text: string) {
		version++;
		loading = false;
		error = '';
		onvalue(text);
	}

	function edit(input: HTMLTextAreaElement) {
		const text = input.value;
		if (
			limitInput &&
			(text.length > maxBytes || new TextEncoder().encode(text).length > maxBytes)
		) {
			input.value = value;
			change(value);
			error = phrase('Text unchanged. Use up to {value} KB of UTF-8 text.', {
				value: maxBytes / 1000
			});
			return;
		}
		change(text);
	}

	async function read(list: (File | TFile)[]) {
		change('');
		const id = version;
		loading = true;
		try {
			if (list.length !== 1) throw new ToolError('Open one text file at a time.');
			const input = list[0]!;
			const file = 'blob' in input ? input : await toTFile(input);
			if (!accepts(accept, file.type))
				throw new ToolError('Choose a UTF-8 text file or paste plain text.');
			if (file.blob.size > maxBytes)
				throw new ToolError(
					phrase('Use up to {value} KB of UTF-8 text.', { value: maxBytes / 1000 })
				);
			const data = await file.blob.arrayBuffer();
			if (id !== version) return;
			// The inspector must also be able to show the BOM and whitespace-only files.
			const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: inspect }).decode(data);
			if (!inspect && text.includes('\0'))
				throw new ToolError('This looks like binary data. Choose a UTF-8 text file.');
			if (!(inspect ? text : text.trim())) throw new ToolError('This file has no text to use.');
			onvalue(text);
		} catch (e) {
			if (version === id)
				error =
					e instanceof ToolError ? messageDetail(e) : 'Could not read this file as UTF-8 text.';
		} finally {
			if (version === id) loading = false;
		}
	}

	function paste(event: ClipboardEvent) {
		const data = event.clipboardData;
		const html = data?.getData('text/html') ?? '';
		if (readLinks && /<a\s[^>]*href/i.test(html)) {
			event.preventDefault();
			const box = event.currentTarget as HTMLTextAreaElement;
			box.setRangeText(readLinks(html), box.selectionStart, box.selectionEnd, 'end');
			edit(box);
			return;
		}
		// Cells copied from a spreadsheet bring a picture of themselves along. The text is what counts.
		const picture = [...(data?.files ?? [])].every((file) => file.type.startsWith('image/'));
		if (!picture || !data?.getData('text/plain')) filesFromEditor(event);
	}

	function filesFromEditor(event: ClipboardEvent | DragEvent) {
		const transfer = 'clipboardData' in event ? event.clipboardData : event.dataTransfer;
		if (!transfer?.files.length) return;
		event.preventDefault();
		void read([...transfer.files]);
	}

	onMount(() => {
		const files = takeFiles();
		if (files.length) void read(files);
		return () => {
			version++;
		};
	});
</script>

<div class="fields">
	<label>
		{label}
		<textarea
			dir="auto"
			class="input"
			rows="9"
			autocomplete="off"
			autocapitalize="off"
			spellcheck="false"
			placeholder={tr('Type or paste plain text here')}
			{value}
			oninput={(e) => edit(e.currentTarget)}
			ondragover={(e) => {
				if (e.dataTransfer?.types.includes('Files')) e.preventDefault();
			}}
			ondrop={filesFromEditor}
			onpaste={paste}></textarea>
	</label>
	<DropZone
		{accept}
		paste
		title={tr('Text file')}
		onfiles={read}
		onreject={limitInput
			? (message: string) => {
					change('');
					error = message;
				}
			: undefined}
	>
		{#snippet children(choose)}
			<div class="row">
				<Button icon="file-text" onclick={choose}>{tr('Open text file')}</Button>
				{#if example}
					<Button icon="play" onclick={() => change(example)}>
						{tr(exampleLabel)}
					</Button>
				{/if}
				<Button variant="ghost" icon="x" onclick={() => change('')}>
					{loading ? tr('Cancel') : tr('Clear')}
				</Button>
				<span class="hint" role="status">
					{#if loading}
						{tr('Opening…')}
					{:else}
						<span class="with-mouse">
							{tr('Drop a UTF-8 file to replace the text · {value} KB maximum', {
								value: maxBytes / 1000
							})}
						</span>
						<span class="with-touch">
							{tr('Use up to {value} KB of UTF-8 text.', { value: maxBytes / 1000 })}
						</span>
					{/if}
				</span>
			</div>
		{/snippet}
	</DropZone>
	{#if error}<p role="alert">{tr(error)}</p>{/if}
</div>

<style>
	.row {
		padding: var(--s-3);
	}
</style>
