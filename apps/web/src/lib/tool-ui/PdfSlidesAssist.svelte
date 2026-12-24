<script lang="ts">
	import { page } from '$app/state';
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { formatPageRanges, parsePageRanges, type UiMessage } from '@tiffin/core';
	import { closePdfjs, openPdfjs, type PDFDocumentProxy } from '@tiffin/tools/lib/pdfjs';
	import { slideSize } from '@tiffin/tools/lib/pptx';
	import { loadError } from '#lib/offline.js';
	import { assetUrl } from '#lib/paths.js';
	import { catalogue } from '#lib/catalogue.js';
	import { ui } from '#lib/stores/ui.svelte.js';
	import Button from '#lib/ui/Button.svelte';
	import type { AssistProps } from './assist';
	import { drawThumbs } from './pdf-thumbs';

	let { files, params, tool }: AssistProps = $props();

	const file = $derived(files[0]);
	const editable = $derived(params.mode !== 'pictures');
	const secret = $derived(String(params.password ?? '') || undefined);

	let thumbs = $state<string[]>([]);
	let pages = $state<{ width: number; height: number; text: boolean }[]>([]);
	let count = $state(0);
	let error = $state<UiMessage>('');

	$effect(() => {
		const f = file;
		const password = secret;
		if (!f) return;
		const controller = new AbortController();
		const { signal } = controller;
		const urls: string[] = [];
		let doc: PDFDocumentProxy | null = null;
		thumbs = [];
		pages = [];
		count = 0;
		error = '';
		void (async () => {
			try {
				const data = new Uint8Array(await f.blob.arrayBuffer());
				doc = await openPdfjs(data, f.name, assetUrl, password, { signal });
				if (signal.aborted) return void closePdfjs(doc);
				count = doc.numPages;
				const read: typeof pages = [];
				for (let n = 1; n <= doc.numPages && !signal.aborted; n++) {
					const page = await doc.getPage(n);
					const { width, height } = page.getViewport({ scale: 1 });
					const items = (await page.getTextContent()).items as { str?: string }[];
					const letters = items.reduce((sum, item) => sum + (item.str?.trim().length ?? 0), 0);
					read.push({ width, height, text: letters >= 3 });
				}
				if (signal.aborted) return;
				pages = read;
				await drawThumbs(doc, signal, (url) => {
					urls.push(url);
					thumbs = [...urls];
				});
			} catch (e) {
				if (!signal.aborted) error = loadError(e);
			}
		})();
		return () => {
			controller.abort();
			for (const url of urls) URL.revokeObjectURL(url);
			if (doc) void closePdfjs(doc);
		};
	});

	const chosen = $derived.by((): number[] => {
		if (!pages.length) return [];
		try {
			return parsePageRanges(String(params.pages ?? '') || 'all', pages.length);
		} catch {
			// Being typed.
			return pages.map((_, i) => i);
		}
	});
	const included = $derived(new Set(chosen));
	const textless = $derived(chosen.filter((i) => !pages[i]?.text));
	const size = $derived(chosen.length ? slideSize(chosen.map((i) => pages[i]!)) : null);
	const cm = (points: number) => ((points / 72) * 2.54).toFixed(1);
	const summary = $derived.by(() => {
		if (!size) return '';
		const { width, height } = size;
		const shape = [16 / 9, 4 / 3].findIndex((ratio) => Math.abs(width / height - ratio) < 0.01);
		return [
			tr(chosen.length === 1 ? 'Makes {count} slide' : 'Makes {count} slides', {
				count: chosen.length
			}),
			tr('{width} × {height} cm', { width: cm(width), height: cm(height) }),
			...(shape < 0 ? [] : [['16:9', '4:3'][shape]])
		].join(' · ');
	});

	async function recognise() {
		const cat = await catalogue().catch((e: unknown) => void (error = loadError(e)));
		const ocr = cat?.registry.get('pdf.ocr');
		if (cat && ocr)
			void ui.openWithFiles(cat.toolHref(ocr, page.params.lang), files, ocr, tool?.id);
	}
</script>

<section class="card assist" aria-label={tr('Slides to make')}>
	<header>
		<h2 class="eyebrow">{count ? tr('{count} pages', { count }) : tr('Pages')}</h2>
		<span class="muted small" role="status">
			{#if size}
				{summary}
			{:else if count}
				{tr('Reading the pages…')}
			{/if}
		</span>
	</header>
	{#if error}<p class="err">{tr(error)}</p>{/if}
	{#if editable && textless.length}
		<div class="note">
			<p>
				{textless.length === chosen.length
					? tr('This PDF has no text to edit, so its slides will be pictures.')
					: tr('Page(s) {pages} have no text to edit, so they’ll be pictures.', {
							pages: formatPageRanges(textless)
						})}
				{tr('If they’re scans, OCR PDF can read the text first.')}
			</p>
			<Button size="sm" icon="scan-text" onclick={recognise}>{tr('Open in OCR PDF')}</Button>
		</div>
	{/if}
	{#if files.length > 1}
		<p class="muted small">
			{tr('Showing “{name}”. Every PDF becomes its own presentation.', { name: file?.name })}
		</p>
	{/if}
	<!-- svelte-ignore a11y_no_noninteractive_tabindex (keyboard scrolling) -->
	<div class="scroll" role="group" aria-label={tr('Pages')} tabindex="0">
		<ol class="grid">
			{#each thumbs as src, i (i)}
				<li class:out={!included.has(i)}>
					<span class="page">
						<img {src} alt={tr('Page {index}', { index: i + 1 })} />
						{#if editable && pages[i] && !pages[i].text}
							<span class="tag">{tr('No text')}</span>
						{/if}
					</span>
					<span class="num mono" aria-hidden="true">{i + 1}</span>
				</li>
			{/each}
		</ol>
	</div>
</section>

<style>
	.assist {
		padding: var(--s-4);
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: 10px;
	}
	header {
		display: flex;
		justify-content: space-between;
		align-items: baseline;
		gap: 8px;
		flex-wrap: wrap;
	}
	.small {
		font-size: var(--fs-12);
	}
	.err {
		color: var(--danger);
		font-size: var(--fs-14);
	}
	.note {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 8px 12px;
		font-size: var(--fs-14);
	}
	.note p {
		flex: 1 1 260px;
		color: var(--warning);
	}
	.scroll {
		max-height: 420px;
		overflow: auto;
		border-radius: 12px;
	}
	.grid {
		list-style: none;
		margin: 0;
		padding: 2px;
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(116px, 1fr));
		gap: 12px 8px;
	}
	li {
		display: grid;
		gap: 4px;
		justify-items: center;
		align-content: end;
	}
	.page {
		position: relative;
		display: grid;
		place-items: center;
		width: 100%;
		min-height: 80px;
		padding: 6px;
		border-radius: 10px;
		border: 1px solid var(--line-strong);
		background: var(--tile);
	}
	.out .page {
		border-style: dashed;
	}
	.out img {
		opacity: 0.35;
	}
	img {
		max-width: 100%;
		max-height: 150px;
		box-shadow: var(--shadow-1);
		background: #fff;
	}
	.tag {
		position: absolute;
		padding: 2px 8px;
		border-radius: 999px;
		background: var(--surface);
		border: 1px solid var(--line-strong);
		font-size: var(--fs-12);
	}
	.num {
		font-size: 11px;
		color: var(--muted);
	}
</style>
