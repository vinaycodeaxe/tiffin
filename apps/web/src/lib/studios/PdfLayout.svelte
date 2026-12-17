<script lang="ts">
	import { formatBytes, ToolError, type TFile } from '@tiffin/core';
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
	let status = $state('');
	let error = $state('');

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
					status = `Previewing page ${n} of ${doc.numPages}…`;
					thumbs.push(await pagePreview(doc, n, 400));
				}
				throwIfAborted(signal);
				images = thumbs;
				result = output;
				status = `Reopened and previewed all ${thumbs.length} pages · ${formatBytes(output.copy.blob.size)}`;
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
	<h2>Fit the visible page</h2>
	<p class="muted">
		Every page keeps its own portrait or landscape orientation. Margins shrink the content to fit,
		without trimming or stretching it. Print copy only: comments and interactive features are not
		carried over. Hidden content is not redacted.
	</p>
	<div class="fields">
		<label>
			Paper size
			<select class="input" bind:value={options.paper} onchange={discard}>
				<option value="original">Keep each page size</option>
				{#each ['A3', 'A4', 'A5', 'Letter', 'Legal'] as size (size)}<option value={size}>
						{size}
					</option>{/each}
			</select>
		</label>
		<label>
			Margin (mm)<input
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
			Extra binding (mm)<input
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
			Binding edge
			<select class="input" bind:value={options.side} onchange={discard}>
				<option value="left">Left</option>
				<option value="right">Right</option>
				<option value="mirror">Odd left, even right</option>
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
			Preview all pages
		</Button>
		{#if job}<Button onclick={discard}>Cancel</Button>{/if}
		<p role="status">{status}</p>
	</div>
	{#if error}<p role="alert">{error}</p>{/if}
	{#if result}
		{@const ready = result}
		<div class="sheets" role="group" aria-label="Reopened pages">
			{#each ready.sheets as sheet, index (index)}
				<figure>
					<img {@attach previewUrl(images[index]!)} alt="Output page {index + 1}" />
					<figcaption>
						Page {index + 1} · {Math.round(sheet.sourceWidth)} × {Math.round(sheet.sourceHeight)} → {Math.round(
							sheet.width
						)} × {Math.round(sheet.height)} pt
						<br />{Math.round(sheet.scale * 100)}%{#if options.binding}
							· binding {sheet.left ? 'left' : 'right'}{/if}
					</figcaption>
				</figure>
			{/each}
		</div>
		<div class="row">
			<Button variant="primary" icon="download" onclick={() => downloads.save(ready.copy)}>
				Download PDF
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
