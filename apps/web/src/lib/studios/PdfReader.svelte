<script lang="ts">
	import { phrase, type UiMessage, type TFile } from '@tiffin/core';

	import { tr } from '#lib/i18n/messages.svelte.js';

	import type { PDFDocumentProxy } from '@tiffin/tools/lib/pdfjs';
	import type { ReviewPdf } from '@tiffin/tools/lib/pdf-review';
	import { pageText } from '@tiffin/tools/pdf/to-text.run';
	import Button from '#lib/ui/Button.svelte';
	import PdfIntake from './PdfIntake.svelte';
	import { fileError, openDocument, pagePreview, previewUrl } from './applicants/pdf';

	let { takeFiles }: { takeFiles: () => TFile[] } = $props();
	let documents = $state.raw<ReviewPdf[]>([]);
	let pdf = $state.raw<PDFDocumentProxy>();
	let image = $state.raw<Blob>();
	let pages = $state.raw<string[]>([]);
	let page = $state(1);
	const count = $derived(pdf?.numPages ?? 0);
	let query = $state('');
	let hit = $state(0);
	let zoom = $state(100);
	let status = $state<UiMessage>('');
	let error = $state<UiMessage>('');
	let previewError = $state<UiMessage>('');
	let stage = $state<HTMLDialogElement>();
	let slides = $state<HTMLDivElement>();
	let presenting = $state(false);
	let fallback = $state(false);
	let enteredFullscreen = false;
	let job = $state.raw<AbortController>();

	function clear() {
		job?.abort();
		job = undefined;
		exit();
		pdf = image = undefined;
		pages = [];
		page = 1;
		hit = 0;
		zoom = 100;
		query = error = previewError = status = '';
	}

	async function open(file: TFile) {
		const controller = new AbortController();
		job = controller;
		const { signal } = controller;
		try {
			const { doc } = await openDocument(file, signal);
			if (signal.aborted) return;
			pdf = doc;
			const text: string[] = [];
			let length = 0;
			for (let n = 1; n <= doc.numPages; n++) {
				status = phrase('Reading text layer · {count} of {numPages}', {
					count: n,
					numPages: doc.numPages
				});
				const { lines } = await pageText(doc, n);
				if (signal.aborted) return;
				const content = lines.join('\n').trim();
				length += content.length;
				if (length > 1_000_000) {
					status =
						'Text layer exceeds one million characters. Search is unavailable; page navigation still works.';
					return;
				}
				text.push(content);
			}
			pages = text;
			status = length
				? ''
				: 'No text layer found. Search needs a PDF with text; scans can still be presented.';
		} catch (e) {
			if (!signal.aborted) {
				status = '';
				error = pdf ? 'The text layer could not be read. Search is unavailable.' : fileError(e);
			}
		}
	}

	$effect(() => {
		const file = documents[0]?.file;
		if (file) void open(file);
	});

	$effect(() => {
		if (!pdf) return;
		const controller = new AbortController();
		const { signal } = controller;
		image = undefined;
		previewError = '';
		void pagePreview(pdf, page, 2200, { signal, staticOnly: true }).then(
			(blob) => {
				if (!signal.aborted) image = blob;
			},
			(e: unknown) => {
				if (!signal.aborted) previewError = fileError(e);
			}
		);
		return () => controller.abort();
	});

	const term = $derived(query.trim());
	const matches = $derived.by(() => {
		const found: { page: number; start: number; end: number }[] = [];
		if (!term) return found;
		const literal = new RegExp(term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'giu');
		for (const [i, text] of pages.entries()) {
			for (const match of text.matchAll(literal)) {
				found.push({ page: i + 1, start: match.index, end: match.index + match[0].length });
				if (found.length === 1000) return found;
			}
		}
		return found;
	});
	const current = $derived(matches[hit]);

	function find(index: number) {
		if (!matches.length) return;
		hit = (index + matches.length) % matches.length;
		page = matches[hit]!.page;
	}

	function go(n: number) {
		if (Number.isInteger(n) && n >= 1 && n <= count) page = n;
	}

	function keys(e: KeyboardEvent) {
		if (!pdf || e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return;
		if (
			e.target instanceof HTMLElement &&
			e.target.closest('input,textarea,select,[contenteditable=true]')
		)
			return;
		if (!presenting && document.querySelector('dialog[open]')) return;
		switch (e.key) {
			case 'ArrowLeft':
			case 'PageUp':
				go(page - 1);
				break;
			case 'ArrowRight':
			case 'PageDown':
				go(page + 1);
				break;
			case 'Home':
				go(1);
				break;
			case 'End':
				go(count);
				break;
			case 'Escape':
				if (!presenting) return;
				exit();
				break;
			default:
				return;
		}
		e.preventDefault();
	}

	async function present() {
		if (!stage || !slides) return;
		presenting = true;
		stage.showModal();
		fallback = !document.fullscreenEnabled || !!document.fullscreenElement;
		if (!fallback) {
			try {
				// Fullscreening the document can put its fixed navigation above a modal in WebKit.
				await slides.requestFullscreen();
				enteredFullscreen = document.fullscreenElement === slides;
				fallback = !enteredFullscreen;
				if (!presenting) exit();
			} catch {
				fallback = true;
			}
		}
	}

	function exit() {
		presenting = false;
		if (enteredFullscreen && document.fullscreenElement === slides)
			void document.exitFullscreen().catch(() => {
				if (document.fullscreenElement === slides)
					error = 'Use the browser controls to exit full screen.';
			});
		enteredFullscreen = false;
		if (stage?.open) stage.close();
	}
</script>

<svelte:window onkeydown={keys} />
<svelte:document
	onfullscreenchange={() => {
		if (enteredFullscreen && document.fullscreenElement !== slides) exit();
	}}
/>

{#snippet controls()}
	<Button
		size="sm"
		icon="chevron-left"
		disabled={page <= 1}
		onclick={() => go(page - 1)}
		aria-label={tr('Previous page')}
	>
		{tr('Previous')}
	</Button>
	<span role="status">{tr('Page {page} of {count}', { page, count })}</span>
	<Button
		size="sm"
		iconRight="chevron-right"
		disabled={page >= count}
		onclick={() => go(page + 1)}
		aria-label={tr('Next page')}
	>
		{tr('Next')}
	</Button>
{/snippet}

{#snippet slide()}
	{#if previewError}<p role="alert">
			{tr('Could not display page {page}. {previewError}', {
				page,
				previewError: tr(previewError)
			})}
		</p>
	{:else if image}<img {@attach previewUrl(image)} alt={tr('PDF page {page}', { page })} />
	{:else}<p role="status">{tr('Rendering page {page}…', { page })}</p>{/if}
{/snippet}

<PdfIntake {takeFiles} bind:documents readOnly onreset={clear}>
	<p class="muted">
		{tr(
			'Read-only page images and selectable text. No interactive forms, links or scripts. Use the arrow keys, Page Up, Page Down, Home and End. Escape exits presentation.'
		)}
	</p>
	{#if error}<p role="alert">{tr(error)}</p>{/if}
	{#if status}<p role="status">{tr(status)}</p>{/if}
	{#if pdf}
		<div class="row">
			{@render controls()}
			<label>
				{tr('Go to page')}
				<select class="input" bind:value={page}>
					{#each Array(count) as _, i (i)}<option value={i + 1}>{i + 1}</option>{/each}
				</select>
			</label>
			<label>
				{tr('Zoom')}
				<select class="input" bind:value={zoom}>
					{#each [75, 100, 125, 150, 200] as size (size)}<option value={size}>
							{size}%
						</option>{/each}
				</select>
			</label>
			<Button variant="primary" icon="presentation" onclick={present}>{tr('Present')}</Button>
		</div>
		{#if pages.some(Boolean)}
			<div class="row">
				<label class="search">
					{tr('Find in text')}
					<input
						class="input"
						type="search"
						maxlength="256"
						autocomplete="off"
						spellcheck="false"
						value={query}
						oninput={(e) => {
							query = e.currentTarget.value;
							find(0);
						}}
						onkeydown={(e) => {
							if (e.key === 'Enter') {
								e.preventDefault();
								find(hit + (e.shiftKey ? -1 : 1));
							}
						}}
					/>
				</label>
				{#if term}
					<p role="status">
						{matches.length
							? tr('Match {value} of {count}{value2} · page {page}', {
									value: hit + 1,
									count: matches.length,
									value2: matches.length === 1000 ? ' ' + tr('(limit)') : '',
									page: current?.page
								})
							: tr('No matches')}
					</p>
					<Button size="sm" disabled={!matches.length} onclick={() => find(hit - 1)}>
						{tr('Previous match')}
					</Button>
					<Button size="sm" disabled={!matches.length} onclick={() => find(hit + 1)}>
						{tr('Next match')}
					</Button>
				{/if}
			</div>
		{/if}
		{@const text = pages[page - 1]}
		{#if current && current.page === page && text}
			<p class="snippet">
				{text.slice(Math.max(0, current.start - 70), current.start)}<mark>
					{text.slice(current.start, current.end)}
				</mark>{text.slice(current.end, current.end + 70)}
			</p>
		{/if}
		<!-- svelte-ignore a11y_no_noninteractive_tabindex (scrollable page at higher zoom) -->
		<div
			class="viewer"
			role="region"
			aria-label={tr('Page preview')}
			tabindex="0"
			style:--zoom="{zoom}%"
		>
			{#if !presenting}{@render slide()}{/if}
		</div>
		{#if text}<details>
				<summary>{tr('Page {page} text', { page })}</summary>
				<pre>{text}</pre>
			</details>
		{:else if text === ''}<p class="muted">{tr('No selectable text on this page.')}</p>{/if}
		<dialog aria-label={tr('PDF presentation')} bind:this={stage} onclose={exit}>
			<div class="slides" bind:this={slides}>
				{#if presenting}
					<div class="screen">{@render slide()}</div>
					<div class="row">
						{@render controls()}
						<Button size="sm" onclick={exit}>{tr('Exit presentation')}</Button>
						{#if fallback}<span>{tr('In-window view · full screen unavailable')}</span>{/if}
					</div>
				{/if}
			</div>
		</dialog>
	{/if}
</PdfIntake>

<style>
	label {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: var(--s-2);
		font-size: var(--fs-14);
	}
	.search {
		flex: 1 1 200px;
	}
	.search input {
		flex: 1;
		min-width: 140px;
	}
	.snippet,
	pre {
		background: var(--tile);
		padding: var(--s-2);
		border-radius: var(--r-input);
		white-space: pre-wrap;
	}
	.viewer {
		overflow: auto;
		max-height: 78vh;
		min-height: 240px;
		background: var(--tile);
		text-align: center;
	}
	.viewer img {
		width: var(--zoom);
		max-width: none;
		height: auto;
	}
	summary {
		min-height: 44px;
		cursor: pointer;
	}
	dialog[open] {
		width: 100%;
		max-width: none;
		height: 100dvh;
		max-height: none;
		padding: 0;
		border: none;
	}
	.slides {
		display: grid;
		grid-template-rows: minmax(0, 1fr) auto;
		grid-template-columns: minmax(0, 1fr);
		height: 100%;
		background: #111;
		color: #fff;
	}
	.screen {
		display: grid;
		place-items: center;
		grid-template: minmax(0, 1fr) / minmax(0, 1fr);
		min-height: 0;
	}
	.screen img {
		width: 100%;
		height: 100%;
		object-fit: contain;
		min-height: 0;
	}
	dialog .row {
		justify-content: center;
		padding: var(--s-2);
		font-size: var(--fs-14);
	}
</style>
