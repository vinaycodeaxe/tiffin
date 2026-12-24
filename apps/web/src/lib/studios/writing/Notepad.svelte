<script lang="ts">
	import { language, tr } from '#lib/i18n/messages.svelte.js';
	import { onMount, tick } from 'svelte';
	import { phrase, ToolError, uiLabel, type TFile, type UiMessage } from '@tiffin/core';
	import {
		exportNotes,
		NOTE_LIMITS,
		noteFileName,
		noteSnippet,
		noteTitle,
		searchNotes,
		type Note
	} from '@tiffin/tools/lib/notes';
	import { makeFile } from '@tiffin/tools/lib/util';
	import { readUtf8 } from '@tiffin/tools/security/private-text';
	import { fileError } from '#lib/files.js';
	import { Notebook } from '#lib/stores/notebook.svelte.js';
	import { toasts } from '#lib/stores/toasts.svelte.js';
	import Button from '#lib/ui/Button.svelte';
	import CopyButton from '#lib/ui/CopyButton.svelte';
	import Icon from '#lib/ui/Icon.svelte';
	import { studioDownloads } from '../downloads';

	let { takeFiles }: { takeFiles: () => TFile[] } = $props();
	const book = new Notebook();
	const downloads = studioDownloads();
	let query = $state('');
	let error = $state<UiMessage>('');
	let confirming = $state(false);
	/** Whether the browser promised not to clear this site's data when space runs low. */
	let kept = $state<boolean | null>(null);
	let editor = $state<HTMLTextAreaElement>();
	let picker: HTMLInputElement;
	let list: HTMLElement;

	const found = $derived(searchNotes(book.notes, query));
	const title = (note: Pick<Note, 'text'>) => noteTitle(note) || tr('Empty note');
	const when = $derived(
		new Intl.DateTimeFormat(language.current, { dateStyle: 'medium', timeStyle: 'short' })
	);
	const STATUS = {
		loading: uiLabel('Opening your notes…'),
		saved: uiLabel('Saved in this browser'),
		saving: uiLabel('Saving…'),
		failed: uiLabel('Not saved')
	};

	onMount(() => {
		const stop = book.follow();
		void (async () => {
			await book.load();
			kept = (await navigator.storage?.persisted?.()) ?? null;
			const files = takeFiles();
			if (files.length) await add(files.map((f) => ({ name: f.name, blob: f.blob })));
			else if (!book.notes.length) await book.create();
			else if (matchMedia('(min-width: 800px)').matches) await book.select(book.notes[0]!.id);
		})();
		return () => {
			stop();
			void book.flush();
		};
	});

	async function focusEditor() {
		await tick();
		editor?.focus();
	}
	async function create() {
		query = '';
		await book.create();
		await focusEditor();
	}
	async function open(id: string) {
		await book.select(id);
		await focusEditor();
	}
	async function back() {
		await book.back();
		await tick();
		list.querySelector<HTMLElement>('.items button, button')?.focus();
	}
	async function remove() {
		const note = await book.remove();
		if (note)
			toasts.show(
				{
					kind: 'info',
					title: phrase('Deleted “{title}”', { title: title(note) }),
					action: { label: 'Undo', run: () => void book.restore(note) }
				},
				10_000
			);
		await back();
	}
	async function removeAll() {
		confirming = false;
		await book.removeAll();
		if (!book.problem) toasts.show({ kind: 'success', title: 'All notes deleted' });
		await create();
	}

	async function add(files: { name: string; blob: Blob }[]) {
		error = '';
		try {
			const texts: { name: string; text: string }[] = [];
			for (const { name, blob } of files)
				texts.push({ name, text: await readUtf8(blob, NOTE_LIMITS.file) });
			const { added, skipped } = await book.import(texts);
			if (book.problem) return;
			toasts.show({
				kind: added ? 'success' : 'info',
				title: added
					? phrase(added === 1 ? 'Added {count} note' : 'Added {count} notes', { count: added })
					: 'No new notes in that file',
				body: skipped ? 'Empty notes and notes you already have were left out.' : undefined
			});
			if (added === 1) await book.select(book.notes.find((n) => !n.pinned)!.id);
		} catch (e) {
			error = e instanceof ToolError ? e.detail : fileError(e);
		}
	}
	function save(name: string, type: string, text: string) {
		try {
			downloads.save(makeFile(name, type, text));
		} catch {
			error = uiLabel('Could not start the download. Check the browser’s download settings.');
		}
	}
	async function exportAll() {
		await book.flush();
		const day = new Date().toISOString().slice(0, 10);
		save(`tiffin-notes-${day}.json`, 'application/json', exportNotes(book.notes));
	}
	async function protect() {
		kept = (await navigator.storage?.persist?.()) ?? false;
		toasts.show(
			kept
				? { kind: 'success', title: 'The browser will keep your notes when space runs low' }
				: {
						kind: 'info',
						title: 'Not granted',
						body: 'Browsers usually grant this after you install the app or use it regularly.'
					}
		);
	}
</script>

<svelte:document
	onvisibilitychange={() => {
		if (document.visibilityState === 'hidden') void book.flush();
	}}
/>
<svelte:window
	onpagehide={() => void book.flush()}
	onbeforeunload={(e: BeforeUnloadEvent) => {
		if (!book.unsaved) return;
		void book.flush();
		e.preventDefault();
	}}
/>

<div class="notepad">
	<section class="card notice" aria-label={tr('Where notes are kept')}>
		<Icon name="hard-drive" size={20} />
		<div>
			<p>
				<strong>{tr('Your notes stay only in this browser, on this device.')}</strong>
				{tr(
					'Clearing browsing data or closing a private window deletes notes, and nobody can recover them. Safari can also remove them if you don’t open Tiffin for a week, unless it’s on your Home Screen.'
				)}
			</p>
			{#if kept === false}
				<Button size="sm" variant="ghost" icon="shield" onclick={protect}>
					{tr('Ask the browser to keep them')}
				</Button>
			{/if}
		</div>
	</section>

	{#if error || book.problem}<p role="alert">{tr(error || book.problem)}</p>{/if}
	{#if book.notice}<p class="moved" role="status">{tr(book.notice)}</p>{/if}

	<div class="desk" class:editing={book.openId}>
		<section class="card side" aria-label={tr('Notes')} bind:this={list}>
			<Button variant="primary" icon="plus" full onclick={create}>{tr('New note')}</Button>
			<label class="visually-hidden" for="note-search">{tr('Search notes')}</label>
			<input
				id="note-search"
				class="input"
				type="search"
				autocomplete="off"
				placeholder={tr('Search notes')}
				bind:value={query}
			/>
			<p class="muted small" role="status">
				{#if query.trim()}
					{tr('{count} of {total} notes', { count: found.length, total: book.notes.length })}
				{:else if book.notes.length}
					{tr(book.notes.length === 1 ? '{count} note' : '{count} notes', {
						count: book.notes.length
					})}
				{:else}
					{book.status === 'loading' ? tr(STATUS.loading) : tr('No saved notes yet')}
				{/if}
			</p>
			<ul class="items">
				{#each found as note (note.id)}
					<li>
						<button
							type="button"
							aria-current={note.id === book.openId ? 'true' : undefined}
							onclick={() => open(note.id)}
						>
							<strong dir="auto">
								{#if note.pinned}<Icon name="pin" size={14} label={tr('Pinned')} />{/if}
								{title(note)}
							</strong>
							<span class="muted small snippet" dir="auto">{noteSnippet(note)}</span>
							<span class="muted small">{when.format(note.updated)}</span>
						</button>
					</li>
				{/each}
			</ul>
		</section>

		<section class="card main" aria-label={tr('Open note')}>
			{#if book.openId}
				<div class="tools">
					<span class="back">
						<Button size="sm" variant="ghost" icon="chevron-left" onclick={back}>
							{tr('All notes')}
						</Button>
					</span>
					{#if book.open}
						{@const note = book.open}
						<Button
							size="sm"
							variant="ghost"
							icon={note.pinned ? 'pin-off' : 'pin'}
							aria-pressed={note.pinned}
							onclick={() => book.pin(note)}
						>
							{note.pinned ? tr('Unpin') : tr('Pin')}
						</Button>
					{/if}
					<CopyButton text={book.text} variant="ghost" />
					<Button
						size="sm"
						variant="ghost"
						icon="download"
						disabled={!book.text}
						onclick={() => save(noteFileName(book), 'text/plain', book.text)}
					>
						{tr('Save as text')}
					</Button>
					<Button size="sm" variant="ghost" icon="trash" onclick={remove}>{tr('Delete')}</Button>
				</div>
				<label class="visually-hidden" for="note-text">{tr('Note')}</label>
				<textarea
					id="note-text"
					class="input"
					dir="auto"
					maxlength={NOTE_LIMITS.chars}
					placeholder={tr('Write here. The first line becomes the title.')}
					bind:this={editor}
					value={book.text}
					oninput={(e) => book.edit(e.currentTarget.value)}
					onblur={() => void book.flush()}></textarea>
				<p class="muted small foot">
					<span role="status">
						{book.unsaved || book.open ? tr(STATUS[book.status]) : tr('Saves as you type')}
					</span>
					<span>{tr('{count} characters', { count: book.text.length.toLocaleString() })}</span>
				</p>
			{:else}
				<div class="empty">
					<Icon name="notepad-text" size={32} />
					<p>{tr('Choose a note, or start a new one.')}</p>
				</div>
			{/if}
		</section>
	</div>

	<section class="card backup" aria-labelledby="backup-title">
		<h2 id="backup-title">{tr('Back up or move your notes')}</h2>
		<p class="muted">
			{tr(
				'The backup is a plain file that anyone can read. Open it here in another browser to get your notes back.'
			)}
		</p>
		<div class="tools">
			<Button icon="download" disabled={!book.notes.length} onclick={exportAll}>
				{tr('Export all notes')}
			</Button>
			<Button icon="upload" onclick={() => picker.click()}>{tr('Import notes')}</Button>
			<input
				bind:this={picker}
				type="file"
				hidden
				multiple
				accept=".json,.txt,.md,application/json,text/plain,text/markdown"
				aria-label={tr('Import notes')}
				onchange={(e) => {
					const input = e.currentTarget;
					const files = [...(input.files ?? [])].map((f) => ({ name: f.name, blob: f }));
					input.value = '';
					if (files.length) void add(files);
				}}
			/>
			{#if confirming}
				<span role="alert">
					{tr('Delete all {count} notes for good?', { count: book.notes.length })}
				</span>
				<Button variant="danger" icon="trash" onclick={removeAll}>{tr('Delete all')}</Button>
				<Button variant="ghost" onclick={() => (confirming = false)}>{tr('Cancel')}</Button>
			{:else}
				<Button
					variant="ghost"
					icon="trash"
					disabled={!book.notes.length}
					onclick={() => (confirming = true)}
				>
					{tr('Delete all notes')}
				</Button>
			{/if}
		</div>
	</section>
</div>

<style>
	.notepad,
	.desk,
	.side,
	.main,
	.backup {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: var(--s-4);
		min-width: 0;
	}
	.notice {
		display: flex;
		gap: var(--s-3);
		padding: var(--s-3) var(--s-4);
	}
	.notice :global(svg) {
		flex: none;
	}
	.side,
	.main,
	.backup {
		align-content: start;
		gap: var(--s-3);
		padding: clamp(12px, 2vw, 20px);
	}
	h2 {
		font-size: var(--fs-20);
	}
	.small {
		font-size: var(--fs-12);
	}
	.items {
		display: grid;
		gap: var(--s-1);
		max-height: 60vh;
		margin: 0;
		padding: 2px;
		overflow-y: auto;
		list-style: none;
	}
	.items button {
		display: grid;
		gap: 2px;
		width: 100%;
		padding: var(--s-2) var(--s-3);
		border: 1px solid transparent;
		border-radius: var(--r-input);
		background: none;
		color: var(--text);
		font: inherit;
		text-align: start;
		overflow-wrap: anywhere;
		cursor: pointer;
	}
	.items button:hover {
		background: var(--tile-hover);
	}
	.items button[aria-current] {
		border-color: var(--accent);
		background: var(--tile);
	}
	.snippet {
		overflow: hidden;
		white-space: nowrap;
		text-overflow: ellipsis;
	}
	.tools {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--s-2);
	}
	textarea {
		width: 100%;
		min-height: 52vh;
		font-size: var(--fs-16);
		line-height: 1.6;
		resize: vertical;
	}
	.foot {
		display: flex;
		flex-wrap: wrap;
		justify-content: space-between;
		gap: var(--s-2);
	}
	.empty {
		display: grid;
		place-items: center;
		align-content: center;
		gap: var(--s-2);
		min-height: 40vh;
		color: var(--muted);
	}
	[role='alert'] {
		color: var(--danger);
	}
	.moved {
		padding: var(--s-3);
		border-radius: var(--r-input);
		background: var(--tile);
	}
	@media (max-width: 799.98px) {
		.desk.editing .side,
		.desk:not(.editing) .main {
			display: none;
		}
	}
	@media (min-width: 800px) {
		.desk {
			grid-template-columns: minmax(220px, 300px) minmax(0, 1fr);
			align-items: start;
		}
		.back {
			display: none;
		}
	}
</style>
