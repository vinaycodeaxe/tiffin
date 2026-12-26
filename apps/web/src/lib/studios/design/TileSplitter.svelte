<script lang="ts">
	import { phrase, type UiMessage, type TFile } from '@tiffin/core';

	import { tr } from '#lib/i18n/messages.svelte.js';

	import { tileGrid } from '@tiffin/tools/lib/image-grid';
	import { canvasToBlob } from '@tiffin/tools/lib/pdfjs';
	import { makeFile, throwIfAborted } from '@tiffin/tools/lib/util';
	import { writeZip } from '@tiffin/tools/lib/zip';
	import { context, limits, problem, useStill, type Intake } from '../publishing/stills.svelte.js';
	import StillPicker from '../publishing/StillPicker.svelte';
	import Workspace from '../publishing/Workspace.svelte';
	import BuildDownload from './BuildDownload.svelte';

	let { takeFiles, accept }: Intake = $props();
	const source = useStill(() => takeFiles(), { need: 'exact' });
	let columns = $state(3);
	let rows = $state(2);
	let canvas = $state<HTMLCanvasElement>();
	let error = $state<UiMessage>('');
	const plan = $derived(source.image && tileGrid(source.image, columns, rows));

	$effect(() => {
		const image = source.image;
		const target = canvas;
		error = '';
		if (!image || !target) return;
		const scale = Math.min(1, 1100 / Math.max(image.width, image.height));
		try {
			context(
				target,
				Math.max(1, Math.round(image.width * scale)),
				Math.max(1, Math.round(image.height * scale))
			).drawImage(image, 0, 0, target.width, target.height);
		} catch (e) {
			error = problem(e, 'Could not show the grid. Try a smaller image.');
		}
		return () => {
			target.width = target.height = 0;
		};
	});

	async function split(signal: AbortSignal, progress: (message: UiMessage) => void) {
		const image = source.image!;
		const tiles = plan!.tiles!;
		const tileCanvas = document.createElement('canvas');
		const files: TFile[] = [];
		try {
			for (const tile of tiles) {
				throwIfAborted(signal);
				progress(
					phrase('Cutting tile {value} of {count}…', {
						value: files.length + 1,
						count: tiles.length
					})
				);
				const g = context(tileCanvas, tile.width, tile.height);
				g.drawImage(image, -tile.x, -tile.y);
				files.push(makeFile(tile.name, 'image/png', await canvasToBlob(tileCanvas, 'image/png')));
			}
		} finally {
			tileCanvas.width = tileCanvas.height = 0;
		}
		throwIfAborted(signal);
		progress('Packing numbered PNGs…');
		return makeFile(
			'tiles.zip',
			'application/zip',
			await writeZip(files, { level: 'store', signal })
		);
	}
</script>

<Workspace>
	<StillPicker {source} {accept} label={tr('image')} title={tr('Add a picture')} />
	{#if source.image && plan}
		{@const image = source.image}
		<p class="hint">
			{tr(
				'{value}. Tiles run left to right, then top to bottom. Extra pixels go to the first columns and rows.',
				{ value: limits() }
			)}
		</p>
		<section class="card panel" aria-label={tr('Tile grid')}>
			<div class="pair">
				<label>
					{tr('Columns')}<input class="input" type="number" min="1" max="32" bind:value={columns} />
				</label>
				<label>
					{tr('Rows')}<input class="input" type="number" min="1" max="32" bind:value={rows} />
				</label>
			</div>
			<div
				class="grid"
				style:aspect-ratio="{image.width}/{image.height}"
				style:max-width="min(100%, {Math.min(880, (500 * image.width) / image.height)}px)"
			>
				<canvas bind:this={canvas} aria-label={tr('Original image with tile boundaries')}></canvas>
				{#each plan.tiles ?? [] as tile, i (tile.name)}
					<span
						aria-hidden="true"
						style:left="{(tile.x / image.width) * 100}%"
						style:top="{(tile.y / image.height) * 100}%"
						style:width="{(tile.width / image.width) * 100}%"
						style:height="{(tile.height / image.height) * 100}%"
					>
						<b>{i + 1}</b>
					</span>
				{/each}
			</div>
			{#if plan.error || error}
				<p role="alert">{tr(plan.error || error)}</p>
			{:else if plan.tiles}
				<p role="status">
					{tr('{count} tiles · all {value} pixels included', {
						count: plan.tiles.length,
						value: image.width * image.height
					})}
				</p>
				{#key plan}
					<BuildDownload label={tr('Download tile ZIP')} build={split} />
				{/key}
				<details>
					<summary>{tr('Tile sizes and top-left coordinates')}</summary>
					{#each plan.tiles as tile (tile.name)}
						<p class="hint mono">
							{tr('{name} · {width} × {height} px · ({x}, {y})', {
								name: tile.name,
								width: tile.width,
								height: tile.height,
								x: tile.x,
								y: tile.y
							})}
						</p>
					{/each}
				</details>
			{/if}
		</section>
	{/if}
</Workspace>

<style>
	.grid {
		position: relative;
		width: 100%;
		margin: auto;
		background: var(--tile);
	}
	.grid canvas {
		display: block;
		width: 100%;
		height: 100%;
	}
	.grid span {
		position: absolute;
		display: grid;
		place-items: center;
		box-shadow:
			inset 0 0 0 1px #fff,
			inset 0 0 0 2px #161622;
		overflow: hidden;
	}
	b {
		font: 600 13px var(--font-mono);
		background: #161622;
		color: white;
		padding: 2px 5px;
		border-radius: 5px;
	}
	summary {
		cursor: pointer;
	}
</style>
