<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { onMount, tick } from 'svelte';
	import { phrase, renameFile, type UiMessage, type TFile } from '@tiffin/core';

	import type { PDFDocumentProxy } from '@tiffin/tools/lib/pdfjs';
	import { download } from '#lib/files.js';
	import { link } from '#lib/paths.js';
	import Button from '#lib/ui/Button.svelte';
	import CopyButton from '#lib/ui/CopyButton.svelte';
	import DropZone from '#lib/ui/DropZone.svelte';
	import Icon from '#lib/ui/Icon.svelte';
	import Segmented from '#lib/ui/Segmented.svelte';
	import { fileError, openDocument, pagePreview, previewUrl } from './applicants/pdf';
	import { readPages, resumeExample } from './applicants/resume';

	let { takeFiles }: { takeFiles: () => TFile[] } = $props();
	let loaded = $state.raw<{
		name: string;
		doc: PDFDocumentProxy;
		pages: Awaited<ReturnType<typeof readPages>>;
	}>();
	let index = $state(0);
	let view = $state<'page' | 'text'>('page');
	let image = $state.raw<Blob>();
	let progress = $state<UiMessage>('');
	let error = $state<UiMessage>('');
	let renderError = $state<UiMessage>('');
	let job: AbortController | undefined;
	let heading: HTMLHeadingElement | undefined = $state();
	const current = $derived(loaded?.pages[index]);
	const sparse = $derived(loaded?.pages.flatMap((p, i) => (p.sparse ? [i + 1] : [])) ?? []);
	const text = $derived(
		loaded?.pages
			.map((p) => p.text)
			.join('\n\n')
			.trim() ?? ''
	);

	onMount(() => {
		const [file] = takeFiles();
		if (file) void read(file);
		return clear;
	});

	function clear() {
		job?.abort();
		job = undefined;
		loaded = image = undefined;
		index = 0;
		view = 'page';
		progress = error = renderError = '';
	}

	async function read(input: TFile | 'scan' | 'text') {
		clear();
		job = new AbortController();
		const { signal } = job;
		progress = 'Opening PDF…';
		try {
			const file = typeof input === 'string' ? await resumeExample(input === 'scan') : input;
			if (signal.aborted) return;
			const { doc } = await openDocument(file, signal);
			const pages = await readPages(
				doc,
				signal,
				(n) =>
					(progress = phrase('Reading page {count} of {numPages}…', {
						count: n,
						numPages: doc.numPages
					}))
			);
			if (!signal.aborted) loaded = { name: file.name, doc, pages };
		} catch (e) {
			if (signal.aborted) return;
			clear();
			error = fileError(e);
		} finally {
			if (!signal.aborted) {
				progress = '';
				await tick();
				if (!signal.aborted && document.activeElement === document.body) heading?.focus();
			}
		}
	}

	$effect(() => {
		const pdf = loaded?.doc;
		const page = index + 1;
		image = undefined;
		renderError = '';
		if (!pdf) return;
		let stale = false;
		void pagePreview(pdf, page).then(
			(blob) => {
				if (!stale) image = blob;
			},
			(e: unknown) => {
				if (!stale) renderError = fileError(e);
			}
		);
		return () => {
			stale = true;
		};
	});

	function saveText() {
		if (!loaded || !text) return;
		download({
			name: renameFile(loaded.name, { ext: 'txt' }),
			type: 'text/plain',
			blob: new Blob([text], { type: 'text/plain;charset=utf-8' })
		});
	}
</script>

<section class="card studio" aria-label={tr('Résumé preview')}>
	<DropZone
		title={tr('Choose a résumé PDF')}
		accept={['application/pdf']}
		multiple={false}
		onfiles={([file]: File[]) => {
			if (file) void read({ name: file.name, type: file.type, blob: file });
		}}
	>
		{#snippet children(choose)}
			<div class="picker" class:empty={!loaded && !progress}>
				{#if progress}
					<span role="status">{tr(progress)}</span>
					<Button
						onclick={() => {
							clear();
							error = 'Cancelled. Choose another PDF when ready.';
						}}
					>
						{tr('Cancel')}
					</Button>
				{:else}
					<div class="name">
						<h2 tabindex="-1" bind:this={heading}>
							{loaded?.name ?? tr('Drop your résumé PDF here')}
						</h2>
						{#if !loaded}
							<p class="muted">{tr('Up to 50 MB and 100 pages · Not saved to the shelf')}</p>
						{/if}
					</div>
					<div class="row">
						<Button icon="folder-open" variant="primary" onclick={choose}>
							{loaded ? tr('Check revised PDF') : tr('Choose PDF')}
						</Button>
						{#if loaded}<Button variant="ghost" icon="x" onclick={clear}>{tr('Clear')}</Button>{/if}
					</div>
				{/if}
			</div>
		{/snippet}
	</DropZone>
	{#if error}<p class="warning" role="alert">{tr(error)}</p>{/if}
	{#if loaded && current}
		<div class="row spread">
			{#if loaded.pages.length > 1}
				<label class="row">
					{tr('Page')}
					<select class="input" bind:value={index}>
						{#each loaded.pages as p, i (i)}
							<option value={i}>
								{tr('{index} of {count}{value}', {
									index: i + 1,
									count: loaded.pages.length,
									value: p.sparse ? ' ' + tr('· Review') : ''
								})}
							</option>
						{/each}
					</select>
				</label>
			{/if}
			<p role="status" class:warning={current.sparse} class:found={!current.sparse}>
				{#if !current.text}
					{tr('No text found on page {index}. It may be a scan.', { index: index + 1 })}
				{:else if current.sparse}
					{tr('Very little text on page {index} (under 40 letters or numbers).', {
						index: index + 1
					})}
				{:else}
					<Icon name="scan-text" size={17} />
					{tr('Text found on page {index}', { index: index + 1 })}
				{/if}
			</p>
			<div class="row">
				<CopyButton {text} label={tr('Copy all text')} />
				<Button icon="file-down" size="sm" disabled={!text} onclick={saveText}>
					{tr('Download text')}
				</Button>
			</div>
		</div>
		{#if sparse.length}
			<p class="advice">
				<strong>
					{tr('Review {value} {value2}.', {
						value: sparse.length === 1 ? tr('page') : tr('pages'),
						value2: sparse.join(', ')
					})}
				</strong>
				{tr('For a scan, try')} <a href={link('/tools/ocr-pdf')}>{tr('OCR PDF')}</a>{tr(
					', then check the result here. OCR never runs automatically.'
				)}
			</p>
		{/if}
		<div class="toggle">
			<Segmented
				label={tr('View')}
				bind:value={view}
				options={[
					{ value: 'page', label: 'PDF page' },
					{ value: 'text', label: 'Extracted text' }
				]}
			/>
		</div>
		<div class="panes">
			<section class:inactive={view !== 'page'} aria-label={tr('PDF page')}>
				<h3 class="eyebrow">{tr('PDF page {index}', { index: index + 1 })}</h3>
				{#if renderError}
					<p class="warning" role="alert">{tr(renderError)}</p>
				{:else if image}
					<img
						{@attach previewUrl(image)}
						alt={tr('Rendered PDF page {index}', { index: index + 1 })}
					/>
				{:else}
					<p role="status">{tr('Rendering page…')}</p>
				{/if}
			</section>
			<section class:inactive={view !== 'text'} aria-label={tr('Extracted text')}>
				<h3 class="eyebrow">{tr('Extracted text · Page {index}', { index: index + 1 })}</h3>
				{#if current.text}
					<pre>{current.text}</pre>
				{:else}
					<p class="muted">
						{tr('No text layer to compare. Text visible in a picture is not selectable.')}
					</p>
				{/if}
			</section>
		</div>
	{/if}
	{#if !progress}
		<div class="row">
			<span class="muted">{tr('Compare the sample CV:')}</span>
			<Button size="sm" icon="file-text" onclick={() => read('text')}>
				{tr('Readable example')}
			</Button>
			<Button size="sm" icon="scan-text" onclick={() => read('scan')}>{tr('Example scan')}</Button>
		</div>
	{/if}
	<div class="guide">
		<h2>{tr('What to look for')}</h2>
		<p>
			{tr(
				'Read the text from top to bottom. Are your contact details intact, headings in order and dates beside the right experience?'
			)}
		</p>
		<p class="muted">
			{tr('This is Tiffin’s extraction, not a prediction of a hiring decision. For a DOCX, use')}
			<a href={link('/tools/word-to-pdf')}>
				{tr('Word to PDF')}
			</a>
			{tr('first.')}
		</p>
	</div>
</section>

<style>
	.studio {
		display: grid;
		gap: var(--s-4);
		padding: clamp(14px, 2vw, 24px);
		grid-template-columns: minmax(0, 1fr);
	}
	.picker,
	.row {
		display: flex;
		flex-wrap: wrap;
		gap: var(--s-2);
		align-items: center;
	}
	.picker,
	.spread {
		justify-content: space-between;
	}
	.picker {
		padding: var(--s-3);
	}
	.empty {
		flex-direction: column;
		padding: var(--s-6) var(--s-3);
		text-align: center;
		gap: var(--s-4);
	}
	.name {
		overflow-wrap: anywhere;
	}
	h2 {
		font-size: var(--fs-20);
	}
	h3 {
		margin-bottom: var(--s-3);
	}
	.muted {
		font-size: var(--fs-14);
	}
	.advice,
	.guide {
		padding: var(--s-4);
		background: var(--tile);
		border-radius: var(--r-tile);
		overflow-wrap: anywhere;
	}
	.guide {
		display: grid;
		gap: var(--s-2);
	}
	.input {
		width: auto;
	}
	.warning,
	.advice strong {
		color: var(--warning);
	}
	.found {
		color: var(--local);
	}
	.found :global(svg) {
		display: inline-block;
		vertical-align: middle;
	}
	.panes {
		display: grid;
		gap: var(--s-4);
	}
	.panes section {
		min-width: 0;
		padding: var(--s-3);
		background: var(--tile);
		border-radius: var(--r-tile);
	}
	img {
		width: 100%;
		display: block;
	}
	pre {
		white-space: pre-wrap;
		overflow-wrap: anywhere;
		margin: 0;
		line-height: 1.65;
		font-size: var(--fs-14);
	}
	a {
		text-decoration: underline;
	}
	@media (max-width: 759px) {
		.inactive {
			display: none;
		}
	}
	@media (min-width: 760px) {
		.panes {
			grid-template-columns: repeat(2, minmax(0, 1fr));
		}
		.toggle {
			display: none;
		}
	}
</style>
