<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { phrase, ToolError, type UiMessage } from '@tiffin/core';
	import { MAX_SIDE } from '@tiffin/tools/lib/creator';
	import { spriteAtlas } from '@tiffin/tools/lib/image-grid';
	import { canvasToBlob } from '@tiffin/tools/lib/pdfjs';
	import { openStill, wholeLimit } from '@tiffin/tools/lib/stills';
	import { makeFile, throwIfAborted } from '@tiffin/tools/lib/util';
	import { writeZip } from '@tiffin/tools/lib/zip';
	import { getDevice } from '#lib/engine/executor.js';
	import { firstButton, keepFocus } from '#lib/focus.js';
	import Button from '#lib/ui/Button.svelte';
	import { previewUrl } from '../applicants/pdf.js';
	import { context, smallerNote, type Artwork, type Intake } from '../publishing/stills.svelte.js';
	import Workspace from '../publishing/Workspace.svelte';
	import ArtworkSet from './ArtworkSet.svelte';
	import BuildDownload from './BuildDownload.svelte';

	let { takeFiles, accept, maxFiles }: Intake & { maxFiles: number } = $props();
	/** The width, once the person sets one. */
	let limit = $state<number>();
	let gap = $state(2);
	/** Whether to shrink the pictures if they don't fit. */
	let shrink = $state(false);
	let section = $state<HTMLElement>();
	const device = getDevice();
	// Every browser holds a canvas of this size.
	const area = Math.min(MAX_SIDE ** 2, wholeLimit(device, 2, () => true).area!);

	const resized = (items: Artwork[], percent: number) =>
		items.map(({ name, width, height }) => ({
			name,
			width: Math.max(1, Math.round((width * percent) / 100)),
			height: Math.max(1, Math.round((height * percent) / 100))
		}));

	function layout(items: Artwork[]) {
		const widest = Math.max(...items.map((item) => item.width));
		const width = limit ?? (widest > 2048 ? MAX_SIDE : 2048);
		const at = (percent: number) => spriteAtlas(resized(items, percent), width, gap, area, tr);
		const whole = at(100);
		let percent = 100;
		// The largest whole percentage of their size at which all of them fit, or 0 if something else is wrong.
		while (percent && at(percent).error !== undefined) percent--;
		return { width, percent, plan: shrink && percent ? at(percent) : whole };
	}

	async function pack(
		items: Artwork[],
		plan: Exclude<ReturnType<typeof spriteAtlas>, { error: string }>,
		signal: AbortSignal,
		progress: (note: UiMessage) => void
	) {
		const canvas = document.createElement('canvas');
		try {
			const g = context(canvas, plan.width, plan.height);
			g.imageSmoothingQuality = 'high';
			for (const sprite of plan.sprites) {
				const item = items[sprite.index]!;
				throwIfAborted(signal);
				progress(
					phrase('Placing sprite {value} of {count}…', {
						value: sprite.index + 1,
						count: items.length
					})
				);
				const { image, width, height } = await openStill(item.file, device, signal, {
					side: Math.max(sprite.width, sprite.height)
				});
				try {
					if (width !== item.width || height !== item.height)
						throw new ToolError('Image dimensions changed. Select the artwork again.');
					// Copies the pixels as they are, unless the picture is made smaller.
					g.imageSmoothingEnabled = image.width !== sprite.width || width !== sprite.width;
					g.drawImage(image, sprite.x, sprite.y, sprite.width, sprite.height);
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
			{@const { width, percent, plan } = layout(items)}
			<section bind:this={section} class="card panel" aria-label={tr('Sprite packing')}>
				<div class="pair">
					<label>
						{tr('Maximum atlas width (px)')}<input
							type="number"
							class="input"
							min="1"
							max={MAX_SIDE}
							value={Number.isNaN(width) ? '' : width}
							oninput={(e) => (limit = e.currentTarget.valueAsNumber)}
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
					{#if percent}
						<div class="row">
							<Button
								variant="primary"
								onclick={() => {
									shrink = true;
									void keepFocus(() => firstButton(section));
								}}
							>
								{tr('Shrink to fit')}
							</Button>
						</div>
					{/if}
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
								class:pixels={items[s.index]!.width <= 256 && items[s.index]!.height <= 256}
								style:width="{(100 * s.width) / plan.width}%"
								style:height="{(100 * s.height) / plan.height}%"
								style:left="{(100 * s.x) / plan.width}%"
								style:top="{(100 * s.y) / plan.height}%"
							/>
						{/each}
					</div>
					<p class="hint">
						{percent < 100
							? `${items.length > 1 ? `${items[0]!.name} · ` : ''}${smallerNote(items[0], resized(items, percent)[0])}`
							: tr(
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
	}
	/* Small art is shown pixel for pixel. Of a photo there's only a thumbnail. */
	.pixels {
		image-rendering: pixelated;
	}
	summary {
		cursor: pointer;
		margin-bottom: var(--s-2);
	}
</style>
