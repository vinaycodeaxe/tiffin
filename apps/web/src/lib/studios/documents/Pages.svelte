<script lang="ts">
	import type { Attachment } from 'svelte/attachments';
	import { paintPage } from '@tiffin/tools/lib/typeset-canvas';
	import type { SetPage } from '@tiffin/tools/lib/typeset';
	import { tr } from '#lib/i18n/messages.svelte.js';
	import type { Laid } from './sheets.svelte.js';

	/** The pages just as they'll be saved: the same letters in the same places. */
	let { laid, photo }: { laid: Laid; photo: ImageBitmap | undefined } = $props();
	let width = $state(0);

	/** Draws a page once it's near the screen. Until then, and while someone types, the last drawing stays. */
	function draw(page: SetPage): Attachment<HTMLCanvasElement> {
		const { fonts } = laid;
		const picture = photo;
		// Sharp enough to zoom in on, also on a phone.
		const pixels = Math.min(2000, Math.round(width * Math.max(2, devicePixelRatio)));
		return (canvas) => {
			if (!pixels) return;
			const near = new IntersectionObserver(
				([entry]) => {
					if (!entry?.isIntersecting) return;
					near.disconnect();
					canvas.width = pixels;
					canvas.height = Math.round((pixels * page.height) / page.width);
					paintPage(canvas.getContext('2d')!, page, fonts, pixels / page.width, picture);
				},
				{ rootMargin: '800px' }
			);
			near.observe(canvas);
			return () => near.disconnect();
		};
	}
</script>

<div class="pages" bind:clientWidth={width}>
	{#each laid.pages as page, i (i)}
		<figure>
			{#if laid.pages.length > 1}
				<figcaption aria-hidden="true">{tr('Page {index}', { index: i + 1 })}</figcaption>
			{/if}
			<div role="img" aria-label={tr('Page {index}', { index: i + 1 })}>
				<canvas style:aspect-ratio="{page.width} / {page.height}" {@attach draw(page)}></canvas>
			</div>
		</figure>
	{/each}
</div>

<style>
	.pages {
		display: grid;
		gap: var(--s-4);
	}
	figure {
		display: grid;
		gap: var(--s-1);
		margin: 0;
	}
	figcaption {
		font-size: var(--fs-12);
		color: var(--muted);
	}
	/* Paper is white in either theme. */
	canvas {
		width: 100%;
		background: #ffffff;
		outline: 1px solid var(--line);
		box-shadow: var(--shadow-1);
	}
</style>
