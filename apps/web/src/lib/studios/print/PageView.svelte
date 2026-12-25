<script lang="ts">
	import type { Snippet } from 'svelte';
	import { svgPath, type PageArt } from '@tiffin/tools/lib/page-art';

	let {
		art,
		label,
		whole = false,
		behind,
		children
	}: {
		art: PageArt;
		label: string;
		/** Fit the page's height on the screen too, with room for the download under it. */
		whole?: boolean;
		/** Under the lines and text, such as the person's own picture. */
		behind?: Snippet;
		/** Controls over the page, placed in percentages of it. */
		children?: Snippet;
	} = $props();
	const anchors = { left: 'start', center: 'middle', right: 'end' };
</script>

<div class="page-view" class:whole style:--shape={art.width / art.height}>
	{@render behind?.()}
	<svg viewBox="0 0 {art.width} {art.height}" role="img" aria-label={label}>
		<g transform={art.turned ? `rotate(180 ${art.width / 2} ${art.height / 2})` : undefined}>
			{#each art.shapes as shape, i (i)}
				<path
					d={svgPath(shape.path)}
					fill={shape.fill ?? 'none'}
					stroke={shape.stroke}
					stroke-width={shape.width}
					stroke-dasharray={shape.dash?.join(' ')}
					stroke-linecap={shape.round ? 'round' : undefined}
				/>
			{/each}
			{#each art.labels as l, i (i)}
				<text
					class:serif={l.family === 'serif'}
					x={l.x}
					y={l.y}
					font-size={(l.size * 25.4) / 72}
					font-weight={l.bold ? 700 : undefined}
					font-style={l.italic ? 'italic' : undefined}
					fill={l.colour ?? '#000000'}
					text-anchor={anchors[l.align ?? 'left']}
					textLength={l.width}
					lengthAdjust="spacingAndGlyphs"
				>
					{l.text}
				</text>
			{/each}
		</g>
	</svg>
	{@render children?.()}
</div>

<style>
	/* Paper is white in either theme. */
	.page-view {
		position: relative;
		width: 100%;
		aspect-ratio: var(--shape);
		background: #fff;
		border: 1px solid var(--line-strong);
		direction: ltr;
	}
	.whole {
		width: min(100%, 60vh * var(--shape));
		margin-inline: auto;
	}
	svg {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
	}
	text {
		font-family: 'Tiffin print', Arial, Helvetica, 'Liberation Sans', sans-serif;
		white-space: pre;
	}
	.serif {
		font-family: 'Tiffin print', 'Times New Roman', Times, 'Liberation Serif', serif;
	}
</style>
