<script lang="ts">
	import { onMount } from 'svelte';
	import type { TFile } from '@tiffin/core';
	import { differenceMask } from '@tiffin/tools/lib/photo';
	import CompareSlider from '#lib/ui/CompareSlider.svelte';
	import CanvasDownload from './CanvasDownload.svelte';
	import StillPicker from './StillPicker.svelte';
	import { limits, paint, problem, StillSlot, type Intake } from './stills.svelte.js';
	import Workspace from './Workspace.svelte';

	let { takeFiles, accept }: Intake = $props();
	const before = new StillSlot(1200);
	const after = new StillSlot(1200);
	const needFirst = $derived(!before.image && !before.loading);
	let mask = $state<HTMLCanvasElement>();
	let result = $state<{ count: number; first: number }>();
	let error = $state('');

	function choose(files: (TFile | File)[], slot: StillSlot) {
		if (files.length === 2) {
			void before.open([files[0]!]);
			void after.open([files[1]!]);
		} else void slot.open(files);
	}

	onMount(() => {
		const files = takeFiles();
		if (files.length) choose(files, before);
		return () => {
			before.clear();
			after.clear();
		};
	});

	$effect(() => {
		const a = before.image;
		const b = after.image;
		const target = mask;
		result = undefined;
		error = '';
		if (!a || !b || !target || a.width !== b.width || a.height !== b.height) return;
		const controller = new AbortController();
		let count = 0;
		let first = -1;
		void paint(target, a, controller.signal, (strip, y, g) => {
			const { width, height } = strip;
			g.clearRect(0, y, width, height);
			g.drawImage(b, 0, y, width, height, 0, y, width, height);
			const diff = differenceMask(strip.data, g.getImageData(0, y, width, height).data);
			count += diff.count;
			if (first < 0 && diff.first >= 0) first = y * width + diff.first;
		}).then(
			() => {
				if (!controller.signal.aborted) result = { count, first };
			},
			(e: unknown) => {
				if (!controller.signal.aborted)
					error = problem(e, 'Could not compare the images. Try smaller files.');
			}
		);
		return () => {
			controller.abort();
			target.width = target.height = 0;
		};
	});
</script>

<Workspace>
	<p class="hint">{limits()}. Choose separately or drop two together, before first.</p>
	<div class="pair">
		<div class="fields">
			<StillPicker
				source={before}
				{accept}
				label="before"
				paste={needFirst}
				onfiles={(list: File[]) => choose(list, before)}
			/>
		</div>
		<div class="fields">
			<StillPicker
				source={after}
				{accept}
				label="after"
				paste={!needFirst}
				onfiles={(list: File[]) => choose(list, after)}
			/>
		</div>
	</div>
	{#if before.image && after.image && before.preview && after.preview}
		{@const { width, height } = before.image}
		{#if width !== after.image.width || height !== after.image.height}
			<p role="alert">
				Different dimensions: before is {width} × {height} px; after is {after.image.width} × {after
					.image.height} px. Choose matching sizes to compare. Nothing was scaled or cropped to match.
			</p>
		{:else}
			<section class="card panel" aria-label="Compare images">
				<div class="row between">
					<h2>Before & after</h2>
					<span class="hint">Drag or use arrow keys. Home shows after, End shows before.</span>
				</div>
				<CompareSlider before={before.preview} after={after.preview} />
			</section>
			<section class="card panel" aria-label="Pixel differences">
				<div class="row between">
					<h2>Pixel differences</h2>
					<span class="mono hint">{width} × {height} px</span>
				</div>
				<p role="status">
					{#if result}
						<strong>
							{result.count.toLocaleString('en-US')} of {(width * height).toLocaleString('en-US')} pixels
							changed.
						</strong>
						{#if result.first >= 0}
							First difference: x={result.first % width}, y={Math.floor(result.first / width)} (zero-based,
							from top left).
						{:else}
							The decoded pixels match.
						{/if}
					{:else if !error}
						Checking every pixel…
					{/if}
				</p>
				{#if error}<p role="alert">{error}</p>{/if}
				<p class="hint">
					White marks a difference in any decoded sRGB or alpha channel. Black means unchanged. This
					checks original dimensions, not the scaled preview or file metadata.
				</p>
				<div
					class="stage"
					class:pending={!result}
					role="img"
					aria-label="Changed pixels in white on black"
				>
					<canvas bind:this={mask}></canvas>
				</div>
				<div class="row">
					<CanvasDownload canvas={mask} name="pixel-differences" disabled={!result} />
				</div>
			</section>
		{/if}
	{/if}
</Workspace>

<style>
	.pending canvas {
		visibility: hidden;
	}
	canvas {
		image-rendering: pixelated;
	}
</style>
