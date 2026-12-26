<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { onDestroy } from 'svelte';
	import { extOf, ToolError, uiLabel, type TFile, type UiMessage } from '@tiffin/core';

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
	/** A file has been here, so adding one is no longer what to do first. */
	let started = $state(false);
	let marker = $state<Marker>('label');
	let matches = $state<ReturnType<typeof suggestions>>([]);
	let reviewed = $state(false);
	let dismissed = $state<number[]>([]);
	let marks = $state<Span[]>([]);
	let result = $state.raw<Awaited<ReturnType<typeof redact>>>();
	let error = $state<UiMessage>('');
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
		started = true;
		const id = job;
		progress = uiLabel('Reading text…');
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
		progress = uiLabel('Reopening the redacted copy…');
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

<PrivacyPanel
	label={tr('Redaction review')}
	onclear={text || started || error
		? () => {
				edit('');
				started = false;
			}
		: undefined}
>
	<PrivateFile
		{takeFiles}
		variant={started ? 'compact' : 'hero'}
		main={!text}
		title={started ? tr('Choose another file') : tr('Add a {formats} file', { formats: 'TXT' })}
		hint={tr('UTF-8, up to 128 KiB. Or paste text below.')}
		accept={['text/plain', '.txt']}
		onfile={load}
		onreject={(message: string) => {
			edit('');
			error = message;
		}}
	/>
	<label class="task-field">
		{tr('Original text')}
		<textarea
			dir="auto"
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
		{tr(
			'Review possible emails, phone numbers and IDs. Select any other passage here and mark it. Editing the original clears all marks.'
		)}
	</p>
	<div class="task-actions">
		<Button
			icon="text-search"
			variant={reviewed || selected.length ? 'secondary' : 'primary'}
			disabled={!text || reviewed}
			onclick={find}
		>
			{tr('Find suggestions')}
		</Button>
		<Button icon="plus" disabled={!text} onclick={mark}>{tr('Mark selection')}</Button>
	</div>
	{#if reviewed || marks.length}
		<p role="status">
			{tr('Suggestions: {count} · Dismissed: {count2} · Manual selections: {count3}', {
				count: matches.length,
				count2: dismissed.length,
				count3: marks.length
			})}
		</p>
		<ul class="review-list">
			{#each matches as match, i (match.start)}
				<li class="review-row">
					<span>{tr(match.kind)} · <code>{match.text}</code></span>
					<Button
						size="sm"
						onclick={() => {
							invalidate();
							dismissed = dismissed.includes(i)
								? dismissed.filter((n) => n !== i)
								: [...dismissed, i];
						}}
					>
						{tr('{value} suggestion {index}', {
							value: dismissed.includes(i) ? tr('Restore') : tr('Dismiss'),
							index: i + 1
						})}
					</Button>
				</li>
			{/each}
			{#each marks as span, i (span)}
				<li class="review-row">
					<span>{tr('Manual ·')} <code>{text.slice(span.start, span.end)}</code></span>
					<Button
						size="sm"
						onclick={() => {
							invalidate();
							marks = marks.filter((m) => m !== span);
						}}
					>
						{tr('Remove mark {index}', { index: i + 1 })}
					</Button>
				</li>
			{/each}
		</ul>
	{/if}
	{#if text}
		<label class="task-field">
			{tr('Replacement')}
			<select class="input" bind:value={marker} onchange={invalidate}>
				<option value="label">{tr('[REDACTED]')}</option>
				<option value="block">{tr('Four solid blocks')}</option>
			</select>
		</label>
	{/if}
	<!-- Hidden, not removed: a saved style applies once, not again with every text. -->
	<div hidden={!text}>
		<ToolSettings
			tool="security.text-redactor"
			label={tr('the replacement style')}
			values={{ marker }}
			onrestore={(s: SafeSettings) => (marker = s.marker ?? marker)}
		/>
	</div>
	{#if text}
		<div class="task-actions">
			<Button
				variant={result ? 'secondary' : 'primary'}
				disabled={!selected.length || !!progress}
				onclick={prepare}
			>
				{tr('Prepare redacted copy')}
			</Button>
		</div>
	{/if}
	{#if progress}<p role="status">{tr(progress)}</p>{/if}
	{#if error}<p role="alert">{tr(error)}</p>{/if}
	{#if result}
		<h2>{tr('Rechecked copy')}</h2>
		<p role="status">
			{tr(
				'Passages replaced: {count}. Remaining suggestions: {remaining}, including dismissed matches.',
				{ count: result.count, remaining: result.remaining }
			)}
		</p>
		<label class="task-field">
			{tr('Exported text')}
			<textarea dir="auto" class="input" rows="6" readonly spellcheck="false" value={result.copy}
			></textarea>
		</label>
		<p class="muted">
			{tr('Check the whole copy before sharing. Suggestions can miss personal details.')}
		</p>
		<PrivateDownload file={result.file} label={tr('Download redacted text')} />
	{/if}
</PrivacyPanel>
