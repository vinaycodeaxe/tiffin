<script lang="ts">
	import { uiLabel, type UiMessage } from '@tiffin/core';
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { onMount } from 'svelte';
	import { parseColor, toHex } from '@tiffin/tools/lib/color';
	import { simulateVision, type Vision } from '@tiffin/tools/lib/photo';
	import Button from '#lib/ui/Button.svelte';
	import CanvasDownload from './CanvasDownload.svelte';
	import StillPicker from './StillPicker.svelte';
	import { context, limits, paint, problem, StillSlot, type Intake } from './stills.svelte.js';
	import Workspace from './Workspace.svelte';

	let { takeFiles, accept }: Intake = $props();
	const source = new StillSlot();
	const modes = {
		protan: uiLabel('Protanopia'),
		deutan: uiLabel('Deuteranopia'),
		tritan: uiLabel('Tritanopia')
	};
	const example = '#ff0000 #00b87c #2244ff #808080';
	let mode = $state<Vision>('protan');
	let palette = $state(example);
	let original = $state<HTMLCanvasElement>();
	let preview = $state<HTMLCanvasElement>();
	let ready = $state(false);
	let error = $state<UiMessage>('');

	const colours = $derived.by(() => {
		if (palette.length > 256) return null;
		if (!palette.trim()) return [];
		const entries = palette.trim().split(/[\s,]+/);
		if (entries.length > 12 || entries.some((s) => !/^#(?:[\da-f]{3}|[\da-f]{6})$/i.test(s)))
			return null;
		return entries.map((entry) => {
			const from = parseColor(entry)!;
			const pixel = new Uint8ClampedArray([from.r * 255, from.g * 255, from.b * 255, 255]);
			simulateVision(pixel, mode);
			const to = toHex({ r: pixel[0]! / 255, g: pixel[1]! / 255, b: pixel[2]! / 255, alpha: 1 });
			return { from: toHex(from), to };
		});
	});

	onMount(() => {
		const files = takeFiles();
		if (files.length) void source.open(files);
		return () => source.clear();
	});

	$effect(() => {
		const image = source.image;
		const target = preview;
		const reference = original;
		const choice = mode;
		ready = false;
		error = '';
		if (!image || !target || !reference) return;
		const controller = new AbortController();
		async function render(
			bitmap: ImageBitmap,
			before: HTMLCanvasElement,
			after: HTMLCanvasElement
		) {
			const scale = Math.min(1, 1024 / Math.max(bitmap.width, bitmap.height));
			const g = context(
				before,
				Math.max(1, Math.round(bitmap.width * scale)),
				Math.max(1, Math.round(bitmap.height * scale))
			);
			g.drawImage(bitmap, 0, 0, before.width, before.height);
			await paint(after, bitmap, controller.signal, ({ data }) => simulateVision(data, choice));
		}
		void render(image, reference, target).then(
			() => {
				if (!controller.signal.aborted) ready = true;
			},
			(e: unknown) => {
				if (!controller.signal.aborted)
					error = problem(e, 'Could not simulate this image. Try a smaller file.');
			}
		);
		return () => {
			controller.abort();
			target.width = target.height = reference.width = reference.height = 0;
		};
	});
</script>

<Workspace>
	<section class="card panel" aria-label={tr('Colour simulation')}>
		<div class="pair">
			<label>
				{tr('Simulation')}
				<select class="input" bind:value={mode}>
					{#each Object.entries(modes) as [value, label] (value)}<option {value}>
							{tr(label)}
						</option>{/each}
				</select>
			</label>
			<p class="hint">
				{tr(
					'Machado, Oliveira & Fernandes (2009), Table 1, severity 1.0. We convert sRGB to linear light, apply the matrix, clip and convert back. This is an approximation, not a medical test or accessibility certification.'
				)}
			</p>
		</div>
		<p>
			{tr('Could a label, pattern or shape distinguish items even if their colours look alike?')}
		</p>
	</section>
	<section class="card panel" aria-label={tr('Image simulation')}>
		<h2>{tr('Preview an image')}</h2>
		<StillPicker {source} {accept} label={tr('image')} />
		<p class="hint">{limits()}.</p>
		{#if source.image}
			<div class="pair">
				<div class="fields">
					<strong>{tr('Original')}</strong>
					<div class="stage grid-bg" role="img" aria-label={tr('Original image')}>
						<canvas bind:this={original}></canvas>
					</div>
				</div>
				<div class="fields">
					<strong>{tr(modes[mode])}</strong>
					<div
						class="stage grid-bg"
						role="img"
						aria-label={tr('{value} simulation', { value: tr(modes[mode]) })}
					>
						<canvas style:visibility={ready ? 'visible' : 'hidden'} bind:this={preview}></canvas>
					</div>
				</div>
			</div>
			<div class="row between">
				<p role="status">
					{ready
						? tr('{value} preview ready', { value: tr(modes[mode]) })
						: error
							? ''
							: tr('Simulating…')}
				</p>
				<CanvasDownload canvas={preview} name="colour-vision" disabled={!ready} />
			</div>
			{#if error}<p role="alert">{tr(error)}</p>{/if}
		{/if}
	</section>
	<section class="card panel" aria-label={tr('Palette simulation')}>
		<div class="row between">
			<h2>{tr('Compare a palette')}</h2>
			<Button size="sm" onclick={() => (palette = '')}>{tr('Clear palette')}</Button>
		</div>
		<label>
			{tr('Up to 12 HEX colours, separated by spaces or commas')}
			<textarea
				dir="auto"
				class="input"
				rows="2"
				spellcheck="false"
				autocomplete="off"
				placeholder={example}
				bind:value={palette}></textarea>
		</label>
		{#if !colours}
			<p role="alert">
				{tr(
					'Use up to 12 colours like #123 or #123abc, with no more than 256 characters in total.'
				)}
			</p>
		{:else if colours.length}
			<div class="swatches">
				<span class="visually-hidden">{tr('Row number')}</span>
				<span aria-hidden="true"></span>
				<strong>{tr('Original')}</strong><strong>{tr(modes[mode])}</strong>
				{#each colours as { from, to }, i (i)}
					<span class="mono">{i + 1}</span>
					{#each [from, to] as hex, j (j)}
						<span class="swatch mono">
							<span class="visually-hidden">{j ? tr(modes[mode]) : tr('Original')}</span>
							<span class="chip" style:background-color={hex}></span>
							<bdi dir="ltr">{hex}</bdi>
						</span>
					{/each}
				{/each}
			</div>
		{:else}
			<Button onclick={() => (palette = example)}>{tr('Try sample colours')}</Button>
		{/if}
	</section>
</Workspace>

<style>
	.swatches {
		display: grid;
		grid-template-columns: auto repeat(2, minmax(0, 1fr));
		align-items: center;
		gap: var(--s-3);
		overflow-wrap: anywhere;
	}
	.swatch {
		display: grid;
		gap: var(--s-1);
	}
	.chip {
		height: 40px;
		border-radius: var(--r-input);
		border: 1px solid var(--line-strong);
	}
	@media (max-width: 440px) {
		.swatches {
			font-size: var(--fs-14);
			gap: var(--s-2);
		}
	}
</style>
