<script lang="ts">
	import { phrase, type UiMessage, type TFile } from '@tiffin/core';

	import { tr } from '#lib/i18n/messages.svelte.js';
	import { onMount } from 'svelte';

	import { focusFile } from '#lib/focus.js';
	import Button from '#lib/ui/Button.svelte';
	import DropZone from '#lib/ui/DropZone.svelte';
	import { context, limits, StillSlot, type Intake } from './stills.svelte.js';
	import Workspace from './Workspace.svelte';

	let { takeFiles, accept, maxFiles }: Intake & { maxFiles: number } = $props();
	const current = new StillSlot();
	let files = $state.raw<(File | TFile)[]>([]);
	let index = $state(0);
	let zoom = $state(0);
	let canvas = $state<HTMLCanvasElement>();
	let error = $state<UiMessage>('');
	const maxMB = 96;

	function clear(message = '') {
		current.clear();
		files = [];
		index = zoom = 0;
		error = message;
	}

	function show(position: number) {
		const file = files[position];
		if (!file) return;
		index = position;
		zoom = 0;
		error = '';
		void current.open([file]);
	}

	function choose(list: (File | TFile)[]) {
		clear();
		if (!list.length || list.length > maxFiles) {
			error = phrase('Choose between 1 and {maxFiles} images at a time.', { maxFiles });
			return;
		}
		const bytes = list.reduce((sum, f) => sum + ('blob' in f ? f.blob.size : f.size), 0);
		if (bytes > maxMB * 1e6) {
			error = phrase('Keep the selected images under {maxMB} MB combined.', { maxMB });
			return;
		}
		files = list;
		show(0);
	}

	function key(event: KeyboardEvent) {
		if (
			!files.length ||
			current.loading ||
			event.defaultPrevented ||
			event.ctrlKey ||
			event.metaKey ||
			event.altKey ||
			event.shiftKey
		)
			return;
		const target = event.target;
		if (
			!(target instanceof HTMLElement) ||
			(!target.matches('body, main') && !target.closest('.publishing')) ||
			target.closest('input, textarea, select, [contenteditable], dialog') ||
			(zoom && target.closest('.viewport'))
		)
			return;
		if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
		event.preventDefault();
		show(index + (event.key === 'ArrowRight' ? 1 : -1));
	}

	function scale(factor: number) {
		if (!canvas) return;
		const percent = zoom || (canvas.clientWidth / canvas.width) * 100;
		zoom = Math.max(1, Math.min(800, Math.round(percent * factor)));
	}

	$effect(() => {
		const image = current.image;
		const target = canvas;
		if (!target || !image) return;
		try {
			context(target, image.width, image.height).drawImage(image, 0, 0);
		} catch {
			error = 'Could not display this image. Try a smaller file or a different browser.';
		}
		return () => {
			target.width = target.height = 0;
		};
	});

	onMount(() => {
		const list = takeFiles();
		if (list.length) choose(list);
		return () => clear();
	});
</script>

<svelte:window onkeydown={key} />

<Workspace>
	<DropZone
		{accept}
		paste
		variant={files.length ? 'compact' : 'hero'}
		title={files.length ? tr('Replace this set') : tr('Add images')}
		hint={tr('Up to {maxFiles} images · {maxMB} MB combined', { maxFiles, maxMB })}
		onfiles={choose}
		onreject={clear}
	/>
	<p class="hint">
		{tr('{value}. One image opens at a time. No recent files are saved.', { value: limits() })}
	</p>
	{#if files.length || error}
		<section class="card panel" aria-label={tr('Selected images')}>
			<div class="row between">
				{#if files.length}
					<h2 aria-live="polite">
						{tr('Image {index} of {count}', { index: index + 1, count: files.length })}
					</h2>
				{/if}
				<Button
					size="sm"
					icon="x"
					variant="ghost"
					onclick={() => {
						clear();
						void focusFile();
					}}
				>
					{tr('Clear set')}
				</Button>
			</div>
			{#if files.length}
				<div class="row">
					<Button
						icon="chevron-left"
						disabled={current.loading || index === 0}
						onclick={() => show(index - 1)}
					>
						{tr('Previous')}
					</Button>
					<Button
						iconRight="chevron-right"
						disabled={current.loading || index === files.length - 1}
						onclick={() => show(index + 1)}
					>
						{tr('Next')}
					</Button>
					<span class="hint">
						{tr('Use Left and Right to browse. Each new image starts at Fit.')}
					</span>
				</div>
				<p class="identity" role="status">
					<bdi>{files[index]!.name}</bdi>
					{#if current.loading}
						{tr('· Opening…')}{:else if current.image}
						{tr('· {width} × {height} px · {value}', {
							width: current.image.width,
							height: current.image.height,
							value: zoom ? `${zoom}%` : tr('Fit')
						})}
					{/if}
				</p>
			{/if}
			{#if error || current.error}<p role="alert">{tr(error || current.error)}</p>{/if}
			{#if current.image}
				<div class="row">
					<Button size="sm" disabled={zoom === 1} onclick={() => scale(0.5)}>
						{tr('Zoom out')}
					</Button>
					<Button size="sm" disabled={zoom === 800} onclick={() => scale(2)}>
						{tr('Zoom in')}
					</Button>
					<Button size="sm" onclick={() => (zoom = 100)}>{tr('Actual size')}</Button>
					<Button size="sm" onclick={() => (zoom = 0)}>{tr('Fit')}</Button>
				</div>
				{#if zoom}<p class="hint">
						{tr('Scroll to pan, or focus the picture and use the arrow keys.')}
					</p>{/if}
				<!-- svelte-ignore a11y_no_noninteractive_tabindex (keyboard panning when zoomed) -->
				<div
					class="viewport"
					role="region"
					aria-label={tr('Picture viewport')}
					tabindex={zoom ? 0 : -1}
				>
					<canvas
						bind:this={canvas}
						class:fit={!zoom}
						style:width={zoom ? `${(current.image.width * zoom) / 100}px` : undefined}
						aria-label={current.name}
					>
						{current.name}
					</canvas>
				</div>
			{/if}
		</section>
	{/if}
</Workspace>

<style>
	.identity {
		overflow-wrap: anywhere;
	}
	.viewport {
		overflow: auto;
		max-height: min(60vh, 560px);
		border-radius: var(--r-input);
		background: repeating-conic-gradient(var(--tile) 0 25%, var(--surface) 0 50%) 0 / 24px 24px;
	}
	canvas {
		display: block;
		margin-inline: auto;
		max-width: none;
	}
	.fit {
		max-width: 100%;
		max-height: min(60vh, 560px);
	}
</style>
