<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { messageDetail, type Params, type TFile, type UiMessage } from '@tiffin/core';

	import { closePdfjs, openPdfjs, toViewportRect } from '@tiffin/tools/lib/pdfjs';
	import { findPagePii, parseBoxes, type PdfRect } from '@tiffin/tools/lib/textmap';
	import type { PDFDocumentProxy, PageViewport } from '@tiffin/tools/lib/pdfjs';
	import { assetUrl } from '#lib/paths.js';

	let {
		files,
		params,
		onparams
	}: { files: TFile[]; params: Params; onparams: (p: Params) => void } = $props();

	const SCALE_W = 560;
	interface PageView {
		n: number;
		url: string;
		viewport: PageViewport;
		found: PdfRect[];
	}
	let pages = $state<PageView[]>([]);
	let total = $state(0);
	let error = $state<UiMessage>('');
	let draft = $state<{ page: number; x0: number; y0: number; x1: number; y1: number } | null>(null);

	const manual = $derived(parseBoxes(String(params.boxes ?? '')));
	const foundCount = $derived(pages.reduce((n, p) => n + p.found.length, 0));
	const optsKey = $derived(
		JSON.stringify([params.emails, params.phones, params.ids, params.words, params.password])
	);

	$effect(() => {
		void optsKey;
		const f = files[0];
		if (!f) return;
		let doc: PDFDocumentProxy | null = null;
		const controller = new AbortController();
		const { signal } = controller;
		const urls: string[] = [];
		error = '';
		void (async () => {
			try {
				doc = await openPdfjs(
					new Uint8Array(await f.blob.arrayBuffer()),
					f.name,
					assetUrl,
					String(params.password ?? '') || undefined,
					{ signal }
				);
				if (signal.aborted) return void closePdfjs(doc);
				total = doc.numPages;
				const opts = {
					emails: !!params.emails,
					phones: !!params.phones,
					ids: !!params.ids,
					words: String(params.words ?? '')
						.split(',')
						.map((w) => w.trim())
						.filter(Boolean)
				};
				const next: PageView[] = [];
				for (let n = 1; n <= Math.min(doc.numPages, 30) && !signal.aborted; n++) {
					const page = await doc.getPage(n);
					const base = page.getViewport({ scale: 1 });
					const viewport = page.getViewport({ scale: SCALE_W / base.width });
					const canvas = document.createElement('canvas');
					canvas.width = Math.ceil(viewport.width);
					canvas.height = Math.ceil(viewport.height);
					await page.render({ canvas, viewport }).promise;
					const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/jpeg', 0.8));
					page.cleanup();
					const found = await findPagePii(doc, n, opts);
					if (signal.aborted) return;
					if (!blob) continue;
					const url = URL.createObjectURL(blob);
					urls.push(url);
					next.push({ n, url, viewport, found });
					pages = [...next];
				}
			} catch (e) {
				if (!signal.aborted) error = messageDetail(e);
			}
		})();
		return () => {
			controller.abort();
			for (const u of urls) URL.revokeObjectURL(u);
			if (doc) void closePdfjs(doc);
		};
	});

	function toPdf(p: PageView, x: number, y: number): [number, number] {
		return p.viewport.convertToPdfPoint(x, y) as [number, number];
	}

	function pointer(e: PointerEvent, p: PageView): [number, number] {
		const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
		const sx = p.viewport.width / r.width;
		return [(e.clientX - r.left) * sx, (e.clientY - r.top) * sx];
	}

	function finish(p: PageView) {
		if (!draft || draft.page !== p.n) return;
		const [ax, ay] = toPdf(p, draft.x0, draft.y0);
		const [bx, by] = toPdf(p, draft.x1, draft.y1);
		draft = null;
		const box = {
			page: p.n,
			x: Math.min(ax, bx),
			y: Math.min(ay, by),
			w: Math.abs(bx - ax),
			h: Math.abs(by - ay)
		};
		if (box.w < 3 || box.h < 3) return;
		onparams({
			...params,
			boxes: JSON.stringify([...manual.map(({ page, x, y, w, h }) => ({ page, x, y, w, h })), box])
		});
	}

	function removeManual(index: number) {
		const next = manual
			.filter((_, i) => i !== index)
			.map(({ page, x, y, w, h }) => ({ page, x, y, w, h }));
		onparams({ ...params, boxes: next.length ? JSON.stringify(next) : '' });
	}

	const pct = (v: number, of: number) => `${(v / of) * 100}%`;
</script>

<section class="card assist" aria-label={tr('Redaction preview')}>
	<header>
		<h2 class="eyebrow">
			{tr('Preview · {foundCount} found · {count} marked', { foundCount, count: manual.length })}
		</h2>
		<span class="muted small">
			{tr('Drag on a page to black out an area. Tap a marked box to remove it.')}
		</span>
	</header>
	{#if error}<p class="err">{tr(error)}</p>{/if}
	<div class="pages">
		{#each pages as p (p.n)}
			<figure>
				<div
					class="page"
					role="presentation"
					onpointerdown={(e) => {
						(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
						const [x, y] = pointer(e, p);
						draft = { page: p.n, x0: x, y0: y, x1: x, y1: y };
					}}
					onpointermove={(e) => {
						if (!draft || draft.page !== p.n) return;
						const [x, y] = pointer(e, p);
						draft = { ...draft, x1: x, y1: y };
					}}
					onpointerup={() => finish(p)}
				>
					<img src={p.url} alt={tr('Page {count}', { count: p.n })} draggable="false" />
					{#each p.found as r, i (i)}
						{@const b = toViewportRect(p.viewport, r.x, r.y, r.x + r.w, r.y + r.h)}
						<span
							class="box auto"
							title={tr(r.kind)}
							style:left={pct(b.x, p.viewport.width)}
							style:top={pct(b.y, p.viewport.height)}
							style:width={pct(b.w, p.viewport.width)}
							style:height={pct(b.h, p.viewport.height)}
						></span>
					{/each}
					{#each manual as r, i (i)}
						{#if r.page === p.n}
							{@const b = toViewportRect(p.viewport, r.x, r.y, r.x + r.w, r.y + r.h)}
							<button
								type="button"
								class="box manual"
								aria-label={tr('Remove marked area')}
								onpointerdown={(e) => e.stopPropagation()}
								onclick={() => removeManual(i)}
								style:left={pct(b.x, p.viewport.width)}
								style:top={pct(b.y, p.viewport.height)}
								style:width={pct(b.w, p.viewport.width)}
								style:height={pct(b.h, p.viewport.height)}
							></button>
						{/if}
					{/each}
					{#if draft && draft.page === p.n}
						<span
							class="box drafting"
							style:left={pct(Math.min(draft.x0, draft.x1), p.viewport.width)}
							style:top={pct(Math.min(draft.y0, draft.y1), p.viewport.height)}
							style:width={pct(Math.abs(draft.x1 - draft.x0), p.viewport.width)}
							style:height={pct(Math.abs(draft.y1 - draft.y0), p.viewport.height)}
						></span>
					{/if}
				</div>
				<figcaption class="mono">
					{tr('Page {count}{value}', {
						count: p.n,
						value: p.found.length ? ' ' + tr('· {count} found', { count: p.found.length }) : ''
					})}
				</figcaption>
			</figure>
		{/each}
	</div>
	{#if total > 30}<p class="muted small">
			{tr('Previewing the first 30 of {total} pages — detection runs on every page.', { total })}
		</p>{/if}
</section>

<style>
	.assist {
		padding: var(--s-4);
		display: grid;
		gap: 10px;
	}
	header {
		display: grid;
		gap: 2px;
	}
	.small {
		font-size: var(--fs-12);
	}
	.err {
		color: var(--danger);
	}
	.pages {
		display: grid;
		gap: 16px;
		max-height: 70vh;
		overflow: auto;
	}
	figure {
		margin: 0;
		display: grid;
		gap: 6px;
	}
	.page {
		position: relative;
		touch-action: none;
		cursor: crosshair;
		user-select: none;
		border-radius: 8px;
		overflow: hidden;
		box-shadow: var(--shadow-2);
		background: #fff;
	}
	img {
		width: 100%;
		pointer-events: none;
	}
	.box {
		position: absolute;
		border-radius: 2px;
	}
	.auto {
		background: rgb(0 0 0 / 0.82);
		outline: 1px solid var(--warning);
	}
	.manual {
		background: rgb(0 0 0 / 0.88);
		border: 1px solid var(--accent);
		cursor: pointer;
		padding: 0;
	}
	.drafting {
		background: rgb(0 0 0 / 0.5);
		border: 1px dashed var(--accent);
	}
	figcaption {
		font-size: 11px;
		color: var(--muted);
	}
</style>
