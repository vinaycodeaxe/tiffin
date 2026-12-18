<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { tick } from 'svelte';
	import type { Params, TFile } from '@tiffin/core';
	import {
		aspectRatio,
		boxParam,
		centeredBox,
		cropHandles,
		dragBox,
		fitAspect,
		frameSize,
		MIN_BOX_PX,
		parseBox,
		type Box,
		type Handle
	} from '@tiffin/tools/lib/crop';
	import { decodeImage } from '@tiffin/tools/lib/image';
	import { MediaQuery } from 'svelte/reactivity';
	import { getDevice } from '#lib/engine/executor.js';
	import Button from '#lib/ui/Button.svelte';

	let {
		files,
		params,
		onparams
	}: { files: TFile[]; params: Params; onparams: (p: Params) => void } = $props();

	let index = $state(0);
	let bitmap = $state.raw<ImageBitmap | null>(null);
	let error = $state('');
	let canvas: HTMLCanvasElement | undefined = $state();
	let stage: HTMLDivElement | undefined = $state();
	let width = $state(0);

	const file = $derived(files[Math.min(index, files.length - 1)]);
	const turn = $derived((((Math.round(Number(params.turn ?? 0) / 90) * 90) % 360) + 360) % 360);
	const angle = $derived(Math.max(-45, Math.min(45, Number(params.straighten ?? 0))));
	const flip = $derived(!!params.flip);
	const circle = $derived(params.shape === 'circle');
	const frame = $derived(
		bitmap ? frameSize(bitmap.width, bitmap.height, turn, angle) : { width: 1, height: 1 }
	);
	const ratio = $derived(aspectRatio(String(params.aspect ?? 'free'), frame.width, frame.height));
	const box = $derived.by((): Box => {
		const given = parseBox(String(params.box ?? ''));
		return given
			? fitAspect(given, frame.width, frame.height, ratio)
			: centeredBox(frame.width, frame.height, ratio);
	});
	const display = $derived.by(() => {
		const maxW = Math.max(120, (width || 600) - 32);
		const maxH = 520;
		const s = Math.min(maxW / frame.width, maxH / frame.height);
		return { w: Math.round(frame.width * s), h: Math.round(frame.height * s) };
	});
	const outW = $derived(Math.max(1, Math.round(box[2] * frame.width)));
	const outH = $derived(Math.max(1, Math.round(box[3] * frame.height)));

	$effect(() => {
		const f = file;
		if (!f) return;
		let cancelled = false;
		let bmp: ImageBitmap | null = null;
		error = '';
		void decodeImage(f, getDevice())
			.then((b) => {
				if (cancelled) b.close();
				else {
					bmp = b;
					bitmap = b;
				}
			})
			.catch((e: Error) => {
				if (!cancelled) error = e.message;
			});
		return () => {
			cancelled = true;
			bmp?.close();
			bitmap = null;
		};
	});

	// Draw the rotated/straightened frame at screen resolution.
	$effect(() => {
		const b = bitmap;
		const c = canvas;
		if (!b || !c) return;
		const dpr = Math.min(2, window.devicePixelRatio || 1);
		c.width = Math.max(1, Math.round(display.w * dpr));
		c.height = Math.max(1, Math.round(display.h * dpr));
		const g = c.getContext('2d');
		if (!g) return;
		const k = c.width / frame.width;
		g.setTransform(1, 0, 0, 1, 0, 0);
		g.clearRect(0, 0, c.width, c.height);
		g.imageSmoothingQuality = 'high';
		g.translate(c.width / 2, c.height / 2);
		g.rotate(((turn + angle) * Math.PI) / 180);
		if (flip) g.scale(-1, 1);
		g.scale(k, k);
		g.drawImage(b, -b.width / 2, -b.height / 2);
	});

	// Keep a stored box in the chosen ratio when the ratio changes.
	$effect(() => {
		const given = parseBox(String(params.box ?? ''));
		if (!given || !bitmap || !ratio) return;
		const current = (given[2] * frame.width) / (given[3] * frame.height);
		if (Math.abs(current - ratio) / ratio < 0.003) return;
		const next = boxParam(fitAspect(given, frame.width, frame.height, ratio));
		if (next !== String(params.box)) onparams({ ...params, box: next });
	});

	function commit(b: Box) {
		onparams({ ...params, box: boxParam(b) });
	}

	let drag: { handle: Handle; x: number; y: number; start: Box } | null = null;
	let drawing: { x: number; y: number } | null = null;

	function point(e: PointerEvent): [number, number] {
		const r = stage!.getBoundingClientRect();
		return [
			Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)),
			Math.min(1, Math.max(0, (e.clientY - r.top) / r.height))
		];
	}

	function startHandle(e: PointerEvent, handle: Handle) {
		e.stopPropagation();
		e.preventDefault();
		(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
		const [x, y] = point(e);
		drag = { handle, x, y, start: box };
		if (handle !== 'move') active = handle;
	}

	function moveHandle(e: PointerEvent) {
		if (!drag) return;
		const [x, y] = point(e);
		commit(
			dragBox(
				drag.start,
				drag.handle,
				x - drag.x,
				y - drag.y,
				frame.width,
				frame.height,
				ratio,
				minBox
			)
		);
	}

	function startDraw(e: PointerEvent) {
		if (e.button !== 0) return;
		stage!.setPointerCapture(e.pointerId);
		const [x, y] = point(e);
		drawing = { x, y };
	}

	function moveDraw(e: PointerEvent) {
		if (!drawing) return;
		const [x, y] = point(e);
		const raw: Box = [
			Math.min(x, drawing.x),
			Math.min(y, drawing.y),
			Math.abs(x - drawing.x),
			Math.abs(y - drawing.y)
		];
		if (raw[2] < minBox || raw[3] < minBox) return;
		commit(fitAspect(raw, frame.width, frame.height, ratio));
	}

	// WebKit can keep :focus-visible off after a pointer action, even while arrow keys move the handle.
	async function revealFocus(event: FocusEvent | KeyboardEvent) {
		const target = event.target;
		await tick();
		if (
			target instanceof HTMLElement &&
			document.activeElement === target &&
			(event instanceof KeyboardEvent || target.matches(':focus-visible'))
		)
			target.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
	}

	function keyMove(e: KeyboardEvent, handle: Handle) {
		const step = e.shiftKey ? 0.05 : 0.005;
		const d: Record<string, [number, number]> = {
			ArrowLeft: [-step, 0],
			ArrowRight: [step, 0],
			ArrowUp: [0, -step],
			ArrowDown: [0, step]
		};
		const v = d[e.key];
		if (!v) return;
		e.preventDefault();
		commit(dragBox(box, handle, v[0], v[1], frame.width, frame.height, ratio, minBox));
		void revealFocus(e);
	}

	function rotate(by: number) {
		onparams({ ...params, turn: String((((turn + by) % 360) + 360) % 360), box: '' });
	}

	const HANDLES: { h: Handle; label: string }[] = [
		{ h: 'nw', label: 'top-left corner' },
		{ h: 'n', label: 'top edge' },
		{ h: 'ne', label: 'top-right corner' },
		{ h: 'e', label: 'right edge' },
		{ h: 'se', label: 'bottom-right corner' },
		{ h: 's', label: 'bottom edge' },
		{ h: 'sw', label: 'bottom-left corner' },
		{ h: 'w', label: 'left edge' }
	];
	const pct = (v: number) => `${v * 100}%`;

	// Handles are touch targets that never overlap (cropHandles): their size goes to the box as --t.
	const coarse = new MediaQuery('pointer: coarse');
	const boxW = $derived(box[2] * display.w);
	const boxH = $derived(box[3] * display.h);
	const radius = $derived(
		params.shape === 'rounded' ? (Math.min(boxW, boxH) * Number(params.corners)) / 100 : 0
	);
	const handles = $derived(cropHandles(boxW, boxH, coarse.current ? 44 : 24));
	let active = $state<Handle | null>(null);
	const shown = $derived(
		HANDLES.filter(
			({ h }) =>
				h.length === 2 || h === active || (h === 'n' || h === 's' ? handles.ns : handles.ew)
		)
	);
	/** MIN_BOX_PX on screen, as a fraction of the frame (dragBox's `min`). */
	const minBox = $derived(Math.max(MIN_BOX_PX / display.w, MIN_BOX_PX / display.h));
</script>

<section class="card assist" aria-label={tr('Crop area')} onfocusin={revealFocus}>
	<header>
		<h2 class="eyebrow">{tr('Crop · {outW} × {outH} px', { outW, outH })}</h2>
		<div class="tools">
			<Button size="sm" variant="ghost" onclick={() => rotate(-90)} aria-label={tr('Rotate left')}>
				<span aria-hidden="true">↺</span> <span class="hide-sm">{tr('Rotate left')}</span>
			</Button>
			<Button size="sm" variant="ghost" onclick={() => rotate(90)} aria-label={tr('Rotate right')}>
				<span aria-hidden="true">↻</span> <span class="hide-sm">{tr('Rotate right')}</span>
			</Button>
			<Button
				size="sm"
				variant="ghost"
				aria-pressed={flip}
				onclick={() => onparams({ ...params, flip: !flip })}
			>
				<span aria-hidden="true">⇋</span>
				{tr('Mirror')}
			</Button>
			<Button
				size="sm"
				variant="ghost"
				icon="undo-2"
				onclick={() => onparams({ ...params, box: '' })}
			>
				{tr('Reset')}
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
				{tr('The same crop applies to all {count} images.', { count: files.length })}
			</span>
		</div>
	{/if}

	{#if error}
		<p class="err" role="alert">{tr(error)}</p>
	{/if}

	<div class="wrap" bind:clientWidth={width}>
		<div
			class="stage"
			bind:this={stage}
			style:width="{display.w}px"
			style:height="{display.h}px"
			role="presentation"
			onpointerdown={startDraw}
			onpointermove={moveDraw}
			onpointerup={() => (drawing = null)}
			onpointercancel={() => (drawing = null)}
		>
			<canvas bind:this={canvas} aria-hidden="true"></canvas>
			{#if bitmap}
				<div
					class="box"
					class:circle
					style:border-radius={radius ? `${radius}px` : undefined}
					style:left={pct(box[0])}
					style:top={pct(box[1])}
					style:width={pct(box[2])}
					style:height={pct(box[3])}
					style:--bw="{boxW}px"
					style:--bh="{boxH}px"
					style:--t="{handles.size}px"
				>
					<button
						type="button"
						class="move"
						aria-label={tr(
							'Crop area: {outW} by {outH} pixels. Arrow keys move it, Shift moves faster.',
							{ outW, outH }
						)}
						onpointerdown={(e) => startHandle(e, 'move')}
						onpointermove={moveHandle}
						onpointerup={() => (drag = null)}
						onkeydown={(e) => keyMove(e, 'move')}
					></button>
					<span class="grid" aria-hidden="true"></span>
					{#each shown as { h, label } (h)}
						<button
							type="button"
							class="handle {h}"
							aria-label={tr('Resize from the {label}. Use the arrow keys.', { label })}
							onpointerdown={(e) => startHandle(e, h)}
							onpointermove={moveHandle}
							onpointerup={(e) => {
								drag = null;
								// Safari doesn't focus buttons on click: the handle was only active for the drag.
								if (document.activeElement !== e.currentTarget) active = null;
							}}
							onfocus={() => (active = h)}
							onblur={() => {
								if (!drag) active = null;
							}}
							onkeydown={(e) => keyMove(e, h)}
						></button>
					{/each}
				</div>
			{/if}
		</div>
	</div>
	<p class="muted small">
		{tr(
			'Drag the box or its handles, or drag on the photo to draw a new one. Keyboard: Tab to a handle, then use the arrow keys.'
		)}
	</p>
</section>

<style>
	.assist {
		padding: var(--s-4);
		display: grid;
		gap: 10px;
		/* The largest handle (cropHandles in the script sets each box's); the photo keeps room for it. */
		--t: 24px;
	}
	@media (pointer: coarse) {
		.assist {
			--t: 44px;
		}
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
		gap: 4px;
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
		background-color: var(--bg);
		background-image:
			linear-gradient(45deg, var(--tile) 25%, transparent 25%),
			linear-gradient(-45deg, var(--tile) 25%, transparent 25%),
			linear-gradient(45deg, transparent 75%, var(--tile) 75%),
			linear-gradient(-45deg, transparent 75%, var(--tile) 75%);
		background-size: 20px 20px;
		background-position:
			0 0,
			0 10px,
			10px -10px,
			-10px 0;
		border-radius: 12px;
		/* Room for the handles at the photo's edges. */
		padding: calc(var(--t) / 2 + 4px);
		overflow: hidden;
	}
	.stage {
		position: relative;
		touch-action: none;
		cursor: crosshair;
		user-select: none;
		max-width: 100%;
	}
	canvas {
		width: 100%;
		height: 100%;
	}
	.box {
		position: absolute;
		box-shadow: 0 0 0 9999px rgb(0 0 0 / 0.55);
		outline: 2px solid #fff;
		outline-offset: -1px;
	}
	.box.circle {
		border-radius: 50%;
	}
	.move {
		position: absolute;
		inset: 0;
		border: 0;
		background: transparent;
		cursor: move;
		border-radius: inherit;
	}
	.move:focus-visible {
		outline: 3px solid var(--focus);
		outline-offset: 2px;
	}
	.grid {
		position: absolute;
		inset: 0;
		pointer-events: none;
		border-radius: inherit;
		background:
			linear-gradient(
				to right,
				transparent 33.2%,
				rgb(255 255 255 / 0.45) 33.3%,
				transparent 33.6%,
				transparent 66.5%,
				rgb(255 255 255 / 0.45) 66.6%,
				transparent 66.9%
			),
			linear-gradient(
				to bottom,
				transparent 33.2%,
				rgb(255 255 255 / 0.45) 33.3%,
				transparent 33.6%,
				transparent 66.5%,
				rgb(255 255 255 / 0.45) 66.6%,
				transparent 66.9%
			);
	}
	.handle {
		position: absolute;
		width: var(--t);
		height: var(--t);
		margin: calc(var(--t) / -2) 0 0 calc(var(--t) / -2);
		padding: 0;
		border: 0;
		border-radius: 50%;
		background: transparent;
	}
	/* The dot you see, inside the larger hit area. */
	.handle::after {
		content: '';
		position: absolute;
		inset: calc(50% - 10px);
		border: 2px solid #111;
		border-radius: 50%;
		background: #fff;
		box-shadow: 0 1px 4px rgb(0 0 0 / 0.5);
	}
	.handle:focus-visible {
		outline: 3px solid var(--focus);
		outline-offset: 0;
	}
	/* On a box narrower or shorter than a hit area, the corners move apart (2 px, against rounding)
	   instead of overlapping. */
	.nw,
	.sw {
		left: min(0px, calc((var(--bw) - var(--t)) / 2 - 1px));
	}
	.ne,
	.se {
		left: max(100%, calc(100% + (var(--t) - var(--bw)) / 2 + 1px));
	}
	.nw,
	.ne {
		top: min(0px, calc((var(--bh) - var(--t)) / 2 - 1px));
	}
	.sw,
	.se {
		top: max(100%, calc(100% + (var(--t) - var(--bh)) / 2 + 1px));
	}
	.nw {
		cursor: nwse-resize;
	}
	.n {
		left: 50%;
		top: 0;
		cursor: ns-resize;
	}
	.ne {
		cursor: nesw-resize;
	}
	.e {
		left: 100%;
		top: 50%;
		cursor: ew-resize;
	}
	.se {
		cursor: nwse-resize;
	}
	.s {
		left: 50%;
		top: 100%;
		cursor: ns-resize;
	}
	.sw {
		cursor: nesw-resize;
	}
	.w {
		left: 0;
		top: 50%;
		cursor: ew-resize;
	}
	@media (max-width: 520px) {
		.hide-sm {
			display: none;
		}
	}
</style>
