<script lang="ts">
	import { phrase, type UiMessage, type TFile } from '@tiffin/core';

	import { tr } from '#lib/i18n/messages.svelte.js';
	import { onMount } from 'svelte';

	import { setMB as maxMB } from '@tiffin/tools/lib/still-limits';
	import { focusFile } from '#lib/focus.js';
	import Button from '#lib/ui/Button.svelte';
	import DropZone from '#lib/ui/DropZone.svelte';
	import { previewUrl } from '../applicants/pdf.js';
	import { eachLimit, StillSlot, type Intake } from './stills.svelte.js';
	import Workspace from './Workspace.svelte';

	let { takeFiles, accept, maxFiles }: Intake & { maxFiles: number } = $props();
	/** Only checked here. The browser shows the file itself, whole, and holds no more of it than it needs. */
	const current = new StillSlot({ need: 'size' });
	let files = $state.raw<(File | TFile)[]>([]);
	let index = $state(0);
	let zoom = $state(0);
	let picture = $state<HTMLImageElement>();
	let error = $state<UiMessage>('');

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
		if (!picture || !current.size) return;
		const percent = zoom || (picture.clientWidth / current.size.width) * 100;
		zoom = Math.max(1, Math.min(800, Math.round(percent * factor)));
	}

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
		{tr('{value}. One image opens at a time. No recent files are saved.', {
			value: tr('JPEG, PNG or WebP')
		})}
		{eachLimit()}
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
						{tr('· Opening…')}{:else if current.size}
						{tr('· {width} × {height} px · {value}', {
							...current.size,
							value: zoom ? `${zoom}%` : tr('Fit')
						})}
					{/if}
				</p>
			{/if}
			{#if error || current.error}<p role="alert">{tr(error || current.error)}</p>{/if}
			{#if current.file && current.size}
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
					<img
						bind:this={picture}
						{@attach previewUrl(current.file.blob)}
						class:fit={!zoom}
						style:width={zoom ? `${(current.size.width * zoom) / 100}px` : undefined}
						alt={current.name}
						onerror={() =>
							(error = 'Could not display this image. Try a smaller file or a different browser.')}
					/>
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
	img {
		display: block;
		height: auto;
		margin-inline: auto;
		max-width: none;
	}
	.fit {
		max-width: 100%;
		max-height: min(60vh, 560px);
	}
</style>
