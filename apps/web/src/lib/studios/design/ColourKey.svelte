<script lang="ts">
	import { parseColor, toHex } from '@tiffin/tools/lib/color';
	import { colourKey } from '@tiffin/tools/lib/image-pixels';
	import Button from '#lib/ui/Button.svelte';
	import {
		context,
		limits,
		paint,
		problem,
		useStill,
		type Intake
	} from '../publishing/stills.svelte.js';
	import StillPicker from '../publishing/StillPicker.svelte';
	import CanvasDownload from '../publishing/CanvasDownload.svelte';
	import Workspace from '../publishing/Workspace.svelte';
	import ColourField from './ColourField.svelte';

	let { takeFiles, accept }: Intake = $props();
	const source = useStill(() => takeFiles());
	let original = $state<HTMLCanvasElement>();
	let result = $state<HTMLCanvasElement>();
	let key = $state('#ffffff');
	let x = $state(0);
	let y = $state(0);
	let tolerance = $state(8);
	let feather = $state(3);
	let backdrop = $state('checker');
	let ready = $state(false);
	let sourceError = $state('');
	let error = $state('');
	let job = $state.raw<AbortController>();
	const pickable = $derived(
		source.image &&
			Number.isInteger(x) &&
			Number.isInteger(y) &&
			x >= 0 &&
			x < source.image.width &&
			y >= 0 &&
			y < source.image.height
	);
	const colour = $derived(/^#[0-9a-f]{6}$/i.test(key) ? parseColor(key) : null);

	function sample(px: number, py: number) {
		if (!original) return;
		x = px;
		y = py;
		const pixel = original.getContext('2d')!.getImageData(px, py, 1, 1).data;
		key = toHex({ r: pixel[0]! / 255, g: pixel[1]! / 255, b: pixel[2]! / 255, alpha: 1 });
	}

	function pick(event: MouseEvent) {
		if (!original) return;
		if (!event.detail) {
			if (pickable) sample(x, y);
			return;
		}
		const box = original.getBoundingClientRect();
		const px = Math.floor(((event.clientX - box.left) / box.width) * original.width);
		const py = Math.floor(((event.clientY - box.top) / box.height) * original.height);
		if (px >= 0 && px < original.width && py >= 0 && py < original.height) sample(px, py);
	}

	$effect(() => {
		const image = source.image;
		const target = original;
		sourceError = '';
		x = y = 0;
		key = '#ffffff';
		if (!image || !target) return;
		try {
			context(target, image.width, image.height).drawImage(image, 0, 0);
			sample(0, 0);
		} catch (e) {
			sourceError = problem(e, 'Could not sample this image. Try a smaller file.');
		}
		return () => {
			target.width = target.height = 0;
		};
	});

	$effect(() => {
		const image = source.image;
		const target = result;
		const rgb = colour;
		const threshold = tolerance;
		const blend = feather;
		ready = false;
		error = '';
		job = undefined;
		if (!image || !target || !rgb || sourceError) return;
		const controller = new AbortController();
		const { signal } = controller;
		job = controller;
		const timer = setTimeout(() => {
			void paint(target, image, signal, ({ data }) => colourKey(data, rgb, threshold, blend))
				.then(() => {
					if (!signal.aborted) ready = true;
				})
				.catch((e: unknown) => {
					if (!signal.aborted)
						error = problem(e, 'Could not create the cutout. Try a smaller image.');
				})
				.finally(() => {
					if (!signal.aborted) job = undefined;
				});
		}, 60);
		return () => {
			clearTimeout(timer);
			controller.abort();
			target.width = target.height = 0;
		};
	});
</script>

<Workspace>
	<StillPicker {source} {accept} label="image" />
	<p class="hint">{limits()}. All matching pixels are affected, including inside your subject.</p>
	{#if source.image}
		<div class="pair">
			<section class="card panel" aria-label="Sample background">
				<h2>Pick from the original</h2>
				<div class="stage checker">
					<button
						class="sample"
						aria-label="Sample image colour at selected coordinates"
						onclick={pick}
					>
						<canvas bind:this={original}></canvas>
					</button>
				</div>
				<p class="hint">Click a flat area, or enter a pixel from the top left (0, 0).</p>
				<div class="coords">
					<label>
						X<input
							type="number"
							class="input"
							min="0"
							max={source.image.width - 1}
							bind:value={x}
						/>
					</label>
					<label>
						Y<input
							type="number"
							class="input"
							min="0"
							max={source.image.height - 1}
							bind:value={y}
						/>
					</label>
					<Button disabled={!pickable || !!sourceError} onclick={() => sample(x, y)}>Sample</Button>
				</div>
				<ColourField label="Background" bind:value={key} />
				{#if !colour}<p role="alert">Enter a six-digit HEX colour, such as #00ff00.</p>{/if}
				<label>
					Tolerance · {tolerance}%<input type="range" min="0" max="100" bind:value={tolerance} />
				</label>
				<label>
					Soften edge · {feather}%<input type="range" min="0" max="30" bind:value={feather} />
				</label>
				<p class="hint">
					Set both to zero for an exact match. Softening fades nearby colours towards transparency.
				</p>
			</section>
			<section class="card panel" aria-label="Cutout preview">
				<h2>Check the edges</h2>
				<div
					class="stage"
					class:checker={backdrop === 'checker'}
					style:background-color={backdrop === 'light'
						? '#fff'
						: backdrop === 'checker'
							? undefined
							: '#000'}
				>
					<canvas
						bind:this={result}
						class:mask={backdrop === 'mask'}
						aria-label="Cutout preview"
						style:visibility={ready ? 'visible' : 'hidden'}
					></canvas>
				</div>
				<label>
					Preview background
					<select class="input" bind:value={backdrop}>
						<option value="checker">Checkerboard</option><option value="light">White</option>
						<option value="dark">Black</option><option value="mask">
							Alpha mask · white is opaque
						</option>
					</select>
				</label>
				<p class="hint" role="status">
					{job
						? 'Removing colour…'
						: 'The preview background and mask are never included in the PNG.'}
				</p>
				{#if sourceError || error}<p role="alert">{sourceError || error}</p>{/if}
				{#if job}<Button onclick={() => source.clear()}>Cancel and clear</Button>{/if}
				<CanvasDownload canvas={result} name="cutout" disabled={!ready} />
			</section>
		</div>
	{/if}
</Workspace>

<style>
	.sample {
		border: 0;
		padding: 0;
		cursor: crosshair;
		max-width: 100%;
		min-width: 24px;
		min-height: 24px;
		background: transparent;
	}
	.sample canvas {
		display: block;
		margin: auto;
	}
	.coords {
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 1fr)) auto;
		align-items: end;
		gap: var(--s-2);
	}
	.mask {
		filter: brightness(0) invert(1);
	}
</style>
