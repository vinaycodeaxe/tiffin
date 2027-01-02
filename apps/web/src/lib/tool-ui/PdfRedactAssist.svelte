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
	const PREVIEWED = 30;
	interface PageView {
		n: number;
		url: string;
		viewport: PageViewport;
	}
	const file = $derived(files[0]);
	const password = $derived(String(params.password ?? ''));
	let doc = $state.raw<PDFDocumentProxy>();
	let pages = $state.raw<PageView[]>([]);
	/** What was found on each page, from the first. */
	let found = $state.raw<PdfRect[][]>([]);
	let total = $state(0);
	let error = $state<UiMessage>('');
	let draft = $state<{ page: number; x0: number; y0: number; x1: number; y1: number } | null>(null);

	const manual = $derived(parseBoxes(String(params.boxes ?? '')));
	const foundCount = $derived(found.reduce((n, rects) => n + rects.length, 0));
	/** What to look for, as text: other options don't start the search again. */
	const wanted = $derived(
		JSON.stringify({
			emails: !!params.emails,
			phones: !!params.phones,
			ids: !!params.ids,
			words: String(params.words ?? '')
				.split(',')
				.map((w) => w.trim())
				.filter(Boolean)
		})
	);

	/** A signed PDF says so in plain text, even one with a password. Only such a file needs the second library here. */
	function saysSigned(data: Uint8Array) {
		const word = [...'/ByteRange'].map((c) => c.charCodeAt(0));
		for (let at = data.indexOf(word[0]!); at >= 0; at = data.indexOf(word[0]!, at + 1))
			if (word.every((code, i) => data[at + i] === code)) return true;
		return false;
	}

	// Opening and drawing takes long on a phone, so only another file or password starts it again.
	$effect(() => {
		const f = file;
		const secret = password;
		if (!f) return;
		const controller = new AbortController();
		const { signal } = controller;
		const urls: string[] = [];
		let opened: PDFDocumentProxy | undefined;
		error = '';
		const draw = async () => {
			try {
				let data: Uint8Array = new Uint8Array(await f.blob.arrayBuffer());
				let key = secret || undefined;
				if (saysSigned(data)) {
					const { openForRedaction } = await import('@tiffin/tools/pdf/redact.run');
					({ bytes: data, password: key } = await openForRedaction(data, f.name, key));
				}
				opened = await openPdfjs(data, f.name, assetUrl, key, { signal });
				if (signal.aborted) return void closePdfjs(opened);
				doc = opened;
				total = opened.numPages;
				for (let n = 1; n <= Math.min(opened.numPages, PREVIEWED); n++) {
					const page = await opened.getPage(n);
					const base = page.getViewport({ scale: 1 });
					const viewport = page.getViewport({ scale: SCALE_W / base.width });
					const canvas = document.createElement('canvas');
					canvas.width = Math.ceil(viewport.width);
					canvas.height = Math.ceil(viewport.height);
					await page.render({ canvas, viewport }).promise;
					const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/jpeg', 0.8));
					page.cleanup();
					if (signal.aborted) return;
					if (!blob) continue;
					const url = URL.createObjectURL(blob);
					urls.push(url);
					pages = [...pages, { n, url, viewport }];
				}
			} catch (e) {
				if (!signal.aborted) error = messageDetail(e);
			}
		};
		// Wait for a pause in typing a password.
		const timer = setTimeout(() => void draw(), secret ? 300 : 0);
		return () => {
			clearTimeout(timer);
			controller.abort();
			for (const u of urls) URL.revokeObjectURL(u);
			doc = undefined;
			pages = [];
			found = [];
			total = 0;
			if (opened) void closePdfjs(opened);
		};
	});

	$effect(() => {
		const from = doc;
		const options = JSON.parse(wanted) as Parameters<typeof findPagePii>[2];
		if (!from) return;
		let stale = false;
		const search = async () => {
			try {
				for (let n = 1; n <= Math.min(from.numPages, PREVIEWED); n++) {
					const rects = await findPagePii(from, n, options);
					if (stale) return;
					const next = [...found];
					next[n - 1] = rects;
					found = next;
				}
			} catch (e) {
				if (!stale) error = messageDetail(e);
			}
		};
		const timer = setTimeout(() => void search(), 200);
		return () => {
			stale = true;
			clearTimeout(timer);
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
			{@const matches = found[p.n - 1]?.length}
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
					{#each found[p.n - 1] as r, i (i)}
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
						value: matches ? ' ' + tr('· {count} found', { count: matches }) : ''
					})}
				</figcaption>
			</figure>
		{/each}
	</div>
	{#if total > PREVIEWED}<p class="muted small">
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
