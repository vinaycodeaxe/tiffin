<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { parsePageRanges, messageDetail, type UiMessage } from '@tiffin/core';

	import {
		areaMargins,
		autoMargins,
		contentBounds,
		imageRegion,
		MM,
		parseArea,
		type Margins
	} from '@tiffin/tools/lib/pdf-crop';
	import { closePdfjs, openPdfjs, type PDFDocumentProxy } from '@tiffin/tools/lib/pdfjs';
	import { assetUrl } from '#lib/paths.js';
	import type { AssistProps } from './assist';

	let { files, params, onparams, tool }: AssistProps = $props();
	const region = $derived(tool?.ui === 'pdf-region');
	const area = $derived(region ? imageRegion(params) : parseArea(String(params.area ?? '')));

	const WIDTH = 240;
	interface Thumb {
		page: number;
		url: string;
		display: { width: number; height: number };
		auto: { x: number; y: number; w: number; h: number; iw: number; ih: number } | null;
	}
	let thumbs = $state<Thumb[]>([]);
	let error = $state<UiMessage>('');
	let count = $state(0);
	const mode = $derived(String(params.mode ?? 'margins'));
	const requestedPages = $derived(String(params.pages ?? 'all'));
	const secret = $derived(String(params.password ?? '') || undefined);

	$effect(() => {
		const f = files[0];
		const password = secret;
		const range = requestedPages;
		const snapshot = region;
		if (!f) return;
		const controller = new AbortController();
		const { signal } = controller;
		let doc: PDFDocumentProxy | null = null;
		const urls: string[] = [];
		error = '';
		thumbs = [];
		count = 0;
		void (async () => {
			try {
				if (snapshot) {
					const { reviewPdf } = await import('@tiffin/tools/lib/pdf-review');
					await reviewPdf(f, signal);
				}
				doc = await openPdfjs(
					new Uint8Array(await f.blob.arrayBuffer()),
					f.name,
					assetUrl,
					snapshot ? undefined : password,
					{ signal, strict: snapshot }
				);
				if (signal.aborted) return void closePdfjs(doc);
				count = doc.numPages;
				let pages: number[];
				try {
					pages = parsePageRanges(range, doc.numPages);
				} catch (e) {
					if (snapshot) throw e;
					pages = [0];
				}
				const next: Thumb[] = [];
				for (const i of pages.slice(0, 4)) {
					if (signal.aborted) return;
					const page = await doc.getPage(i + 1);
					const base = page.getViewport({ scale: 1 });
					const viewport = page.getViewport({
						scale: Math.min(WIDTH / base.width, 600 / base.height)
					});
					const canvas = document.createElement('canvas');
					canvas.width = Math.ceil(viewport.width);
					canvas.height = Math.ceil(viewport.height);
					const g = canvas.getContext('2d', { willReadFrequently: true });
					if (!g) continue;
					g.fillStyle = '#ffffff';
					g.fillRect(0, 0, canvas.width, canvas.height);
					await page.render({ canvas, viewport }).promise;
					const pixels = g.getImageData(0, 0, canvas.width, canvas.height);
					const bounds = contentBounds(pixels.data, canvas.width, canvas.height);
					const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/jpeg', 0.8));
					page.cleanup();
					canvas.width = canvas.height = 0;
					if (signal.aborted) return;
					if (!blob) continue;
					const url = URL.createObjectURL(blob);
					urls.push(url);
					next.push({
						page: i + 1,
						url,
						display: { width: base.width, height: base.height },
						auto: bounds ? { ...bounds, iw: pixels.width, ih: pixels.height } : null
					});
				}
				if (!signal.aborted) thumbs = next;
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

	function marginsFor(t: Thumb): Margins | null {
		if (mode === 'auto') {
			if (!t.auto) return null;
			const { iw, ih, ...b } = t.auto;
			return autoMargins(b, iw, ih, t.display, Number(params.padding ?? 4) * MM);
		}
		if (mode === 'area') {
			return area ? areaMargins(area, t.display) : null;
		}
		const mm = (k: string) => Number(params[k] ?? 10) * MM;
		return { top: mm('top'), right: mm('right'), bottom: mm('bottom'), left: mm('left') };
	}

	/** Inset of the kept area, in % of the thumbnail. */
	function inset(t: Thumb): string | null {
		const m = marginsFor(t);
		if (!m) return null;
		const pct = (v: number, total: number) => `${Math.max(0, Math.min(100, (v / total) * 100))}%`;
		return `${pct(m.top, t.display.height)} ${pct(m.right, t.display.width)} ${pct(m.bottom, t.display.height)} ${pct(m.left, t.display.width)}`;
	}

	// Dragging on the first page draws the area to keep.
	let drag = $state<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
	const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
	function point(e: PointerEvent): { x: number; y: number } {
		const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
		return {
			x: clamp01((e.clientX - r.left) / r.width),
			y: clamp01((e.clientY - r.top) / r.height)
		};
	}
	function down(e: PointerEvent) {
		if (mode !== 'area') return;
		(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
		const p = point(e);
		drag = { x0: p.x, y0: p.y, x1: p.x, y1: p.y };
	}
	function move(e: PointerEvent) {
		if (!drag) return;
		const p = point(e);
		drag = { ...drag, x1: p.x, y1: p.y };
	}
	function up() {
		if (!drag) return;
		const area = {
			x: Math.min(drag.x0, drag.x1),
			y: Math.min(drag.y0, drag.y1),
			w: Math.abs(drag.x1 - drag.x0),
			h: Math.abs(drag.y1 - drag.y0)
		};
		drag = null;
		if (area.w < 0.03 || area.h < 0.03) return;
		const r = (v: number) => Math.round(v * 10000) / 10000;
		if (region) {
			const pct = (v: number) => Math.round(v * 10000) / 100;
			const x = r(area.x);
			const y = r(area.y);
			onparams({
				...params,
				left: pct(x),
				top: pct(y),
				width: pct(Math.min(area.w, 1 - x)),
				height: pct(Math.min(area.h, 1 - y))
			});
			return;
		}
		onparams({
			...params,
			area: JSON.stringify({ x: r(area.x), y: r(area.y), w: r(area.w), h: r(area.h) })
		});
	}
	const dragInset = $derived(
		drag
			? `${Math.min(drag.y0, drag.y1) * 100}% ${(1 - Math.max(drag.x0, drag.x1)) * 100}% ${(1 - Math.max(drag.y0, drag.y1)) * 100}% ${Math.min(drag.x0, drag.x1) * 100}%`
			: null
	);
</script>

<section class="card assist" aria-label={region ? tr('Region preview') : tr('Crop preview')}>
	<header>
		<h2 class="eyebrow">
			{count
				? tr(count === 1 ? 'Preview · {count} page' : 'Preview · {count} pages', { count })
				: tr('Preview')}
		</h2>
		<span class="muted small">
			{#if mode === 'area'}{tr(
					'Drag on the first page to choose what to keep'
				)}{:else if mode === 'auto'}{tr('White space around the content is trimmed')}{:else}{tr(
					'Grey areas are cut off'
				)}{/if}
		</span>
	</header>
	{#if error}<p class="err" role="alert">{tr(error)}</p>{/if}
	<ol class="pages">
		{#each thumbs as t, i (t.page)}
			{@const keep = i === 0 && dragInset ? dragInset : inset(t)}
			<li>
				{#if i === 0 && mode === 'area'}
					<button
						type="button"
						class="page draw"
						aria-label={tr('Page {page}: drag to draw the area to keep', { page: t.page })}
						onpointerdown={down}
						onpointermove={move}
						onpointerup={up}
						onpointercancel={() => (drag = null)}
					>
						<img src={t.url} alt="" draggable="false" />
						{#if keep}<span class="keep" style:inset={keep}></span>{/if}
					</button>
				{:else}
					<div class="page">
						<img src={t.url} alt="" />
						{#if keep}<span class="keep" style:inset={keep}></span>{/if}
					</div>
				{/if}
				<span class="num mono">{tr('Page {page}', { page: t.page })}</span>
			</li>
		{/each}
	</ol>
	{#if region && !area}
		<p role="alert">{tr('Keep the entire region inside the page.')}</p>
	{:else if mode === 'area' && !area}
		<p class="muted small">
			{tr('No area yet — drag a box over the part of the page you want to keep.')}
		</p>
	{/if}
	{#if region}<p class="muted small">
			{tr(
				'Preview shows up to four selected pages of the first PDF. The same percentages apply to every selected page.'
			)}
		</p>{/if}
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
	.pages {
		list-style: none;
		margin: 0;
		padding: 0;
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(160px, 240px));
		gap: 16px;
	}
	li {
		display: grid;
		gap: 4px;
		justify-items: center;
	}
	.page {
		position: relative;
		display: block;
		width: 100%;
		padding: 0;
		border: 1px solid var(--line);
		border-radius: 6px;
		overflow: hidden;
		background: #fff;
		line-height: 0;
	}
	.draw {
		cursor: crosshair;
		touch-action: none;
	}
	.draw:focus-visible {
		outline: 2px solid var(--focus);
		outline-offset: 2px;
	}
	img {
		width: 100%;
		height: auto;
		user-select: none;
	}
	.keep {
		position: absolute;
		border: 2px solid var(--accent);
		box-shadow: 0 0 0 999px rgb(20 22 26 / 0.45);
		pointer-events: none;
	}
	.num {
		font-size: 11px;
		color: var(--muted);
	}
</style>
