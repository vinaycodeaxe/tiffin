<svelte:options namespace="svg" />

<script lang="ts">
	import type { BiodataDesign } from '@tiffin/tools/lib/biodata';
	import { borderArt } from '@tiffin/tools/lib/biodata-art';
	import { svgPath } from '@tiffin/tools/lib/page-art';

	interface Props {
		design: string;
		colour: string;
		/** Of the page, in points. */
		width: number;
		height: number;
		/** The thinnest line that still shows. */
		thinnest?: number;
	}
	/** A design's own border, for an SVG of the page. */
	let { design, colour, width, height, thinnest = 0 }: Props = $props();
	const marks = $derived(borderArt(design as BiodataDesign, width, height, colour, true));
</script>

{#each marks as mark, i (i)}
	<path
		d={svgPath(mark.path)}
		fill={mark.fill ?? 'none'}
		stroke={mark.stroke}
		stroke-width={mark.stroke ? Math.max(thinnest, mark.width ?? 1) : undefined}
		stroke-linecap={mark.round ? 'round' : undefined}
	/>
{/each}
