<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import {
		formatPageRanges,
		parsePageRanges,
		phrase,
		messageDetail,
		uiLabel,
		type Params,
		type TFile,
		type UiMessage
	} from '@tiffin/core';

	import { findBlankPages, type BlankCheck } from '@tiffin/tools/lib/pdf-blank';
	import { openPdfjs, closePdfjs } from '@tiffin/tools/lib/pdfjs';
	import type { PDFDocumentProxy } from '@tiffin/tools/lib/pdfjs';
	import { loadError } from '#lib/offline.js';
	import { assetUrl } from '#lib/paths.js';
	import Button from '#lib/ui/Button.svelte';
	import Icon from '#lib/ui/Icon.svelte';
	import { drawThumbs } from './pdf-thumbs';

	let {
		files,
		params,
		onparams
	}: { files: TFile[]; params: Params; onparams: (p: Params) => void } = $props();

	let thumbs = $state<string[]>([]);
	let count = $state(0);
	let error = $state<UiMessage>('');
	let dragFrom = $state<number | null>(null);

	const op = $derived(String(params.operation ?? 'rotate'));
	const angle = $derived(Number(params.angle ?? 90));
	const duplicate = $derived(op === 'duplicate');
	const secret = $derived(String(params.password ?? '') || undefined);
	const selectable = $derived(['rotate', 'delete', 'extract', 'duplicate'].includes(op));
	const removing = $derived(op === 'delete' || op === 'blank');
	const blankCheck = $derived(String(params.blankCheck ?? 'scans') as BlankCheck);
	/** Undefined while looking for them. */
	let blank = $state.raw<number[]>();
	let looking = $state<UiMessage>('');

	/** Order (reorder mode) or selection (other modes) as zero-based indices. */
	const chosen = $derived.by(() => {
		if (!count) return [] as number[];
		try {
			return parsePageRanges(String(params.pages ?? 'all'), count);
		} catch {
			return [];
		}
	});
	const order = $derived(
		op === 'reorder'
			? [
					...chosen,
					...Array.from({ length: count }, (_, i) => i).filter((i) => !chosen.includes(i))
				]
			: []
	);

	function toRanges(idx: number[]): string {
		const sorted = [...new Set(idx)].sort((a, b) => a - b);
		const parts: string[] = [];
		for (let i = 0; i < sorted.length; i++) {
			let j = i;
			while (j + 1 < sorted.length && sorted[j + 1] === sorted[j]! + 1) j++;
			parts.push(i === j ? `${sorted[i]! + 1}` : `${sorted[i]! + 1}-${sorted[j]! + 1}`);
			i = j;
		}
		return parts.join(', ') || 'all';
	}

	function toggle(i: number) {
		if (!selectable) return;
		const all =
			String(params.pages ?? 'all')
				.trim()
				.toLowerCase() === 'all';
		const current = all ? [] : chosen;
		const next = current.includes(i) ? current.filter((p) => p !== i) : [...current, i];
		onparams({ ...params, pages: next.length ? toRanges(next) : 'all' });
	}

	function drop(to: number) {
		if (dragFrom === null || op !== 'reorder') return;
		const next = [...order];
		const [m] = next.splice(dragFrom, 1);
		next.splice(to, 0, m!);
		dragFrom = null;
		onparams({ ...params, pages: next.map((i) => i + 1).join(',') });
	}

	$effect(() => {
		const f = files[0];
		const review = duplicate;
		const password = review ? undefined : secret;
		if (!f) return;
		let doc: PDFDocumentProxy | null = null;
		const controller = new AbortController();
		let cancelled = false;
		thumbs = [];
		count = 0;
		error = '';
		void (async () => {
			try {
				if (review) {
					const { reviewPdf, requireEditable } = await import('@tiffin/tools/lib/pdf-review');
					requireEditable(await reviewPdf(f, controller.signal));
				}
				doc = await openPdfjs(
					new Uint8Array(await f.blob.arrayBuffer()),
					f.name,
					assetUrl,
					password,
					{ signal: controller.signal, strict: review }
				);
				if (cancelled) return void closePdfjs(doc);
				count = doc.numPages;
				await drawThumbs(doc, controller.signal, (url) => (thumbs = [...thumbs, url]));
			} catch (e) {
				if (!cancelled) error = loadError(e, messageDetail(e));
			}
		})();
		return () => {
			cancelled = true;
			controller.abort();
			for (const t of thumbs) URL.revokeObjectURL(t);
			if (doc) void closePdfjs(doc);
		};
	});

	// Mark the pages “Remove blank pages” would take out, found the same way.
	$effect(() => {
		const f = files[0];
		const [password, check] = [secret, blankCheck];
		blank = undefined;
		looking = '';
		if (!f || op !== 'blank') return;
		const controller = new AbortController();
		const { signal } = controller;
		looking = uiLabel('Looking for blank pages…');
		void findBlankPages(f, {
			check,
			password,
			assetUrl,
			signal,
			onpage: (count, numPages) =>
				(looking = phrase('Checking page {count} of {numPages}', { count, numPages }))
		})
			.then((found) => {
				if (!signal.aborted) blank = found.blank;
			})
			.catch((e: unknown) => {
				if (!signal.aborted) error = loadError(e, messageDetail(e));
			})
			.finally(() => {
				if (!signal.aborted) looking = '';
			});
		return () => controller.abort();
	});

	const isChosen = (i: number) =>
		op === 'blank'
			? !!blank?.includes(i)
			: String(params.pages ?? 'all')
					.trim()
					.toLowerCase() !== 'all' && chosen.includes(i);
</script>

<section class="card assist" aria-label={tr('Pages')}>
	<header>
		<h2 class="eyebrow">{count ? tr('{count} pages', { count }) : tr('Pages')}</h2>
		<span class="muted small">
			{#if op === 'reorder'}{tr('Drag pages into the new order')}{:else if selectable}{tr(
					'Tap pages to select ({pages})',
					{ pages: String(params.pages ?? 'all') }
				)}{:else}{tr('Preview')}{/if}
		</span>
	</header>
	{#if op === 'duplicate' && count}
		<p role="status">
			{tr('{count} selected · {value} pages after duplication', {
				count: chosen.length,
				value: count + chosen.length * Number(params.copies ?? 1)
			})}
		</p>
	{/if}
	{#if op === 'blank' && count}
		<div class="found">
			<p role="status">
				{#if looking}
					{tr(looking)}
				{:else if blank?.length === count}
					{tr('Every page looks blank, so none would be removed.')}
				{:else if blank?.length}
					{tr('{count} blank page(s) to remove: {pages}', {
						count: blank.length,
						pages: formatPageRanges(blank)
					})}
				{:else if blank}
					{tr('No blank pages found.')}
				{/if}
			</p>
			<!-- Page numbers found in one PDF would take out other pages of the next. -->
			{#if blank?.length && blank.length < count && files.length === 1}
				{@const pages = formatPageRanges(blank)}
				<Button
					size="sm"
					icon="pencil"
					onclick={() => onparams({ ...params, operation: 'delete', pages })}
				>
					{tr('Change the selection')}
				</Button>
			{/if}
		</div>
	{/if}
	{#if error}<p class="err">{tr(error)}</p>{/if}
	<ol class="grid">
		{#each op === 'reorder' ? order : Array.from({ length: thumbs.length }, (_, i) => i) as i, pos (i)}
			{#if thumbs[i]}
				<li>
					<button
						type="button"
						class="page"
						class:sel={isChosen(i)}
						class:del={removing && isChosen(i)}
						draggable={op === 'reorder'}
						ondragstart={() => (dragFrom = pos)}
						ondragover={(e) => op === 'reorder' && e.preventDefault()}
						ondrop={(e) => {
							e.preventDefault();
							drop(pos);
						}}
						onclick={() => toggle(i)}
						aria-pressed={isChosen(i)}
						aria-label={tr('Page {index}', { index: i + 1 })}
					>
						<img
							src={thumbs[i]}
							alt=""
							style:transform={op === 'rotate' && isChosen(i) ? `rotate(${angle}deg)` : undefined}
						/>
						{#if removing && isChosen(i)}<span class="x">
								<Icon name="trash" size={18} />
							</span>{/if}
					</button>
					<span class="num mono">{i + 1}</span>
				</li>
			{/if}
		{/each}
	</ol>
</section>

<style>
	.assist {
		padding: var(--s-4);
		display: grid;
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
	.found {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
		font-size: var(--fs-14);
	}
	.grid {
		list-style: none;
		margin: 0;
		padding: 0;
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(96px, 1fr));
		gap: 12px;
		max-height: 520px;
		overflow: auto;
	}
	li {
		display: grid;
		gap: 4px;
		justify-items: center;
	}
	.page {
		position: relative;
		display: grid;
		place-items: center;
		width: 100%;
		aspect-ratio: 3 / 4;
		padding: 6px;
		border-radius: 10px;
		border: 2px solid var(--line);
		background: var(--tile);
		cursor: pointer;
		transition:
			border-color var(--t-micro) var(--ease),
			transform var(--t-micro) var(--ease);
	}
	.page:hover {
		border-color: var(--line-strong);
	}
	.page.sel {
		border-color: var(--accent);
		box-shadow: var(--glow);
	}
	.page.del img {
		opacity: 0.35;
	}
	img {
		max-width: 100%;
		max-height: 100%;
		box-shadow: var(--shadow-1);
		transition: transform var(--t-panel) var(--ease-spring);
		background: #fff;
	}
	.x {
		position: absolute;
		color: var(--danger);
	}
	.num {
		font-size: 11px;
		color: var(--muted);
	}
</style>
