<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { phrase, ToolError, type UiMessage } from '@tiffin/core';
	import { spriteAtlas } from '@tiffin/tools/lib/image-grid';
	import { canvasToBlob } from '@tiffin/tools/lib/pdfjs';
	import { openStill, stillArea } from '@tiffin/tools/lib/stills';
	import { makeFile, throwIfAborted } from '@tiffin/tools/lib/util';
	import { writeZip } from '@tiffin/tools/lib/zip';
	import { getDevice } from '#lib/engine/executor.js';
	import { previewUrl } from '../applicants/pdf.js';
	import { context, type Artwork, type Intake } from '../publishing/stills.svelte.js';
	import Workspace from '../publishing/Workspace.svelte';
	import ArtworkSet from './ArtworkSet.svelte';
	import BuildDownload from './BuildDownload.svelte';

	let { takeFiles, accept, maxFiles }: Intake & { maxFiles: number } = $props();
	let limit = $state(2048);
	let gap = $state(2);
	const device = getDevice();

	async function pack(
		items: Artwork[],
		plan: Exclude<ReturnType<typeof spriteAtlas>, { error: string }>,
		signal: AbortSignal,
		progress: (note: UiMessage) => void
	) {
		const canvas = document.createElement('canvas');
		try {
			const g = context(canvas, plan.width, plan.height);
			g.imageSmoothingEnabled = false;
			for (const sprite of plan.sprites) {
				throwIfAborted(signal);
				progress(
					phrase('Placing sprite {value} of {count}…', {
						value: sprite.index + 1,
						count: items.length
					})
				);
				const { image } = await openStill(items[sprite.index]!.file, device, signal);
				try {
					if (image.width !== sprite.width || image.height !== sprite.height)
						throw new ToolError('Image dimensions changed. Select the artwork again.');
					g.drawImage(image, sprite.x, sprite.y);
				} finally {
					image.close();
				}
			}
			progress('Packing atlas and index…');
			const png = await canvasToBlob(canvas, 'image/png');
			throwIfAborted(signal);
			const files = [
				makeFile(plan.image, 'image/png', png),
				makeFile('atlas.json', 'application/json', JSON.stringify(plan, null, 2))
			];
			return makeFile(
				'atlas.zip',
				'application/zip',
				await writeZip(files, { level: 'auto', signal })
			);
		} finally {
			canvas.width = canvas.height = 0;
		}
	}
</script>

<Workspace>
	<ArtworkSet {takeFiles} {accept} {maxFiles}>
		{#snippet children(items: Artwork[])}
			{@const plan = spriteAtlas(items, limit, gap, stillArea(device), tr)}
			<section class="card panel" aria-label={tr('Sprite packing')}>
				<div class="pair">
					<label>
						{tr('Maximum atlas width (px)')}<input
							type="number"
							class="input"
							min="1"
							max="4096"
							bind:value={limit}
						/>
					</label>
					<label>
						{tr('Transparent gap (px)')}<input
							type="number"
							class="input"
							min="0"
							max="64"
							bind:value={gap}
						/>
					</label>
				</div>
				{#if plan.error !== undefined}
					<p role="alert">{tr(plan.error)}</p>
				{:else}
					<h2>{tr('Atlas · {width} × {height} px', { width: plan.width, height: plan.height })}</h2>
					<div
						class="checker sheet"
						style:aspect-ratio="{plan.width}/{plan.height}"
						style:max-width="min(100%, {Math.min(880, (500 * plan.width) / plan.height)}px)"
					>
						{#each plan.sprites as s (items[s.index])}
							<img
								{@attach previewUrl(items[s.index]!.thumb.blob)}
								alt={tr('Sprite {value}: {name}', { value: s.index + 1, name: s.name })}
								style:width="{(100 * s.width) / plan.width}%"
								style:height="{(100 * s.height) / plan.height}%"
								style:left="{(100 * s.x) / plan.width}%"
								style:top="{(100 * s.y) / plan.height}%"
							/>
						{/each}
					</div>
					<p class="hint">
						{tr(
							'Packed tallest first, no trimming or scaling. The ZIP includes atlas.png and atlas.json. Indexes start at zero in selection order; x and y count pixels from the top left.'
						)}
					</p>
					{#key plan}
						<BuildDownload
							label={tr('Download atlas ZIP')}
							build={(signal: AbortSignal, progress: (note: UiMessage) => void) =>
								pack(items, plan, signal, progress)}
						/>
					{/key}
					<details>
						<summary>{tr('View JSON index')}</summary>
						<textarea
							dir="ltr"
							class="input mono"
							rows="10"
							readonly
							aria-label={tr('JSON index')}
							value={JSON.stringify(plan, null, 2)}></textarea>
					</details>
				{/if}
			</section>
		{/snippet}
	</ArtworkSet>
</Workspace>

<style>
	.sheet {
		position: relative;
		width: 100%;
		margin: auto;
	}
	img {
		position: absolute;
		image-rendering: pixelated;
	}
	summary {
		cursor: pointer;
		margin-bottom: var(--s-2);
	}
</style>
