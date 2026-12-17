<script lang="ts">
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
	import { context, paint, problem } from './stills.svelte.js';

	let { image, format }: { image: ImageBitmap; format: 'png' | 'jpeg' } = $props();
	const effects = [
		['none', 'None'],
		['mono', 'Black and white'],
		['sepia', 'Sepia'],
		['negative', 'Negative']
	] as const;
	const sliders = [
		['exposure', 'Exposure', -2, 2, 0.1, ' EV'],
		['saturation', 'Saturation', 0, 200, 1, '%'],
		['warmth', 'Warmth', -60, 60, 1, '']
	] as const;
	type Edit = { tone: Adjustments; layers: Layer[] };
	let edit = $state.raw<Edit>({ tone: original, layers: [] });
	let history = $state.raw<Edit[]>([]);
	let draft = $state.raw<Adjustments>();
	const tone = $derived(draft ?? edit.tone);
	let base = $state.raw<HTMLCanvasElement>();
	let canvas = $state<HTMLCanvasElement>();
	let renderError = $state('');
	let layerError = $state('');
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

	const size = (percent: number) =>
		Math.max(1, Math.round((Math.min(image.width, image.height) * percent) / 100));
	const point = (x: number, y: number): Point => ({
		x: (x * image.width) / 100,
		y: (y * image.height) / 100
	});
	const drawing = (points: Point[]): Layer => ({
		kind: 'drawing',
		points,
		size: size(brush),
		colour
	});

	function add(layer: Layer) {
		if (full || !ready) return;
		commit({ ...edit, layers: [...edit.layers, layer] });
	}

	function addText() {
		if (!text.trim() || text.length > 200) {
			layerError = 'Type a label of up to 200 characters.';
			return;
		}
		add({ kind: 'text', text, colour, at: point(x, y), size: size(textSize) });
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
		<span class="row between">{label}<span class="mono hint">{value}%</span></span>
		<input
			type="range"
			aria-label={label}
			{min}
			{max}
			{value}
			aria-valuetext="{value}%"
			oninput={(e) => set(e.currentTarget.valueAsNumber)}
		/>
	</label>
{/snippet}

<div class="split">
	<section class="card panel" aria-label="Photo preview">
		<div class="row between">
			<h2>Live preview</h2>
			<span class="mono hint">{image.width} × {image.height} px</span>
		</div>
		<div class="stage grid-bg" role="img" aria-label="Edited photo with {layerCount}">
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
				{#if !ready && !renderError}Adjusting…{:else}
					{layerCount} · {history.length} {history.length === 1 ? 'edit' : 'edits'} to undo
				{/if}
			</p>
			<Button icon="undo-2" disabled={!history.length || !!stroke} onclick={undo}>Undo</Button>
			<CanvasDownload {canvas} name="edited-photo" {format} disabled={!ready || !!stroke} />
		</div>
		{#if renderError}<p role="alert">{renderError}</p>{/if}
	</section>
	<div class="fields">
		<section class="card panel" aria-label="Photo adjustments">
			<h2>Light & colour</h2>
			{#each sliders as [key, label, min, max, step, unit] (key)}
				<label>
					<span class="row between">{label}<span class="mono hint">{tone[key]}{unit}</span></span>
					<input
						type="range"
						aria-label={label}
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
				Effect
				<select
					class="input"
					value={tone.effect}
					onchange={(e) =>
						commit({
							...edit,
							tone: { ...tone, effect: effects[e.currentTarget.selectedIndex]![0] }
						})}
				>
					{#each effects as [value, label] (value)}<option {value}>{label}</option>{/each}
				</select>
			</label>
		</section>
		<section class="card panel" aria-label="Add a layer">
			<div class="row between">
				<h2>Layers</h2>
				<Segmented
					label="Layer type"
					bind:value={mode}
					options={[
						{ value: 'text', label: 'Text' },
						{ value: 'draw', label: 'Draw' }
					]}
				/>
			</div>
			<label class="row">Ink colour <input type="color" bind:value={colour} /></label>
			{#if mode === 'text'}
				<label>
					Text layer
					<input
						class="input"
						autocomplete="off"
						spellcheck="false"
						placeholder="Add a label"
						bind:value={text}
					/>
				</label>
				{@render position('Text size', textSize, (n) => (textSize = n), 2, 60)}
				<p class="hint">Centre the label with X and Y. Anything outside the photo is clipped.</p>
			{:else}
				{@render position('Brush width', brush, (n) => (brush = n), 1, 25)}
				<p class="hint">Drag on the photo, or set the start and end points to draw a line.</p>
			{/if}
			<div class="coords">
				{@render position(mode === 'text' ? 'Text X' : 'Start X', x, (n) => (x = n))}
				{@render position(mode === 'text' ? 'Text Y' : 'Start Y', y, (n) => (y = n))}
				{#if mode === 'draw'}
					{@render position('End X', endX, (n) => (endX = n))}
					{@render position('End Y', endY, (n) => (endY = n))}
				{/if}
			</div>
			{#if mode === 'text'}
				<Button icon="plus" disabled={!ready || full} onclick={addText}>Add text</Button>
			{:else}
				<Button
					icon="pen-line"
					disabled={!ready || full || !!stroke}
					onclick={() => add(drawing([point(x, y), point(endX, endY)]))}
				>
					Add line
				</Button>
			{/if}
			{#if full}<p role="status">At the 60-layer limit. Undo to remove a layer.</p>{/if}
			{#if layerError}<p role="alert">{layerError}</p>{/if}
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
