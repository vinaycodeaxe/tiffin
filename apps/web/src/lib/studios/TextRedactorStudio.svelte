<script lang="ts">
	import { onDestroy } from 'svelte';
	import { extOf, type TFile, ToolError } from '@tiffin/core';
	import { readUtf8 } from '@tiffin/tools/security/private-text';
	import {
		redact,
		suggestions,
		textLimit,
		type Span,
		type Marker
	} from '@tiffin/tools/security/redact';
	import { fileError } from '#lib/files.js';
	import type { SafeSettings } from '#lib/stores/tool-settings.js';
	import Button from '#lib/ui/Button.svelte';
	import ToolSettings from '#lib/ui/ToolSettings.svelte';
	import PrivacyPanel from './PrivacyPanel.svelte';
	import PrivateDownload from './PrivateDownload.svelte';
	import PrivateFile from './PrivateFile.svelte';

	let { takeFiles }: { takeFiles: () => TFile[] } = $props();
	let area: HTMLTextAreaElement;
	let text = $state('');
	let marker = $state<Marker>('label');
	let matches = $state<ReturnType<typeof suggestions>>([]);
	let reviewed = $state(false);
	let dismissed = $state<number[]>([]);
	let marks = $state<Span[]>([]);
	let result = $state.raw<Awaited<ReturnType<typeof redact>>>();
	let error = $state('');
	let progress = $state('');
	let job = 0;
	const selected = $derived([...marks, ...matches.filter((_, i) => !dismissed.includes(i))]);

	function invalidate() {
		job++;
		progress = error = '';
		result = undefined;
	}

	function edit(input: string) {
		invalidate();
		text = input;
		matches = [];
		marks = [];
		dismissed = [];
		reviewed = false;
	}
	onDestroy(() => edit(''));

	async function load(file: TFile) {
		edit('');
		const id = job;
		progress = 'Reading text…';
		try {
			if (file.type !== 'text/plain' && !['txt', 'log'].includes(extOf(file.name)))
				throw new ToolError('Choose a plain-text file or paste text below.');
			const input = await readUtf8(file.blob, textLimit);
			if (input.startsWith('%PDF-')) throw new ToolError('Use the PDF redaction tool for a PDF.');
			if (id === job) edit(input.replace(/\r\n?/g, '\n'));
		} catch (e) {
			if (id === job) error = fileError(e);
		} finally {
			if (id === job) progress = '';
		}
	}

	function find() {
		invalidate();
		try {
			matches = suggestions(text);
			dismissed = [];
			reviewed = true;
		} catch (e) {
			error = fileError(e);
		}
	}

	function mark() {
		invalidate();
		const { selectionStart: start, selectionEnd: end } = area;
		if (start === end) error = 'Select a passage in the original text first.';
		else if (marks.some((m) => m.start === start && m.end === end))
			error = 'That selection is already marked.';
		else marks = [...marks, { start, end }];
	}

	async function prepare() {
		invalidate();
		const id = job;
		progress = 'Reopening the redacted copy…';
		try {
			const out = await redact(text, selected, marker);
			if (id === job) result = out;
		} catch (e) {
			if (id === job) error = fileError(e);
		} finally {
			if (id === job) progress = '';
		}
	}
</script>

<PrivacyPanel label="Redaction review" onclear={() => edit('')}>
	<PrivateFile
		{takeFiles}
		title="Drop a plain-text file"
		hint="UTF-8, up to 128 KiB. Or paste text below."
		accept={['text/plain', '.txt']}
		onfile={load}
		onreject={(message: string) => {
			edit('');
			error = message;
		}}
	/>
	<label class="task-field">
		Original text
		<textarea
			class="input"
			rows="7"
			bind:this={area}
			value={text}
			oninput={(e) => edit(e.currentTarget.value)}
			autocomplete="off"
			spellcheck="false"
			autocapitalize="off"
			autocorrect="off"
			aria-describedby="redact-hint"></textarea>
	</label>
	<p class="muted" id="redact-hint">
		Review possible emails, phone numbers and IDs. Select any other passage here and mark it.
		Editing the original clears all marks.
	</p>
	<div class="task-actions">
		<Button icon="text-search" disabled={!text || reviewed} onclick={find}>Find suggestions</Button>
		<Button icon="plus" disabled={!text} onclick={mark}>Mark selection</Button>
	</div>
	{#if reviewed || marks.length}
		<p role="status">
			Suggestions: {matches.length} · Dismissed: {dismissed.length} · Manual selections: {marks.length}
		</p>
		<ul class="review-list">
			{#each matches as match, i (match.start)}
				<li class="review-row">
					<span>{match.kind} · <code>{match.text}</code></span>
					<Button
						size="sm"
						onclick={() => {
							invalidate();
							dismissed = dismissed.includes(i)
								? dismissed.filter((n) => n !== i)
								: [...dismissed, i];
						}}
					>
						{dismissed.includes(i) ? 'Restore' : 'Dismiss'} suggestion {i + 1}
					</Button>
				</li>
			{/each}
			{#each marks as span, i (span)}
				<li class="review-row">
					<span>Manual · <code>{text.slice(span.start, span.end)}</code></span>
					<Button
						size="sm"
						onclick={() => {
							invalidate();
							marks = marks.filter((m) => m !== span);
						}}
					>
						Remove mark {i + 1}
					</Button>
				</li>
			{/each}
		</ul>
	{/if}
	<label class="task-field">
		Replacement
		<select class="input" bind:value={marker} onchange={invalidate}>
			<option value="label">[REDACTED]</option>
			<option value="block">Four solid blocks</option>
		</select>
	</label>
	<ToolSettings
		tool="security.text-redactor"
		label="the replacement style"
		values={{ marker }}
		onrestore={(s: SafeSettings) => (marker = s.marker ?? marker)}
	/>
	<div class="task-actions">
		<Button variant="primary" disabled={!selected.length || !!progress} onclick={prepare}>
			Prepare redacted copy
		</Button>
	</div>
	{#if progress}<p role="status">{progress}</p>{/if}
	{#if error}<p role="alert">{error}</p>{/if}
	{#if result}
		<h2>Rechecked copy</h2>
		<p role="status">
			Passages replaced: {result.count}. Remaining suggestions: {result.remaining}, including
			dismissed matches.
		</p>
		<label class="task-field">
			Exported text
			<textarea class="input" rows="6" readonly spellcheck="false" value={result.copy}></textarea>
		</label>
		<p class="muted">Check the whole copy before sharing. Suggestions can miss personal details.</p>
		<PrivateDownload file={result.file} label="Download redacted text" />
	{/if}
</PrivacyPanel>
