<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import {
		formatPageRanges,
		messageDetail,
		phrase,
		uiLabel,
		type Params,
		type UiMessage
	} from '@tiffin/core';
	import { findBlankPages, type BlankCheck } from '@tiffin/tools/lib/pdf-blank';
	import {
		blankParts,
		bookmarkParts,
		everyParts,
		leftOut,
		partName,
		rangeParts,
		type Bookmark,
		type PartPlan
	} from '@tiffin/tools/lib/pdf-parts';
	import { closePdfjs, openPdfjs, type PDFDocumentProxy } from '@tiffin/tools/lib/pdfjs';
	import { loadError } from '#lib/offline.js';
	import { assetUrl } from '#lib/paths.js';
	import Button from '#lib/ui/Button.svelte';
	import type { AssistProps } from './assist';
	import { drawThumbs } from './pdf-thumbs';

	let { files, params, onparams }: AssistProps = $props();

	const file = $derived(files[0]);
	const mode = $derived(String(params.mode ?? 'ranges'));
	const secret = $derived(String(params.password ?? '') || undefined);
	const check = $derived(String(params.blankCheck ?? 'scans') as BlankCheck);

	let thumbs = $state<string[]>([]);
	let count = $state(0);
	let error = $state<UiMessage>('');
	/** Found when their mode is chosen; undefined while looking. */
	let bookmarks = $state.raw<Bookmark[]>();
	let blanks = $state.raw<number[]>();
	let looking = $state<UiMessage>('');
	let problem = $state<UiMessage>('');

	$effect(() => {
		const f = file;
		const password = secret;
		if (!f) return;
		const controller = new AbortController();
		const { signal } = controller;
		const urls: string[] = [];
		let doc: PDFDocumentProxy | null = null;
		thumbs = [];
		count = 0;
		error = '';
		void (async () => {
			try {
				const data = new Uint8Array(await f.blob.arrayBuffer());
				doc = await openPdfjs(data, f.name, assetUrl, password, { signal });
				if (signal.aborted) return void closePdfjs(doc);
				count = doc.numPages;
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

	// Look for bookmarks or blank pages with the code that will split at them.
	$effect(() => {
		const f = file;
		const password = secret;
		const [wanted, level] = [mode, check];
		bookmarks = blanks = undefined;
		looking = problem = '';
		if (!f || (wanted !== 'bookmarks' && wanted !== 'blank')) return;
		const controller = new AbortController();
		const { signal } = controller;
		looking =
			wanted === 'blank' ? uiLabel('Looking for blank pages…') : uiLabel('Reading the bookmarks…');
		void (async () => {
			try {
				if (wanted === 'blank') {
					const { blank } = await findBlankPages(f, {
						check: level,
						password,
						assetUrl,
						signal,
						onpage: (count, numPages) =>
							(looking = phrase('Checking page {count} of {numPages}', { count, numPages }))
					});
					if (!signal.aborted) blanks = blank;
				} else {
					const [{ loadPdf }, { topBookmarks }] = await Promise.all([
						import('@tiffin/tools/lib/pdf'),
						import('@tiffin/tools/lib/pdf-split')
					]);
					const bytes = new Uint8Array(await f.blob.arrayBuffer());
					const { marks } = topBookmarks(await loadPdf(bytes, f.name, password));
					if (!signal.aborted) bookmarks = marks;
				}
			} catch (e) {
				if (!signal.aborted) problem = loadError(e, messageDetail(e));
			} finally {
				if (!signal.aborted) looking = '';
			}
		})();
		return () => controller.abort();
	});

	const plan = $derived.by((): PartPlan[] => {
		if (!count) return [];
		try {
			if (mode === 'every') return everyParts(Number(params.every) || 1, count);
			if (mode === 'bookmarks') return bookmarkParts(bookmarks ?? [], count);
			if (mode === 'blank')
				return blanks ? blankParts(blanks, count, Number(params.blankRun) || 1).parts : [];
			return mode === 'ranges' ? rangeParts(String(params.ranges ?? ''), count) : [];
		} catch {
			// Being typed.
			return [];
		}
	});
	const missing = $derived(plan.length ? leftOut(plan, count) : []);
	const summary = $derived(
		[
			tr(plan.length === 1 ? 'Makes {count} file' : 'Makes {count} files', { count: plan.length }),
			...(missing.length ? [tr('Left out: {pages}', { pages: formatPageRanges(missing) })] : [])
		].join(' · ')
	);
	/** The first file each page goes into, and the pages that start one. */
	const owner = $derived.by(() => {
		const map: Record<number, number> = {};
		plan.forEach((part, k) => part.pages.forEach((page) => (map[page] ??= k)));
		return map;
	});
	const starts = $derived(new Map(plan.map((part, k) => [part.pages[0], k])));
	const style = $derived(mode === 'ranges' || mode === 'every' ? 'pages' : 'number');
	const nothing = $derived(
		looking || problem || error || !count
			? ''
			: mode === 'bookmarks' && plan.length < 2
				? uiLabel('No bookmarks to split at. Try page ranges or file size.')
				: mode === 'blank' && plan.length < 2 && !missing.length
					? uiLabel(
							'No blank pages to split at. Try page ranges, or change what counts as blank in More options.'
						)
					: ''
	);

	/** Files from these first pages on, each up to the next. */
	function startAt(pages: number[]) {
		const first = [...new Set([0, ...pages])].sort((a, b) => a - b);
		const ranges = first.map((page, i) => {
			const next = first[i + 1];
			if (next === undefined) return `${page + 1}-`;
			return next === page + 1 ? `${next}` : `${page + 1}-${next}`;
		});
		onparams({ ...params, ranges: ranges.join(', ') } satisfies Params);
	}

	function toggle(page: number) {
		const first = plan.map((part) => Math.min(...part.pages));
		startAt(first.includes(page) ? first.filter((p) => p !== page) : [...first, page]);
	}

	/** Take over what was found, to correct it by hand. */
	function adjust() {
		const ranges = plan.map((part) => formatPageRanges(part.pages)).join(', ');
		onparams({ ...params, mode: 'ranges', ranges });
	}
</script>

<section class="card assist" aria-label={tr('Files to make')}>
	<header>
		<h2 class="eyebrow">{count ? tr('{count} pages', { count }) : tr('Pages')}</h2>
		<span class="muted small" role="status">
			{#if looking}
				{tr(looking)}
			{:else if plan.length}
				{summary}
			{:else if mode === 'size' && count}
				{tr('Each file takes as many pages as fit')}
			{/if}
		</span>
	</header>
	{#if error || problem}<p class="err">{tr(error || problem)}</p>{/if}
	{#if nothing}<p class="note">{tr(nothing)}</p>{/if}
	{#if mode === 'ranges' && count > 1}
		<p class="muted small">{tr('Select a page to start a new file there')}</p>
	{/if}
	{#if files.length > 1}
		<p class="muted small">
			{tr('Showing “{name}”. The same settings split the other PDFs.', { name: file?.name })}
		</p>
	{/if}

	<!-- svelte-ignore a11y_no_noninteractive_tabindex (keyboard scrolling when the pages aren't buttons) -->
	<div class="scroll" role="group" aria-label={tr('Pages')} tabindex="0">
		<ol class="grid">
			{#each thumbs as src, i (i)}
				{@const opens = starts.get(i)}
				{@const blank = mode === 'blank' && blanks?.includes(i)}
				<li
					class:alt={(owner[i] ?? 0) % 2 === 1}
					class:out={plan.length > 0 && owner[i] === undefined}
				>
					<span class="tag mono" class:none={opens === undefined}>
						{#if opens !== undefined}{tr('File {number}', { number: opens + 1 })}{/if}
					</span>
					{#if mode === 'ranges' && i > 0}
						<button
							type="button"
							class="page"
							aria-pressed={opens !== undefined}
							aria-label={tr('Start a new file at page {page}', { page: i + 1 })}
							onclick={() => toggle(i)}
						>
							<img {src} alt="" />
						</button>
					{:else}
						<span class="page">
							<img {src} alt={tr('Page {index}', { index: i + 1 })} />
							{#if blank}<span class="blank">{tr('Blank')}</span>{/if}
						</span>
					{/if}
					<span class="num mono" aria-hidden="true">{i + 1}</span>
				</li>
			{/each}
		</ol>
	</div>

	{#if file && plan.length > 1}
		<!-- svelte-ignore a11y_no_noninteractive_tabindex (keyboard scrolling for long lists) -->
		<ol class="names" tabindex="0" aria-label={tr('File names')}>
			{#each plan.slice(0, 200) as part, i (i)}
				<li>
					<span class="name"><bdi>{partName(file.name, part, i, plan.length, style)}</bdi></span>
					<span class="muted mono small">
						{tr(part.pages.length === 1 ? 'page {pages}' : 'pages {pages}', {
							pages: formatPageRanges(part.pages)
						})}
					</span>
				</li>
			{/each}
		</ol>
		{#if mode !== 'ranges' && files.length === 1}
			<div>
				<Button size="sm" icon="pencil" onclick={adjust}>{tr('Adjust as page ranges')}</Button>
			</div>
		{/if}
	{/if}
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
		color: var(--warning);
		font-size: var(--fs-14);
	}
	.scroll {
		max-height: 520px;
		overflow: auto;
		border-radius: 12px;
	}
	.grid {
		list-style: none;
		margin: 0;
		padding: 2px;
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(96px, 1fr));
		gap: 12px 8px;
	}
	.grid li {
		display: grid;
		gap: 4px;
		justify-items: center;
		align-content: end;
	}
	.tag {
		justify-self: start;
		padding: 1px 8px;
		border-radius: 999px;
		background: var(--primary-soft);
		color: var(--accent);
		font-size: 11px;
	}
	.tag.none {
		visibility: hidden;
	}
	.page {
		position: relative;
		display: grid;
		place-items: center;
		width: 100%;
		aspect-ratio: 3 / 4;
		padding: 6px;
		border-radius: 10px;
		border: 2px solid color-mix(in srgb, var(--accent) 45%, var(--line));
		background: var(--tile);
	}
	.alt .page {
		border-color: var(--line-strong);
		background: var(--tile-hover);
	}
	.out .page {
		border-style: dashed;
		border-color: var(--line-strong);
	}
	.out img {
		opacity: 0.35;
	}
	button.page {
		cursor: pointer;
		transition: border-color var(--t-micro) var(--ease);
	}
	button.page:hover,
	button.page[aria-pressed='true'] {
		border-color: var(--accent);
	}
	button.page[aria-pressed='true'] {
		box-shadow: var(--glow);
	}
	img {
		max-width: 100%;
		max-height: 100%;
		box-shadow: var(--shadow-1);
		background: #fff;
	}
	.blank {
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
	.names {
		list-style: none;
		margin: 0;
		padding: 0;
		display: grid;
		gap: 4px;
		max-height: 200px;
		overflow: auto;
		border-radius: 12px;
	}
	.names li {
		display: flex;
		flex-wrap: wrap;
		justify-content: space-between;
		gap: 2px 12px;
		padding: 6px 10px;
		border-radius: 8px;
		background: var(--tile);
		font-size: var(--fs-14);
	}
	.name {
		min-width: 0;
		overflow-wrap: anywhere;
	}
</style>
