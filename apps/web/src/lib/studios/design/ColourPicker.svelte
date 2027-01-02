<script lang="ts">
	import { ltr, tr } from '#lib/i18n/messages.svelte.js';
	import { onMount, untrack } from 'svelte';
	import { uiLabel, type TFile, type UiMessage } from '@tiffin/core';

	import {
		colorName,
		parseColor,
		readableOn,
		toHex,
		toHslString,
		toOklchString,
		toRgbString,
		type Rgba
	} from '@tiffin/tools/lib/color';
	import { decodeImage } from '@tiffin/tools/lib/image';
	import { averageColour } from '@tiffin/tools/lib/image-pixels';
	import {
		fitScale,
		MAX_SCALE,
		pixelAt,
		reveal,
		settle,
		zoomAt,
		type Point,
		type View
	} from '@tiffin/tools/lib/viewport';
	import { getDevice } from '#lib/engine/executor.js';
	import { loadError } from '#lib/offline.js';
	import { toTFile } from '#lib/stores/shelf.svelte.js';
	import Button from '#lib/ui/Button.svelte';
	import CopyButton from '#lib/ui/CopyButton.svelte';
	import DropZone from '#lib/ui/DropZone.svelte';
	import LoadFailed from '#lib/ui/LoadFailed.svelte';
	import Segmented from '#lib/ui/Segmented.svelte';
	import { context, problem, type Intake } from '../publishing/stills.svelte.js';
	import Workspace from '../publishing/Workspace.svelte';

	let { takeFiles, accept }: Intake = $props();

	type Dropper = new () => { open(): Promise<{ sRGBHex: string }> };
	const MAX_KEPT = 24;
	/** Pixels across the close-up. */
	const NEAR = 15;
	const AREAS = [
		{ value: '1', label: uiLabel('1 pixel') },
		{ value: '3', label: '3 × 3' },
		{ value: '5', label: '5 × 5' },
		{ value: '11', label: '11 × 11' }
	];

	let image = $state.raw<ImageBitmap>();
	let name = $state('');
	let sample = $state(false);
	let loading = $state(false);
	let error = $state<UiMessage>('');
	let sampleError = $state<UiMessage | null>(null);
	let request = 0;

	let area = $state('1');
	let point = $state.raw<Point>({ x: 0, y: 0 });
	/** A colour picked outside the picture, until the next pick in it. */
	let screen = $state.raw<Rgba>();
	let kept = $state.raw<Rgba[]>([]);
	let said = $state<UiMessage>('');
	let Eye = $state.raw<Dropper>();

	let view = $state.raw<View>({ scale: 1, x: 0, y: 0 });
	let boxWidth = $state(0);
	let boxHeight = $state(0);
	let canvas = $state<HTMLCanvasElement>();
	let close = $state<HTMLCanvasElement>();
	const box = $derived({ width: boxWidth, height: boxHeight });
	const fit = $derived(image && boxWidth ? fitScale(image, box) : 1);
	const fitted = $derived(view.scale <= fit * 1.001);

	/** Pixels are read through this small canvas, so the picture is never copied whole. */
	let probe: CanvasRenderingContext2D | undefined;

	function around(size: number) {
		const reach = (size - 1) / 2;
		const x = Math.max(0, point.x - reach);
		const y = Math.max(0, point.y - reach);
		const width = Math.min(image!.width, point.x + reach + 1) - x;
		const height = Math.min(image!.height, point.y + reach + 1) - y;
		return { x, y, width, height, left: x - point.x + reach, top: y - point.y + reach };
	}

	const picked = $derived.by(() => {
		if (!image) return;
		const { x, y, width, height } = around(Number(area));
		probe ??= context(document.createElement('canvas'), 11, 11);
		probe.clearRect(0, 0, 11, 11);
		probe.drawImage(image, x, y, width, height, 0, 0, width, height);
		return averageColour(probe.getImageData(0, 0, width, height).data);
	});
	const colour = $derived(screen ?? picked);
	const first = $derived(!image && !loading && !colour);
	const formats = $derived(
		colour && [
			{ label: 'HEX', value: toHex(colour) },
			{ label: 'RGB', value: toRgbString(colour) },
			{ label: 'HSL', value: toHslString(colour) },
			{ label: 'OKLCH', value: toOklchString(colour) }
		]
	);
	const keptAlready = $derived(!!colour && kept.some((c) => toHex(c) === toHex(colour)));

	function clear() {
		request++;
		image?.close();
		image = screen = undefined;
		name = error = said = '';
		sampleError = null;
		loading = sample = false;
		point = { x: 0, y: 0 };
	}

	async function open(files: (File | TFile)[]) {
		clear();
		if (files.length !== 1) {
			error = uiLabel('Choose one image for this slot.');
			return;
		}
		const mine = request;
		loading = true;
		try {
			const input = files[0]!;
			const file = 'blob' in input ? input : await toTFile(input);
			const bitmap = await decodeImage(file, getDevice());
			if (mine !== request) return bitmap.close();
			image = bitmap;
			name = file.name;
			point = { x: Math.floor(bitmap.width / 2), y: Math.floor(bitmap.height / 2) };
			view = settle({ scale: 0, x: 0, y: 0 }, bitmap, box);
		} catch (e) {
			if (mine === request) error = problem(e, 'Could not open that image. Try another file.');
		} finally {
			if (mine === request) loading = false;
		}
	}

	async function trySample() {
		clear();
		const mine = request;
		try {
			const { sampleFiles } = await import('#lib/recipes/samples.js');
			const [picture] = await sampleFiles('photos');
			// A picture opened meanwhile takes precedence.
			if (mine !== request) return;
			await open([picture!]);
			sample = !!image;
		} catch (e) {
			if (mine === request) sampleError = loadError(e, uiLabel("Couldn't prepare the sample"));
		}
	}

	function choose(to: Point) {
		if (!image) return;
		screen = undefined;
		point = {
			x: Math.min(image.width - 1, Math.max(0, to.x)),
			y: Math.min(image.height - 1, Math.max(0, to.y))
		};
		view = reveal(view, point, image, box);
	}

	function zoom(factor: number, about?: Point) {
		if (!image) return;
		// Without a pointer, zoom in on what is picked.
		const middle = {
			x: view.x + (point.x + 0.5) * view.scale,
			y: view.y + (point.y + 0.5) * view.scale
		};
		view = zoomAt(view, factor, about ?? middle, image, box);
		if (!about) view = reveal(view, point, image, box);
	}

	function key(e: KeyboardEvent) {
		if (e.ctrlKey || e.metaKey || e.altKey) return;
		const step = e.shiftKey ? 10 : 1;
		switch (e.key) {
			case 'ArrowLeft':
				choose({ x: point.x - step, y: point.y });
				break;
			case 'ArrowRight':
				choose({ x: point.x + step, y: point.y });
				break;
			case 'ArrowUp':
				choose({ x: point.x, y: point.y - step });
				break;
			case 'ArrowDown':
				choose({ x: point.x, y: point.y + step });
				break;
			case '+':
			case '=':
				zoom(2);
				break;
			case '-':
			case '_':
				zoom(0.5);
				break;
			case '0':
				zoom(0);
				break;
			case 'Enter':
				keep();
				break;
			default:
				return;
		}
		e.preventDefault();
	}

	// ── Pointer: a press that stays put picks, one that moves drags, two pinch ─────────────
	// eslint-disable-next-line svelte/prefer-svelte-reactivity -- nothing on the page is drawn from these
	const pointers = new Map<number, Point>();
	let start: Point | undefined;
	let moved = false;
	let gap = 0;

	function at(e: { clientX: number; clientY: number }): Point {
		const frame = canvas!.getBoundingClientRect();
		return { x: e.clientX - frame.left, y: e.clientY - frame.top };
	}

	function spread() {
		const [a, b] = [...pointers.values()];
		return {
			gap: Math.hypot(a!.x - b!.x, a!.y - b!.y),
			middle: { x: (a!.x + b!.x) / 2, y: (a!.y + b!.y) / 2 }
		};
	}

	function down(e: PointerEvent) {
		if (!image || e.button) return;
		pointers.set(e.pointerId, at(e));
		canvas!.setPointerCapture(e.pointerId);
		if (pointers.size === 1) {
			start = at(e);
			moved = false;
		} else if (pointers.size === 2) {
			moved = true;
			gap = spread().gap;
		}
	}

	function move(e: PointerEvent) {
		const before = pointers.get(e.pointerId);
		if (!image || !before) return;
		const now = at(e);
		pointers.set(e.pointerId, now);
		if (pointers.size === 2) {
			const next = spread();
			if (gap) view = zoomAt(view, next.gap / gap, next.middle, image, box);
			gap = next.gap;
			return;
		}
		if (!moved && Math.hypot(now.x - start!.x, now.y - start!.y) < 5) return;
		moved = true;
		view = settle(
			{ scale: view.scale, x: view.x + now.x - before.x, y: view.y + now.y - before.y },
			image,
			box
		);
	}

	function up(e: PointerEvent) {
		if (!pointers.delete(e.pointerId) || !image) return;
		if (moved || pointers.size) return;
		const pixel = pixelAt(view, at(e), image);
		if (pixel) choose(pixel);
	}

	function wheel(e: WheelEvent) {
		// A plain wheel scrolls the page. A trackpad pinch arrives as a wheel with Ctrl.
		if (!image || !(e.ctrlKey || e.metaKey)) return;
		e.preventDefault();
		zoom(Math.exp(-e.deltaY / (e.ctrlKey ? 100 : 300)), at(e));
	}

	async function fromScreen() {
		error = '';
		try {
			const { sRGBHex } = await new Eye!().open();
			// Older Chromium versions return rgba(); both are plain sRGB.
			screen = parseColor(sRGBHex) ?? undefined;
		} catch (e) {
			// Escape closes the eyedropper: nothing to report.
			if (!(e instanceof DOMException && e.name === 'AbortError'))
				error = uiLabel('Could not open the eyedropper. Try again, or open a screenshot here.');
		}
	}

	function keep() {
		if (colour && !keptAlready) kept = [...kept, colour].slice(-MAX_KEPT);
	}

	// A fitted picture stays fitted when the window changes size.
	let was = 0;
	$effect(() => {
		const size = box;
		if (!image || !size.width) return;
		const next = fitScale(image, size);
		untrack(() => {
			view = settle({ ...view, scale: view.scale <= was * 1.001 ? 0 : view.scale }, image!, size);
		});
		was = next;
	});

	/** A dark line inside a light one shows on any colour. */
	function outline(
		g: CanvasRenderingContext2D,
		x: number,
		y: number,
		width: number,
		height: number
	) {
		for (const [colour, line] of [
			['#000', 4],
			['#fff', 2]
		] as const) {
			g.strokeStyle = colour;
			g.lineWidth = line;
			g.strokeRect(x, y, width, height);
		}
	}

	$effect(() => {
		if (!canvas || !image || !boxWidth) return;
		const ratio = Math.min(3, devicePixelRatio || 1);
		canvas.width = Math.round(boxWidth * ratio);
		canvas.height = Math.round(boxHeight * ratio);
		const g = canvas.getContext('2d')!;
		g.scale(ratio, ratio);
		g.imageSmoothingEnabled = view.scale < 1;
		const { scale } = view;
		const x = Math.max(0, Math.floor(-view.x / scale));
		const y = Math.max(0, Math.floor(-view.y / scale));
		const width = Math.min(image.width, Math.ceil((boxWidth - view.x) / scale)) - x;
		const height = Math.min(image.height, Math.ceil((boxHeight - view.y) / scale)) - y;
		g.drawImage(
			image,
			x,
			y,
			width,
			height,
			view.x + x * scale,
			view.y + y * scale,
			width * scale,
			height * scale
		);
		if (screen) return;
		// Far out, a pixel is too small to see: the mark keeps a size of its own around it.
		const spot = around(Number(area));
		const extra = Math.max(0, 14 - spot.width * scale) / 2;
		outline(
			g,
			view.x + spot.x * scale - extra,
			view.y + spot.y * scale - extra,
			spot.width * scale + 2 * extra,
			spot.height * scale + 2 * extra
		);
	});

	$effect(() => {
		if (!close || !image) return;
		const side = 8;
		close.width = close.height = NEAR * side;
		const g = close.getContext('2d')!;
		g.imageSmoothingEnabled = false;
		const { x, y, width, height, left, top } = around(NEAR);
		g.drawImage(image, x, y, width, height, left * side, top * side, width * side, height * side);
		const first = ((NEAR - Number(area)) / 2) * side;
		outline(g, first, first, Number(area) * side, Number(area) * side);
	});

	// Spoken once the arrow keys rest, not for every pixel passed.
	$effect(() => {
		if (!colour) return;
		const hex = toHex(colour);
		const where = screen
			? tr('{hex} from the screen', { hex })
			: tr('{hex} at {x}, {y}', { hex, x: point.x, y: point.y });
		const timer = setTimeout(() => (said = where), 300);
		return () => clearTimeout(timer);
	});

	onMount(() => {
		Eye = (window as { EyeDropper?: Dropper }).EyeDropper;
		const files = takeFiles();
		if (files.length) void open(files);
		return clear;
	});
</script>

{#snippet others()}
	{@const size = first ? 'lg' : 'md'}
	{#if !image && !loading}
		<Button {size} icon="play" onclick={trySample}>{tr('Try a sample picture')}</Button>
	{/if}
	{#if Eye}
		<Button {size} icon="pipette" onclick={fromScreen}>{tr('Pick from the screen')}</Button>
	{/if}
{/snippet}

{#snippet row(choosePicture: () => void)}
	<div class="row intake">
		<Button icon="image-plus" onclick={choosePicture}>
			{image ? tr('Replace picture') : tr('Open a picture')}
		</Button>
		{@render others()}
		<span role="status" class="hint">
			{#if loading}
				{tr('Opening…')}
			{:else if image}
				{sample ? tr('Sample') : name} · {ltr(`${image.width} × ${image.height}`)} px
			{:else}
				<span class="with-mouse">{tr('Drop or paste here')}</span>
			{/if}
		</span>
		{#if image || loading || error}
			<Button size="sm" variant="ghost" icon="x" onclick={clear}>
				{loading ? tr('Cancel') : tr('Clear')}
			</Button>
		{/if}
	</div>
{/snippet}

<Workspace>
	<DropZone
		{accept}
		paste
		variant={first ? 'hero' : 'compact'}
		title={first ? tr('Add a picture') : tr('Picture')}
		action={tr('Open a picture')}
		children={first ? undefined : row}
		alternate={others}
		onfiles={open}
		onreject={(message: string) => {
			clear();
			error = message;
		}}
	/>
	{#if error}<p role="alert">{tr(error)}</p>{/if}
	<LoadFailed bind:error={sampleError} onretry={trySample} />
	{#if colour && formats}
		<div class="split">
			{#if image}
				<section class="card panel" aria-labelledby="picture-title">
					<div class="row between">
						<h2 id="picture-title">{tr('Picture')}</h2>
						<div class="row zoom">
							<Button
								size="sm"
								icon="zoom-out"
								disabled={fitted}
								aria-label={tr('Zoom out')}
								onclick={() => zoom(0.5)}
							/>
							<span class="mono hint">{Math.round(view.scale * 100)}%</span>
							<Button
								size="sm"
								icon="zoom-in"
								disabled={view.scale >= MAX_SCALE}
								aria-label={tr('Zoom in')}
								onclick={() => zoom(2)}
							/>
							<Button size="sm" disabled={fitted} onclick={() => zoom(0)}>{tr('Fit')}</Button>
						</div>
					</div>
					<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions (arrow keys move the picked pixel) -->
					<div
						class="viewport checker"
						class:zoomed={!fitted}
						role="application"
						aria-label={tr('Pick a pixel with the arrow keys')}
						aria-describedby="picker-help"
						tabindex="0"
						bind:clientWidth={boxWidth}
						bind:clientHeight={boxHeight}
						onkeydown={key}
					>
						<canvas
							bind:this={canvas}
							onpointerdown={down}
							onpointermove={move}
							onpointerup={up}
							onpointercancel={(e) => {
								pointers.delete(e.pointerId);
								moved = true;
							}}
							onwheel={wheel}
						></canvas>
					</div>
					<p class="hint" id="picker-help">
						{tr(
							'Click or tap to pick, and drag to move around. Pinch, or hold Ctrl or ⌘ and scroll, to zoom. Arrow keys move one pixel, or ten with Shift. + and − zoom, and Enter keeps the colour.'
						)}
					</p>
				</section>
			{/if}
			<section class="card panel" aria-labelledby="colour-title">
				<h2 id="colour-title">{tr('Colour')}</h2>
				<div class="looks">
					<div class="swatch checker">
						<div style:background={toRgbString(colour)} style:color={readableOn(colour)}>
							{#if colour.alpha === 1}<bdi>{colorName(colour) ?? ''}</bdi>{/if}
						</div>
					</div>
					{#if image && !screen}
						<canvas class="close checker" bind:this={close} aria-hidden="true"></canvas>
					{/if}
				</div>
				<dl>
					{#each formats as { label, value } (label)}
						<div>
							<dt>{label}</dt>
							<dd>
								<bdi dir="ltr" class="mono">{value}</bdi>
								<CopyButton text={value} ariaLabel={tr('Copy {label}', { label })} />
							</dd>
						</div>
					{/each}
				</dl>
				{#if colour.alpha < 1}
					<p class="hint">
						{tr('This spot is partly see-through, so each format includes its opacity.')}
					</p>
				{/if}
				{#if image}
					<div class="field">
						<span class="label" id="area-label">{tr('Area to average')}</span>
						<Segmented label={tr('Area to average')} options={AREAS} bind:value={area} />
					</div>
					<div class="coords">
						<label>
							X<input
								type="number"
								class="input"
								min="0"
								max={image.width - 1}
								value={point.x}
								onchange={(e) => {
									const x = e.currentTarget.valueAsNumber;
									if (Number.isFinite(x)) choose({ x: Math.trunc(x), y: point.y });
									e.currentTarget.value = `${point.x}`;
								}}
							/>
						</label>
						<label>
							Y<input
								type="number"
								class="input"
								min="0"
								max={image.height - 1}
								value={point.y}
								onchange={(e) => {
									const y = e.currentTarget.valueAsNumber;
									if (Number.isFinite(y)) choose({ x: point.x, y: Math.trunc(y) });
									e.currentTarget.value = `${point.y}`;
								}}
							/>
						</label>
					</div>
				{/if}
				<Button icon="plus" disabled={keptAlready} onclick={keep}>
					{keptAlready ? tr('Colour kept') : tr('Keep this colour')}
				</Button>
				<p class="visually-hidden" role="status">{said}</p>
			</section>
		</div>
	{/if}
	{#if kept.length}
		<section class="card panel" aria-labelledby="kept-title">
			<div class="row between">
				<h2 id="kept-title">{tr('Kept colours')}</h2>
				<div class="row">
					<CopyButton label={tr('Copy all as HEX')} text={kept.map((c) => toHex(c)).join('\n')} />
					<Button size="sm" variant="ghost" icon="trash" onclick={() => (kept = [])}>
						{tr('Clear')}
					</Button>
				</div>
			</div>
			<ul class="kept">
				{#each kept as c (toHex(c))}
					{@const hex = toHex(c)}
					<li>
						<span class="dot checker" aria-hidden="true">
							<span style:background={toRgbString(c)}></span>
						</span>
						<bdi dir="ltr" class="mono">{hex}</bdi>
						<CopyButton text={hex} variant="ghost" ariaLabel={tr('Copy {label}', { label: hex })} />
						<Button
							size="sm"
							variant="ghost"
							icon="x"
							aria-label={tr('Remove {name}', { name: hex })}
							onclick={() => (kept = kept.filter((other) => other !== c))}
						/>
					</li>
				{/each}
			</ul>
			<p class="hint">{tr('Kept until you leave this page.')}</p>
		</section>
	{/if}
</Workspace>

<style>
	.intake {
		padding: var(--s-3);
	}
	.intake span {
		flex: 1 1 9rem;
		overflow-wrap: anywhere;
	}
	.zoom {
		flex-wrap: nowrap;
	}
	.zoom span {
		min-width: 3.5rem;
		text-align: center;
	}
	.viewport {
		height: clamp(240px, 56vh, 560px);
		border: 1px solid var(--line);
		border-radius: var(--r-input);
		overflow: hidden;
	}
	.viewport canvas {
		display: block;
		width: 100%;
		height: 100%;
		cursor: crosshair;
		/* The whole picture is in view: one finger scrolls the page past it. */
		touch-action: pan-x pan-y;
	}
	.zoomed canvas {
		touch-action: none;
	}
	.looks {
		display: grid;
		grid-template-columns: minmax(0, 1fr) auto;
		gap: var(--s-3);
	}
	.swatch,
	.close {
		height: 120px;
		border: 1px solid var(--line-strong);
		border-radius: var(--r-input);
		overflow: hidden;
	}
	.close {
		width: 120px;
	}
	.swatch div {
		height: 100%;
		display: flex;
		align-items: end;
		padding: var(--s-2);
		font-weight: 600;
	}
	dl {
		margin: 0;
	}
	dl div {
		padding: var(--s-2) 0;
		border-top: 1px solid var(--line);
	}
	dt {
		font-size: var(--fs-14);
		color: var(--muted);
	}
	dd {
		margin: 0;
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--s-2);
		overflow-wrap: anywhere;
	}
	dd :global(button) {
		flex: none;
	}
	.field {
		display: grid;
		gap: var(--s-1);
		justify-items: start;
	}
	.label {
		font-weight: 550;
	}
	.coords {
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: var(--s-3);
	}
	.kept {
		list-style: none;
		margin: 0;
		padding: 0;
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(min(100%, 17rem), 1fr));
		gap: var(--s-2) var(--s-4);
	}
	.kept li {
		display: flex;
		align-items: center;
		gap: var(--s-2);
	}
	.kept .mono {
		flex: 1;
	}
	.dot {
		width: 32px;
		height: 32px;
		flex: none;
		border: 1px solid var(--line-strong);
		border-radius: var(--r-input);
		overflow: hidden;
	}
	.dot span {
		display: block;
		height: 100%;
	}
</style>
