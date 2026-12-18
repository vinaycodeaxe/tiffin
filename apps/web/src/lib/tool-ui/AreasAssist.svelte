<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import type { Params, TFile } from '@tiffin/core';
	import {
		applyAreas,
		areasParam,
		parseAreas,
		type AreaStyle,
		type Areas,
		type Rect
	} from '@tiffin/tools/lib/areas';
	import { createCanvas, ctx2d, decodeImage, resizeTo } from '@tiffin/tools/lib/image';
	import { getDevice } from '#lib/engine/executor.js';
	import Segmented from '#lib/ui/Segmented.svelte';
	import Button from '#lib/ui/Button.svelte';

	let {
		files,
		params,
		onparams
	}: { files: TFile[]; params: Params; onparams: (p: Params) => void } = $props();

	const PREVIEW_MAX = 1400;
	let index = $state(0);
	let base = $state.raw<OffscreenCanvas | null>(null);
	let error = $state('');
	let canvas: HTMLCanvasElement | undefined = $state();
	let stage: HTMLDivElement | undefined = $state();
	let width = $state(0);
	let mode = $state<'box' | 'brush'>('box');
	let brush = $state(5);
	let selected = $state(-1);
	let draft = $state<Rect | null>(null);
	let stroke = $state<[number, number][] | null>(null);

	const file = $derived(files[Math.min(index, files.length - 1)]);
	const areas = $derived(parseAreas(String(params.areas ?? '')));
	const style = $derived(String(params.style ?? 'pixelate') as AreaStyle);
	const display = $derived.by(() => {
		if (!base) return { w: 1, h: 1 };
		const s = Math.min(Math.max(120, (width || 600) - 32) / base.width, 560 / base.height, 1.5);
		return { w: Math.round(base.width * s), h: Math.round(base.height * s) };
	});

	$effect(() => {
		const f = file;
		if (!f) return;
		let cancelled = false;
		error = '';
		void decodeImage(f, getDevice())
			.then((bmp) => {
				const s = Math.min(1, PREVIEW_MAX / Math.max(bmp.width, bmp.height));
				const c = resizeTo(bmp, Math.round(bmp.width * s), Math.round(bmp.height * s));
				bmp.close();
				if (!cancelled) base = c;
			})
			.catch((e: Error) => {
				if (!cancelled) error = e.message;
			});
		return () => {
			cancelled = true;
			base = null;
		};
	});

	// Live preview of exactly what will be hidden.
	$effect(() => {
		const b = base;
		const c = canvas;
		if (!b || !c) return;
		const all: Areas = {
			rects: draft ? [...areas.rects, draft] : areas.rects,
			strokes: stroke ? [...areas.strokes, { w: brush / 100, p: stroke }] : areas.strokes
		};
		const work = createCanvas(b.width, b.height);
		ctx2d(work).drawImage(b, 0, 0);
		applyAreas(work, all, style, Number(params.strength ?? 60), String(params.color ?? '#000000'));
		c.width = b.width;
		c.height = b.height;
		c.getContext('2d')?.drawImage(work, 0, 0);
	});

	const save = (next: Areas) => onparams({ ...params, areas: areasParam(next) });

	function point(e: PointerEvent): [number, number] {
		const r = stage!.getBoundingClientRect();
		return [
			Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)),
			Math.min(1, Math.max(0, (e.clientY - r.top) / r.height))
		];
	}

	let origin: [number, number] | null = null;
	function down(e: PointerEvent) {
		if (e.button !== 0 || !base) return;
		stage!.setPointerCapture(e.pointerId);
		const p = point(e);
		selected = -1;
		if (mode === 'box') {
			origin = p;
			draft = [p[0], p[1], 0, 0];
		} else stroke = [p];
	}
	function move(e: PointerEvent) {
		const p = point(e);
		if (origin && draft) {
			draft = [
				Math.min(origin[0], p[0]),
				Math.min(origin[1], p[1]),
				Math.abs(p[0] - origin[0]),
				Math.abs(p[1] - origin[1])
			];
		} else if (stroke) {
			const last = stroke[stroke.length - 1]!;
			if (Math.hypot(p[0] - last[0], p[1] - last[1]) > 0.004) stroke = [...stroke, p];
		}
	}
	/** Order of additions, so Undo removes the newest box or stroke. */
	const history: ('r' | 's')[] = [];

	function up() {
		if (draft && draft[2] > 0.005 && draft[3] > 0.005) {
			const idx = areas.rects.length;
			save({ ...areas, rects: [...areas.rects, draft] });
			history.push('r');
			selected = idx;
		}
		if (stroke) {
			save({ ...areas, strokes: [...areas.strokes, { w: brush / 100, p: stroke }] });
			history.push('s');
		}
		origin = null;
		draft = null;
		stroke = null;
	}

	function addBox() {
		const idx = areas.rects.length;
		save({ ...areas, rects: [...areas.rects, [0.35, 0.35, 0.3, 0.3]] });
		history.push('r');
		selected = idx;
	}

	function removeRect(i: number) {
		save({ ...areas, rects: areas.rects.filter((_, j) => j !== i) });
		selected = -1;
	}

	function undo() {
		const last = history.pop() ?? (areas.strokes.length ? 's' : 'r');
		if (last === 's' && areas.strokes.length)
			save({ ...areas, strokes: areas.strokes.slice(0, -1) });
		else if (areas.rects.length) save({ ...areas, rects: areas.rects.slice(0, -1) });
		else if (areas.strokes.length) save({ ...areas, strokes: areas.strokes.slice(0, -1) });
		selected = -1;
	}

	function keyRect(e: KeyboardEvent, i: number) {
		const step = e.altKey ? 0.002 : 0.01;
		const d: Record<string, [number, number]> = {
			ArrowLeft: [-step, 0],
			ArrowRight: [step, 0],
			ArrowUp: [0, -step],
			ArrowDown: [0, step]
		};
		if (e.key === 'Delete' || e.key === 'Backspace') {
			e.preventDefault();
			removeRect(i);
			return;
		}
		const v = d[e.key];
		if (!v) return;
		e.preventDefault();
		const [x, y, w, h] = areas.rects[i]!;
		const next: Rect = e.shiftKey
			? [x, y, Math.max(0.01, Math.min(1 - x, w + v[0])), Math.max(0.01, Math.min(1 - y, h + v[1]))]
			: [Math.max(0, Math.min(1 - w, x + v[0])), Math.max(0, Math.min(1 - h, y + v[1])), w, h];
		save({ ...areas, rects: areas.rects.map((r, j) => (j === i ? next : r)) });
	}

	const pct = (v: number) => `${v * 100}%`;
	const count = $derived(areas.rects.length + areas.strokes.length);
</script>

<section class="card assist" aria-label={tr('Areas to hide')}>
	<header>
		<h2 class="eyebrow">{tr('Areas to hide · {count}', { count })}</h2>
		<div class="tools">
			<Segmented
				label={tr('Drawing tool')}
				size="sm"
				bind:value={mode}
				options={[
					{ value: 'box', label: 'Box' },
					{ value: 'brush', label: 'Brush' }
				]}
			/>
			{#if mode === 'brush'}
				<label class="brush">
					<span>{tr('Brush')}</span>
					<input type="range" min="1" max="20" bind:value={brush} aria-label={tr('Brush size')} />
				</label>
			{/if}
			<Button size="sm" variant="ghost" icon="plus" onclick={addBox}>{tr('Add box')}</Button>
			<Button size="sm" variant="ghost" icon="undo-2" onclick={undo} disabled={!count}>
				{tr('Undo')}
			</Button>
			<Button
				size="sm"
				variant="ghost"
				icon="trash"
				onclick={() => save({ rects: [], strokes: [] })}
				disabled={!count}
			>
				{tr('Clear')}
			</Button>
		</div>
	</header>

	{#if files.length > 1}
		<div class="picker" role="radiogroup" aria-label={tr('Preview image')}>
			{#each files.slice(0, 12) as f, i (i)}
				<button
					type="button"
					role="radio"
					aria-checked={i === index}
					onclick={() => (index = i)}
					title={f.name}
				>
					{i + 1}
				</button>
			{/each}
			<span class="muted small">
				{tr('The same areas apply to all {count} images.', { count: files.length })}
			</span>
		</div>
	{/if}
	{#if error}<p class="err" role="alert">{tr(error)}</p>{/if}

	<div class="wrap" bind:clientWidth={width}>
		<div
			class="stage"
			class:brush-mode={mode === 'brush'}
			bind:this={stage}
			style:width="{display.w}px"
			style:height="{display.h}px"
			role="presentation"
			onpointerdown={down}
			onpointermove={move}
			onpointerup={up}
			onpointercancel={up}
		>
			<canvas bind:this={canvas} aria-hidden="true"></canvas>
			{#each areas.rects as r, i (i)}
				<button
					type="button"
					class="rect"
					class:on={selected === i}
					aria-label={tr(
						'Box {index}. Arrow keys move it, Shift with arrows resizes, Delete removes it.',
						{ index: i + 1 }
					)}
					style:left={pct(r[0])}
					style:top={pct(r[1])}
					style:width={pct(r[2])}
					style:height={pct(r[3])}
					onpointerdown={(e) => {
						e.stopPropagation();
						selected = i;
					}}
					onfocus={() => (selected = i)}
					onkeydown={(e) => keyRect(e, i)}
				></button>
			{/each}
			{#if draft}
				<span
					class="draft"
					style:left={pct(draft[0])}
					style:top={pct(draft[1])}
					style:width={pct(draft[2])}
					style:height={pct(draft[3])}
				></span>
			{/if}
		</div>
	</div>
	<p class="muted small">
		{mode === 'box'
			? tr(
					'Drag over anything private to cover it. Tab to a box and use the arrow keys to adjust it.'
				)
			: tr('Paint over the parts to hide. Undo removes the last stroke.')}
		{#if style === 'pixelate'}{tr('For text such as card numbers, Solid fill is safest.')}{/if}
	</p>
</section>

<style>
	.assist {
		padding: var(--s-4);
		display: grid;
		gap: 10px;
	}
	header {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
	}
	.tools {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 6px;
	}
	.brush {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		font-size: var(--fs-12);
		color: var(--muted);
	}
	.brush input {
		accent-color: var(--accent);
		width: 90px;
	}
	.picker {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 6px;
	}
	.picker button {
		min-width: 36px;
		min-height: 36px;
		border-radius: 10px;
		border: 1px solid var(--line);
		background: var(--tile);
		color: var(--text);
		cursor: pointer;
		font-family: var(--font-mono);
	}
	.picker button[aria-checked='true'] {
		border-color: var(--accent);
		box-shadow: var(--glow);
	}
	.small {
		font-size: var(--fs-12);
	}
	.err {
		color: var(--danger);
	}
	.wrap {
		display: grid;
		place-items: center;
		background: var(--bg);
		border-radius: 12px;
		padding: 16px;
	}
	.stage {
		position: relative;
		touch-action: none;
		cursor: crosshair;
		user-select: none;
		max-width: 100%;
		box-shadow: var(--shadow-2);
	}
	.stage.brush-mode {
		cursor: cell;
	}
	canvas {
		width: 100%;
		height: 100%;
	}
	.rect {
		position: absolute;
		padding: 0;
		border: 1.5px dashed rgb(255 255 255 / 0.9);
		outline: 1.5px dashed rgb(0 0 0 / 0.6);
		outline-offset: -3px;
		background: transparent;
		cursor: pointer;
	}
	.rect.on,
	.rect:focus-visible {
		border: 2px solid var(--focus);
		outline: 3px solid color-mix(in srgb, var(--focus) 40%, transparent);
		outline-offset: 1px;
	}
	.draft {
		position: absolute;
		border: 1.5px dashed var(--accent);
		pointer-events: none;
	}
</style>
