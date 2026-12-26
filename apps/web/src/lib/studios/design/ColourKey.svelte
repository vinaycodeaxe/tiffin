<script lang="ts">
	import { type UiMessage } from '@tiffin/core';
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { parseColor, toHex } from '@tiffin/tools/lib/color';
	import { colourKey } from '@tiffin/tools/lib/image-pixels';
	import Button from '#lib/ui/Button.svelte';
	import {
		context,
		limits,
		paint,
		paintWhole,
		problem,
		useStill,
		type Intake
	} from '../publishing/stills.svelte.js';
	import StillPicker from '../publishing/StillPicker.svelte';
	import CanvasDownload from '../publishing/CanvasDownload.svelte';
	import Workspace from '../publishing/Workspace.svelte';
	import ColourField from './ColourField.svelte';

	let { takeFiles, accept }: Intake = $props();
	const source = useStill(() => takeFiles(), { need: 'download' });
	let original = $state<HTMLCanvasElement>();
	let result = $state<HTMLCanvasElement>();
	let key = $state('#ffffff');
	let x = $state(0);
	let y = $state(0);
	let tolerance = $state(8);
	let feather = $state(3);
	let backdrop = $state('checker');
	let ready = $state(false);
	let sourceError = $state<UiMessage>('');
	let error = $state<UiMessage>('');
	let job = $state.raw<AbortController>();
	const pickable = $derived(
		source.used &&
			Number.isInteger(x) &&
			Number.isInteger(y) &&
			x >= 0 &&
			x < source.used.width &&
			y >= 0 &&
			y < source.used.height
	);
	const colour = $derived(/^#[0-9a-f]{6}$/i.test(key) ? parseColor(key) : null);

	function sample(px: number, py: number) {
		const size = source.used;
		if (!original || !size) return;
		x = px;
		y = py;
		// The coordinates are the picture's. The preview can have fewer pixels.
		const left = Math.floor(((px + 0.5) * original.width) / size.width);
		const top = Math.floor(((py + 0.5) * original.height) / size.height);
		const pixel = original.getContext('2d')!.getImageData(left, top, 1, 1).data;
		key = toHex({ r: pixel[0]! / 255, g: pixel[1]! / 255, b: pixel[2]! / 255, alpha: 1 });
	}

	function pick(event: MouseEvent) {
		const size = source.used;
		if (!original || !size) return;
		if (!event.detail) {
			if (pickable) sample(x, y);
			return;
		}
		const box = original.getBoundingClientRect();
		const px = Math.floor(((event.clientX - box.left) / box.width) * size.width);
		const py = Math.floor(((event.clientY - box.top) / box.height) * size.height);
		if (px >= 0 && px < size.width && py >= 0 && py < size.height) sample(px, py);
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

	const whole = (signal: AbortSignal) => {
		const rgb = colour!;
		const [threshold, blend] = [tolerance, feather];
		return paintWhole(source, signal, ({ data }) => colourKey(data, rgb, threshold, blend));
	};
</script>

<Workspace>
	<StillPicker {source} {accept} label={tr('image')} title={tr('Add a picture')} />
	{#if source.image && source.used}
		<p class="hint">
			{tr('{value}. All matching pixels are affected, including inside your subject.', {
				value: limits()
			})}
		</p>
		<div class="pair">
			<section class="card panel" aria-label={tr('Sample background')}>
				<h2>{tr('Pick from the original')}</h2>
				<div class="stage checker">
					<button
						class="sample"
						aria-label={tr('Sample image colour at selected coordinates')}
						onclick={pick}
					>
						<canvas bind:this={original}></canvas>
					</button>
				</div>
				<p class="hint">{tr('Click a flat area, or enter a pixel from the top left (0, 0).')}</p>
				<div class="coords">
					<label>
						X<input
							type="number"
							class="input"
							min="0"
							max={source.used.width - 1}
							bind:value={x}
						/>
					</label>
					<label>
						Y<input
							type="number"
							class="input"
							min="0"
							max={source.used.height - 1}
							bind:value={y}
						/>
					</label>
					<Button disabled={!pickable || !!sourceError} onclick={() => sample(x, y)}>
						{tr('Sample')}
					</Button>
				</div>
				<ColourField label={tr('Background')} bind:value={key} />
				{#if !colour}<p role="alert">{tr('Enter a six-digit HEX colour, such as #00ff00.')}</p>{/if}
				<label>
					{tr('Tolerance · {tolerance}%', { tolerance })}<input
						type="range"
						min="0"
						max="100"
						bind:value={tolerance}
					/>
				</label>
				<label>
					{tr('Soften edge · {feather}%', { feather })}<input
						type="range"
						min="0"
						max="30"
						bind:value={feather}
					/>
				</label>
				<p class="hint">
					{tr(
						'Set both to zero for an exact match. Softening fades nearby colours towards transparency.'
					)}
				</p>
			</section>
			<section class="card panel" aria-label={tr('Cutout preview')}>
				<h2>{tr('Check the edges')}</h2>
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
						aria-label={tr('Cutout preview')}
						style:visibility={ready ? 'visible' : 'hidden'}
					></canvas>
				</div>
				<label>
					{tr('Preview background')}
					<select class="input" bind:value={backdrop}>
						<option value="checker">{tr('Checkerboard')}</option><option value="light">
							{tr('White')}
						</option>
						<option value="dark">{tr('Black')}</option><option value="mask">
							{tr('Alpha mask · white is opaque')}
						</option>
					</select>
				</label>
				<p class="hint" role="status">
					{job
						? tr('Removing colour…')
						: tr('The preview background and mask are never included in the PNG.')}
				</p>
				{#if sourceError || error}<p role="alert">{tr(sourceError || error)}</p>{/if}
				{#if job}<Button onclick={() => source.clear()}>{tr('Cancel and clear')}</Button>{/if}
				<CanvasDownload
					canvas={result}
					whole={source.used.width > source.image.width ? whole : undefined}
					name="cutout"
					disabled={!ready}
				/>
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
