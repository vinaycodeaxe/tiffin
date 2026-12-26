<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { onMount } from 'svelte';
	import { type TFile, type UiMessage } from '@tiffin/core';

	import { differenceMask } from '@tiffin/tools/lib/photo';
	import CompareSlider from '#lib/ui/CompareSlider.svelte';
	import CanvasDownload from './CanvasDownload.svelte';
	import StillPicker from './StillPicker.svelte';
	import { limits, paint, problem, smallerNote, StillSlot, type Intake } from './stills.svelte.js';
	import Workspace from './Workspace.svelte';

	let { takeFiles, accept }: Intake = $props();
	/** Both pictures and the map of the differences. */
	const options = { previewSide: 1200, need: 'exact', copies: 3 } as const;
	const before = new StillSlot(options);
	const after = new StillSlot(options);
	const needFirst = $derived(!before.image && !before.loading);
	const matching = $derived(
		(['width', 'height'] as const).every(
			(side) =>
				before.size?.[side] === after.size?.[side] && before.used?.[side] === after.used?.[side]
		)
	);
	const shrunk = $derived(!!smallerNote(before.size, before.used));
	let mask = $state<HTMLCanvasElement>();
	let result = $state<{ count: number; first: number }>();
	let error = $state<UiMessage>('');

	function choose(files: (TFile | File)[], slot: StillSlot) {
		if (files.length === 2) void after.open([files[1]!], { first: before.open([files[0]!]) });
		else void slot.open(files);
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
		if (!a || !b || !target || !matching) return;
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
	<div class="pair">
		<div class="fields">
			<StillPicker
				source={before}
				{accept}
				label={tr('before')}
				title={tr('Before')}
				hint=""
				paste={needFirst}
				onfiles={(list: File[]) => choose(list, before)}
			/>
		</div>
		<div class="fields">
			<StillPicker
				source={after}
				{accept}
				label={tr('after')}
				title={tr('After')}
				hint=""
				paste={!needFirst}
				main={!needFirst}
				onfiles={(list: File[]) => choose(list, after)}
			/>
		</div>
	</div>
	<p class="hint">
		<span class="with-mouse">
			{tr('{value}. Choose separately or drop two together, before first.', { value: limits() })}
		</span>
		<span class="with-touch">{limits()}.</span>
	</p>
	{#if before.used && before.size && after.size && before.preview && after.preview}
		{@const { width, height } = before.used}
		{#if !matching}
			<p role="alert">
				{tr(
					'Different dimensions: before is {width} × {height} px; after is {width2} × {value} px. Choose matching sizes to compare. Nothing was scaled or cropped to match.',
					{ ...before.size, width2: after.size.width, value: after.size.height }
				)}
			</p>
		{:else}
			<section class="card panel" aria-label={tr('Compare images')}>
				<div class="row between">
					<h2>{tr('Before & after')}</h2>
					<span class="hint">
						{tr('Drag or use arrow keys. Home shows after, End shows before.')}
					</span>
				</div>
				<CompareSlider before={before.preview} after={after.preview} />
			</section>
			<section class="card panel" aria-label={tr('Pixel differences')}>
				<div class="row between">
					<h2>{tr('Pixel differences')}</h2>
					<span class="mono hint">{tr('{width} × {height} px', { width, height })}</span>
				</div>
				<p role="status">
					{#if result}
						<strong>
							{tr('{count} of {value} pixels changed.', {
								count: result.count.toLocaleString('en-US'),
								value: (width * height).toLocaleString('en-US')
							})}
						</strong>
						{#if result.first >= 0}
							{tr('First difference: x={value}, y={first} (zero-based, from top left).', {
								value: result.first % width,
								first: Math.floor(result.first / width)
							})}
						{:else}
							{tr('The decoded pixels match.')}
						{/if}
					{:else if !error}
						{tr('Checking every pixel…')}
					{/if}
				</p>
				{#if error}<p role="alert">{tr(error)}</p>{/if}
				<p class="hint">
					{shrunk
						? tr('Changed pixels in white on black')
						: tr(
								'White marks a difference in any decoded sRGB or alpha channel. Black means unchanged. This checks original dimensions, not the scaled preview or file metadata.'
							)}
				</p>
				<div
					class="stage"
					class:pending={!result}
					role="img"
					aria-label={tr('Changed pixels in white on black')}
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
