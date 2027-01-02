<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { onDestroy } from 'svelte';
	import {
		cornerKey,
		findQuad,
		FULL,
		parseCorners,
		type Point,
		type Quad
	} from '@tiffin/tools/lib/scan';
	import type { AssistProps } from './assist';
	import Button from '#lib/ui/Button.svelte';

	let { files, params, onparams }: AssistProps = $props();

	const LIMIT = 12;
	const LABELS = ['Top-left', 'Top-right', 'Bottom-right', 'Bottom-left'];
	interface Photo {
		key: string;
		name: string;
		url: string | null;
		ratio: number;
		detected: Quad | null;
	}
	let photos = $state<Photo[]>([]);
	const saved = $derived(parseCorners(String(params.corners ?? '')));

	// Load small previews and detect each page once per file.
	$effect(() => {
		const list = files.slice(0, LIMIT);
		let stale = false;
		const urls: string[] = [];
		void (async () => {
			const next: Photo[] = [];
			for (const f of list) {
				const key = cornerKey(f);
				try {
					const bitmap = await createImageBitmap(f.blob, { imageOrientation: 'from-image' });
					const s = Math.min(1, 480 / Math.max(bitmap.width, bitmap.height));
					const canvas = document.createElement('canvas');
					canvas.width = Math.max(1, Math.round(bitmap.width * s));
					canvas.height = Math.max(1, Math.round(bitmap.height * s));
					const g = canvas.getContext('2d', { willReadFrequently: true });
					if (!g) throw new Error('no canvas');
					g.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
					bitmap.close();
					const detected = findQuad(
						g.getImageData(0, 0, canvas.width, canvas.height).data,
						canvas.width,
						canvas.height
					);
					const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/jpeg', 0.8));
					const url = blob ? URL.createObjectURL(blob) : null;
					if (url) urls.push(url);
					next.push({ key, name: f.name, url, ratio: canvas.width / canvas.height, detected });
				} catch {
					// Formats the browser can't preview (e.g. HEIC in Chrome) are still scanned by the tool.
					next.push({ key, name: f.name, url: null, ratio: 3 / 4, detected: null });
				}
				if (stale) break;
			}
			if (stale) for (const u of urls) URL.revokeObjectURL(u);
			else {
				for (const p of photos) if (p.url) URL.revokeObjectURL(p.url);
				photos = next;
			}
		})();
		return () => {
			stale = true;
		};
	});

	onDestroy(() => {
		for (const p of photos) if (p.url) URL.revokeObjectURL(p.url);
	});

	const quadOf = (p: Photo): Quad =>
		saved[p.key] ?? (params.detect === false ? FULL : (p.detected ?? FULL));

	function commit(key: string, quad: Quad | null) {
		const next = { ...saved };
		if (quad) next[key] = quad.map(([x, y]) => [round(x), round(y)] as Point) as Quad;
		else delete next[key];
		onparams({ ...params, corners: Object.keys(next).length ? JSON.stringify(next) : '' });
	}
	const round = (v: number) => Math.round(v * 1000) / 1000;
	const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

	// Dragging a handle moves that corner; arrow keys nudge it.
	let drag = $state<{ key: string; corner: number; quad: Quad } | null>(null);
	function start(e: PointerEvent, p: Photo, corner: number) {
		(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
		drag = { key: p.key, corner, quad: quadOf(p).map((c) => [...c] as Point) as Quad };
	}
	function move(e: PointerEvent) {
		if (!drag) return;
		const frame = (e.currentTarget as HTMLElement).closest('.frame');
		if (!frame) return;
		const r = frame.getBoundingClientRect();
		const quad = drag.quad.map((c) => [...c] as Point) as Quad;
		quad[drag.corner] = [
			clamp01((e.clientX - r.left) / r.width),
			clamp01((e.clientY - r.top) / r.height)
		];
		drag = { ...drag, quad };
	}
	function end() {
		if (drag) commit(drag.key, drag.quad);
		drag = null;
	}
	function nudge(e: KeyboardEvent, p: Photo, corner: number) {
		const step = e.shiftKey ? 0.02 : 0.005;
		const d: Record<string, Point> = {
			ArrowLeft: [-step, 0],
			ArrowRight: [step, 0],
			ArrowUp: [0, -step],
			ArrowDown: [0, step]
		};
		const delta = d[e.key];
		if (!delta) return;
		e.preventDefault();
		const quad = quadOf(p).map((c) => [...c] as Point) as Quad;
		const at = quad[corner]!;
		quad[corner] = [clamp01(at[0] + delta[0]), clamp01(at[1] + delta[1])];
		commit(p.key, quad);
	}

	const shown = (p: Photo): Quad => (drag && drag.key === p.key ? drag.quad : quadOf(p));
	const polygon = (q: Quad) => q.map(([x, y]) => `${x * 100},${y * 100}`).join(' ');
</script>

<section class="card assist" aria-label={tr('Page corners')}>
	<header>
		<h2 class="eyebrow">{tr('Pages')}</h2>
		<span class="muted small">{tr('Drag the corners (or focus one and use the arrow keys)')}</span>
	</header>
	<ul class="photos">
		{#each photos as p, i (p.key + i)}
			{@const q = shown(p)}
			<li>
				{#if p.url}
					<div class="frame" style:aspect-ratio={p.ratio}>
						<img src={p.url} alt="" draggable="false" />
						<svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
							<polygon points={polygon(q)} />
						</svg>
						{#each q as c, k (k)}
							<button
								type="button"
								class="handle"
								style:left="{c[0] * 100}%"
								style:top="{c[1] * 100}%"
								aria-label={tr('{value} corner of {name}', { value: LABELS[k], name: p.name })}
								onpointerdown={(e) => start(e, p, k)}
								onpointermove={move}
								onpointerup={end}
								onpointercancel={() => (drag = null)}
								onkeydown={(e) => nudge(e, p, k)}
							></button>
						{/each}
					</div>
				{:else}
					<p class="muted small">
						{tr('No preview for this format — the page is found automatically.')}
					</p>
				{/if}
				<div class="row">
					<span class="name" title={p.name}>{i + 1}. <bdi>{p.name}</bdi></span>
					<span class="badge">
						{saved[p.key] ? tr('Adjusted') : p.detected ? tr('Page found') : tr('Whole photo')}
					</span>
				</div>
				<div class="row">
					<Button size="sm" variant="ghost" onclick={() => commit(p.key, null)}>
						{tr('Auto')}
					</Button>
					<Button size="sm" variant="ghost" onclick={() => commit(p.key, FULL)}>
						{tr('Whole photo')}
					</Button>
				</div>
			</li>
		{/each}
	</ul>
	{#if files.length > LIMIT}<p class="muted small">
			{tr('Showing {LIMIT} of {count}. The others are found automatically.', {
				LIMIT,
				count: files.length
			})}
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
	.photos {
		list-style: none;
		margin: 0;
		padding: 0;
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(200px, 1fr));
		gap: var(--s-4);
	}
	li {
		display: grid;
		gap: 6px;
		align-content: start;
	}
	.frame {
		position: relative;
		width: 100%;
		max-height: 420px;
		border-radius: 8px;
		overflow: visible;
		background: #000;
		touch-action: none;
	}
	img {
		width: 100%;
		height: 100%;
		object-fit: fill;
		border-radius: 8px;
		user-select: none;
	}
	svg {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
		pointer-events: none;
	}
	polygon {
		fill: color-mix(in srgb, var(--accent) 18%, transparent);
		stroke: var(--accent);
		stroke-width: 0.8;
		vector-effect: non-scaling-stroke;
	}
	.handle {
		position: absolute;
		width: 28px;
		height: 28px;
		margin: -14px 0 0 -14px;
		border-radius: 50%;
		border: 3px solid #fff;
		background: var(--accent);
		box-shadow: 0 1px 4px rgb(0 0 0 / 0.5);
		cursor: grab;
		touch-action: none;
		padding: 0;
	}
	.handle:focus-visible {
		outline: 3px solid var(--focus);
		outline-offset: 2px;
	}
	.row {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 6px;
	}
	.name {
		font-size: var(--fs-12);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.badge {
		font-size: 11px;
		padding: 2px 8px;
		border-radius: 999px;
		background: var(--tile);
		color: var(--muted);
		white-space: nowrap;
	}
</style>
