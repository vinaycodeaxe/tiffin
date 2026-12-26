<script lang="ts">
	import { uiLabel, type UiMessage } from '@tiffin/core';
	import { tr } from '#lib/i18n/messages.svelte.js';
	import {
		adjustPhoto,
		drawLayer,
		original,
		type Adjustments,
		type Layer,
		type Point
	} from '@tiffin/tools/lib/photo';
	import Button from '#lib/ui/Button.svelte';
	import Segmented from '#lib/ui/Segmented.svelte';
	import CanvasDownload from './CanvasDownload.svelte';
	import { context, paint, paintWhole, problem, type StillSlot } from './stills.svelte.js';

	let { source, image, format }: { source: StillSlot; image: ImageBitmap; format: 'png' | 'jpeg' } =
		$props();
	/** The photo as it's saved. The preview can have fewer pixels, so that it follows every change. */
	const size = $derived(source.used ?? image);
	const effects = [
		['none', 'None'],
		['mono', uiLabel('Black and white')],
		['sepia', uiLabel('Sepia')],
		['negative', uiLabel('Negative')]
	] as const;
	const sliders = [
		['exposure', uiLabel('Exposure'), -2, 2, 0.1, ' EV'],
		['saturation', uiLabel('Saturation'), 0, 200, 1, '%'],
		['warmth', uiLabel('Warmth'), -60, 60, 1, '']
	] as const;
	type Edit = { tone: Adjustments; layers: Layer[] };
	let edit = $state.raw<Edit>({ tone: original, layers: [] });
	let history = $state.raw<Edit[]>([]);
	let draft = $state.raw<Adjustments>();
	const tone = $derived(draft ?? edit.tone);
	let base = $state.raw<HTMLCanvasElement>();
	let canvas = $state<HTMLCanvasElement>();
	let renderError = $state<UiMessage>('');
	let layerError = $state<UiMessage>('');
	let mode = $state<'text' | 'draw'>('text');
	let text = $state('');
	let colour = $state('#ffffff');
	let textSize = $state(14);
	let brush = $state(5);
	let x = $state(50);
	let y = $state(50);
	let endX = $state(80);
	let endY = $state(50);
	let stroke = $state.raw<{ id: number; points: Point[] }>();
	const full = $derived(edit.layers.length >= 60);
	const layerCount = $derived(
		`${edit.layers.length} ${edit.layers.length === 1 ? 'layer' : 'layers'}`
	);
	const ready = $derived(!!base && !renderError);

	function commit(next: Edit) {
		history = [...history.slice(-59), edit];
		edit = next;
		draft = undefined;
		layerError = '';
	}

	function undo() {
		if (!history.length) return;
		edit = history[history.length - 1]!;
		history = history.slice(0, -1);
		draft = undefined;
		layerError = '';
	}

	// Keep only one adjusted bitmap. Undo stores settings and vector marks, never pixel copies.
	$effect(() => {
		const source = image;
		const apply = adjustPhoto(tone);
		const controller = new AbortController();
		const target = document.createElement('canvas');
		base = undefined;
		renderError = '';
		const timer = setTimeout(() => {
			void paint(target, source, controller.signal, ({ data }) => apply(data)).then(
				() => {
					if (!controller.signal.aborted) base = target;
				},
				(error: unknown) => {
					if (!controller.signal.aborted)
						renderError = problem(error, 'Could not adjust this image. Try a smaller photo.');
				}
			);
		}, 40);
		return () => {
			clearTimeout(timer);
			controller.abort();
			target.width = target.height = 0;
		};
	});

	function redraw() {
		if (!canvas || !base) return;
		try {
			const g = context(canvas, base.width, base.height);
			if (format === 'jpeg') {
				g.fillStyle = '#ffffff';
				g.fillRect(0, 0, base.width, base.height);
			}
			g.drawImage(base, 0, 0);
			for (const layer of edit.layers) drawLayer(g, layer);
			renderError = '';
		} catch (error) {
			renderError = problem(error, 'Could not draw the preview. Try a smaller photo.');
		}
	}
	$effect(redraw);
	$effect(() => {
		const target = canvas;
		return () => {
			if (target) target.width = target.height = 0;
		};
	});

	const inkSize = (percent: number) =>
		Math.max(1, Math.round((Math.min(image.width, image.height) * percent) / 100));
	const point = (x: number, y: number): Point => ({
		x: (x * image.width) / 100,
		y: (y * image.height) / 100
	});
	const drawing = (points: Point[]): Layer => ({
		kind: 'drawing',
		points,
		size: inkSize(brush),
		colour
	});

	const whole = (signal: AbortSignal) => {
		const { tone, layers } = edit;
		const apply = adjustPhoto(tone);
		return paintWhole(
			source,
			signal,
			({ data }) => apply(data),
			(g) => {
				if (format === 'jpeg') {
					g.globalCompositeOperation = 'destination-over';
					g.fillStyle = '#ffffff';
					g.fillRect(0, 0, image.width, image.height);
					g.globalCompositeOperation = 'source-over';
				}
				for (const layer of layers) drawLayer(g, layer);
			}
		);
	};

	function add(layer: Layer) {
		if (full || !ready) return;
		commit({ ...edit, layers: [...edit.layers, layer] });
	}

	function addText() {
		if (!text.trim() || text.length > 200) {
			layerError = 'Type a label of up to 200 characters.';
			return;
		}
		add({ kind: 'text', text, colour, at: point(x, y), size: inkSize(textSize) });
		text = '';
	}

	function pointer(e: PointerEvent) {
		const box = canvas!.getBoundingClientRect();
		const percent = (v: number) => Math.min(100, Math.max(0, v * 100));
		return point(
			percent((e.clientX - box.left) / box.width),
			percent((e.clientY - box.top) / box.height)
		);
	}

	function start(e: PointerEvent) {
		if (!canvas || !ready || full || mode !== 'draw' || !e.isPrimary || e.button !== 0) return;
		canvas.setPointerCapture(e.pointerId);
		stroke = { id: e.pointerId, points: [pointer(e)] };
		layerError = '';
		drawLayer(canvas.getContext('2d')!, drawing(stroke.points));
	}

	function move(e: PointerEvent) {
		if (!canvas || !stroke || e.pointerId !== stroke.id) return;
		if (stroke.points.length >= 4096) {
			cancel();
			layerError = 'Stroke too long. Draw it as several shorter strokes.';
			return;
		}
		const last = stroke.points[stroke.points.length - 1]!;
		const next = pointer(e);
		stroke.points.push(next);
		drawLayer(canvas.getContext('2d')!, drawing([last, next]));
	}

	function finish(e: PointerEvent) {
		if (!stroke || e.pointerId !== stroke.id) return;
		add(drawing(stroke.points));
		stroke = undefined;
	}

	function cancel() {
		stroke = undefined;
		redraw();
	}
</script>

{#snippet position(label: string, value: number, set: (v: number) => void, min = 0, max = 100)}
	<label>
		<span class="row between">{tr(label)}<span class="mono hint">{value}%</span></span>
		<input
			type="range"
			aria-label={tr(label)}
			{min}
			{max}
			{value}
			aria-valuetext="{value}%"
			oninput={(e) => set(e.currentTarget.valueAsNumber)}
		/>
	</label>
{/snippet}

<div class="split">
	<section class="card panel" aria-label={tr('Photo preview')}>
		<div class="row between">
			<h2>{tr('Live preview')}</h2>
			<span class="mono hint">
				{tr('{width} × {height} px', { width: size.width, height: size.height })}
			</span>
		</div>
		<div
			class="stage grid-bg"
			role="img"
			aria-label={tr('Edited photo with {layerCount}', { layerCount })}
		>
			<canvas
				bind:this={canvas}
				class:draw={mode === 'draw' && ready && !full}
				style:--ratio={image.width / image.height}
				onpointerdown={start}
				onpointermove={move}
				onpointerup={finish}
				onpointercancel={cancel}
			></canvas>
		</div>
		<div class="row between">
			<p role="status" class="hint">
				{#if !ready && !renderError}{tr('Adjusting…')}{:else}
					{tr('{layerCount} · {count} {value} to undo', {
						layerCount,
						count: history.length,
						value: history.length === 1 ? tr('edit') : tr('edits')
					})}
				{/if}
			</p>
			<Button icon="undo-2" disabled={!history.length || !!stroke} onclick={undo}>
				{tr('Undo')}
			</Button>
			<CanvasDownload
				{canvas}
				whole={size.width > image.width ? whole : undefined}
				name="edited-photo"
				{format}
				disabled={!ready || !!stroke}
			/>
		</div>
		{#if renderError}<p role="alert">{tr(renderError)}</p>{/if}
	</section>
	<div class="fields">
		<section class="card panel" aria-label={tr('Photo adjustments')}>
			<h2>{tr('Light & colour')}</h2>
			{#each sliders as [key, label, min, max, step, unit] (key)}
				<label>
					<span class="row between">
						{tr(label)}<span class="mono hint">{tone[key]}{unit}</span>
					</span>
					<input
						type="range"
						aria-label={tr(label)}
						{min}
						{max}
						{step}
						value={tone[key]}
						aria-valuetext="{tone[key]}{unit}"
						oninput={(e) => (draft = { ...edit.tone, [key]: e.currentTarget.valueAsNumber })}
						onchange={(e) =>
							commit({ ...edit, tone: { ...edit.tone, [key]: e.currentTarget.valueAsNumber } })}
					/>
				</label>
			{/each}
			<label>
				{tr('Effect')}
				<select
					class="input"
					value={tone.effect}
					onchange={(e) =>
						commit({
							...edit,
							tone: { ...tone, effect: effects[e.currentTarget.selectedIndex]![0] }
						})}
				>
					{#each effects as [value, label] (value)}<option {value}>{tr(label)}</option>{/each}
				</select>
			</label>
		</section>
		<section class="card panel" aria-label={tr('Add a layer')}>
			<div class="row between">
				<h2>{tr('Layers')}</h2>
				<Segmented
					label={tr('Layer type')}
					bind:value={mode}
					options={[
						{ value: 'text', label: 'Text' },
						{ value: 'draw', label: 'Draw' }
					]}
				/>
			</div>
			<label class="row">{tr('Ink colour')} <input type="color" bind:value={colour} /></label>
			{#if mode === 'text'}
				<label>
					{tr('Text layer')}
					<input
						class="input"
						autocomplete="off"
						spellcheck="false"
						placeholder={tr('Add a label')}
						bind:value={text}
					/>
				</label>
				{@render position('Text size', textSize, (n) => (textSize = n), 2, 60)}
				<p class="hint">
					{tr('Centre the label with X and Y. Anything outside the photo is clipped.')}
				</p>
			{:else}
				{@render position(uiLabel('Brush width'), brush, (n) => (brush = n), 1, 25)}
				<p class="hint">
					{tr('Drag on the photo, or set the start and end points to draw a line.')}
				</p>
			{/if}
			<div class="coords">
				{@render position(
					mode === 'text' ? uiLabel('Text X') : uiLabel('Start X'),
					x,
					(n) => (x = n)
				)}
				{@render position(
					mode === 'text' ? uiLabel('Text Y') : uiLabel('Start Y'),
					y,
					(n) => (y = n)
				)}
				{#if mode === 'draw'}
					{@render position(uiLabel('End X'), endX, (n) => (endX = n))}
					{@render position(uiLabel('End Y'), endY, (n) => (endY = n))}
				{/if}
			</div>
			{#if mode === 'text'}
				<Button icon="plus" disabled={!ready || full} onclick={addText}>{tr('Add text')}</Button>
			{:else}
				<Button
					icon="pen-line"
					disabled={!ready || full || !!stroke}
					onclick={() => add(drawing([point(x, y), point(endX, endY)]))}
				>
					{tr('Add line')}
				</Button>
			{/if}
			{#if full}<p role="status">{tr('At the 60-layer limit. Undo to remove a layer.')}</p>{/if}
			{#if layerError}<p role="alert">{tr(layerError)}</p>{/if}
		</section>
	</div>
</div>

<style>
	/* Keep the actions from changing rows and moving the focused layer controls as counts change. */
	p[role='status'] {
		flex-basis: 14em;
	}
	canvas {
		width: min(100%, 60vh * var(--ratio), 560px * var(--ratio));
		height: auto;
	}
	canvas.draw {
		touch-action: none;
		cursor: crosshair;
	}
	input[type='color'] {
		width: 60px;
		height: 44px;
	}
	.coords {
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 1fr));
		gap: var(--s-3);
	}
</style>
