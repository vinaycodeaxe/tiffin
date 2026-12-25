<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { phrase, formatBytes, ToolError, type UiMessage, type TFile } from '@tiffin/core';

	import { layoutPdf, type PaperOptions } from '@tiffin/tools/lib/pdf-paper';
	import type { ReviewPdf } from '@tiffin/tools/lib/pdf-review';
	import { throwIfAborted } from '@tiffin/tools/lib/util';
	import Button from '#lib/ui/Button.svelte';
	import { fileError, openDocument, pagePreview, previewUrl } from './applicants/pdf';
	import { studioDownloads } from './downloads';
	import PdfIntake from './PdfIntake.svelte';

	let { takeFiles }: { takeFiles: () => TFile[] } = $props();
	const downloads = studioDownloads();
	const defaults: PaperOptions = { paper: 'A4', margin: 5, binding: 0, side: 'left' };
	let options = $state({ ...defaults });
	let documents = $state.raw<ReviewPdf[]>([]);
	let result = $state.raw<Awaited<ReturnType<typeof layoutPdf>>>();
	let images = $state.raw<Blob[]>([]);
	let job = $state.raw<AbortController>();
	let status = $state<UiMessage>('');
	let error = $state<UiMessage>('');

	function discard() {
		job?.abort();
		job = result = undefined;
		downloads.reset();
		images = [];
		status = error = '';
	}

	async function preview() {
		const file = documents[0]?.file;
		if (!file) return;
		discard();
		job = new AbortController();
		const { signal } = job;
		status = 'Fitting pages and reopening the copy…';
		try {
			const output = await layoutPdf(file, { ...options }, signal);
			const { doc, close } = await openDocument(output.copy, signal);
			try {
				if (doc.numPages !== output.sheets.length)
					throw new ToolError('Page count mismatch. No download created.');
				const thumbs: Blob[] = [];
				for (let n = 1; n <= doc.numPages; n++) {
					throwIfAborted(signal);
					status = phrase('Previewing page {count} of {numPages}…', {
						count: n,
						numPages: doc.numPages
					});
					thumbs.push(await pagePreview(doc, n, 400));
				}
				throwIfAborted(signal);
				images = thumbs;
				result = output;
				status = phrase('Reopened and previewed all {count} pages · {size}', {
					count: thumbs.length,
					size: formatBytes(output.copy.blob.size)
				});
			} finally {
				await close();
			}
		} catch (e) {
			if (!signal.aborted) {
				result = undefined;
				error = fileError(e);
				status = '';
			}
		} finally {
			if (!signal.aborted) job = undefined;
		}
	}
</script>

<PdfIntake
	{takeFiles}
	bind:documents
	onreset={() => {
		discard();
		options = { ...defaults };
	}}
>
	<h2>{tr('Fit the visible page')}</h2>
	<p class="muted">
		{tr(
			'Every page keeps its own portrait or landscape orientation. Margins shrink the content to fit, without trimming or stretching it. Print copy only: comments and interactive features are not carried over. Hidden content is not redacted.'
		)}
	</p>
	<div class="fields">
		<label>
			{tr('Paper size')}
			<select class="input" bind:value={options.paper} onchange={discard}>
				<option value="original">{tr('Keep each page size')}</option>
				{#each ['A3', 'A4', 'A5'] as size (size)}<option value={size}>{size}</option>{/each}
				<option value="Letter">{tr('US Letter')}</option>
				<option value="Legal">{tr('US Legal')}</option>
			</select>
		</label>
		<label>
			{tr('Margin (mm)')}<input
				class="input"
				type="number"
				min="0"
				max="50"
				step="0.5"
				bind:value={options.margin}
				oninput={discard}
			/>
		</label>
		<label>
			{tr('Extra binding (mm)')}<input
				class="input"
				type="number"
				min="0"
				max="80"
				step="0.5"
				bind:value={options.binding}
				oninput={discard}
			/>
		</label>
		<label>
			{tr('Binding edge')}
			<select class="input" bind:value={options.side} onchange={discard}>
				<option value="left">{tr('Left')}</option>
				<option value="right">{tr('Right')}</option>
				<option value="mirror">{tr('Odd left, even right')}</option>
			</select>
		</label>
	</div>
	<div class="row">
		<Button
			variant={result ? 'secondary' : 'primary'}
			busy={!!job}
			disabled={!!job}
			onclick={preview}
		>
			{tr('Preview all pages')}
		</Button>
		{#if job}<Button onclick={discard}>{tr('Cancel')}</Button>{/if}
		<p role="status">{tr(status)}</p>
	</div>
	{#if error}<p role="alert">{tr(error)}</p>{/if}
	{#if result}
		{@const ready = result}
		<div class="sheets" role="group" aria-label={tr('Reopened pages')}>
			{#each ready.sheets as sheet, index (index)}
				<figure>
					<img
						{@attach previewUrl(images[index]!)}
						alt={tr('Output page {index}', { index: index + 1 })}
					/>
					<figcaption>
						{tr('Page {index} · {sourceWidth} × {sourceHeight} → {width} × {height} pt', {
							index: index + 1,
							sourceWidth: Math.round(sheet.sourceWidth),
							sourceHeight: Math.round(sheet.sourceHeight),
							width: Math.round(sheet.width),
							height: Math.round(sheet.height)
						})}
						<br />{Math.round(sheet.scale * 100)}%{#if options.binding}
							{tr('· binding {value}', { value: sheet.left ? tr('left') : tr('right') })}{/if}
					</figcaption>
				</figure>
			{/each}
		</div>
		<div class="row">
			<Button variant="primary" icon="download" onclick={() => downloads.save(ready.copy)}>
				{tr('Download PDF')}
			</Button>
		</div>
	{/if}
</PdfIntake>

<style>
	.fields,
	.sheets {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(min(100%, 200px), 1fr));
		gap: var(--s-3);
	}
	label {
		display: grid;
		gap: var(--s-1);
		min-width: 0;
	}
	.input {
		min-width: 0;
	}
	.sheets {
		background: var(--tile);
		border-radius: var(--r-input);
		padding: var(--s-3);
	}
	figure {
		display: grid;
		gap: var(--s-2);
		align-content: start;
		margin: 0;
		text-align: center;
		font-size: var(--fs-14);
	}
	img {
		width: 100%;
		height: 260px;
		object-fit: contain;
	}
</style>
