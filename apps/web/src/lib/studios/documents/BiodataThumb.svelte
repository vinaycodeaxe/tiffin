<script lang="ts">
	import type { BiodataDesign } from '@tiffin/tools/lib/biodata';
	import { borderArt } from '@tiffin/tools/lib/biodata-art';
	import { svgPath } from '@tiffin/tools/lib/page-art';

	/** A design's own border, with lines for its text. */
	let { design, colour }: { design: string; colour: string } = $props();
	const [width, height] = [595, 842];
	const line = '#b8bec7';
	const marks = $derived(borderArt(design as BiodataDesign, width, height, colour, true));
	const centred = $derived(design === 'leaves' || design === 'arch');
	const top = $derived(design === 'arch' ? 150 : 110);
</script>

<svg viewBox="0 0 {width} {height}">
	{#each marks as mark, i (i)}
		<path
			d={svgPath(mark.path)}
			fill={mark.fill ?? 'none'}
			stroke={mark.stroke}
			stroke-width={mark.stroke ? Math.max(2.5, mark.width ?? 1) : undefined}
		/>
	{/each}
	<rect x={centred ? 190 : 80} y={top + 34} width="215" height="40" fill={colour} />
	{#each [0, 1, 2] as group (group)}
		<rect x="95" y={top + 130 + group * 160} width="150" height="22" fill={colour} opacity="0.7" />
		{#each [0, 1, 2] as row (row)}
			{@const y = top + 172 + group * 160 + row * 32}
			<rect x="95" {y} width="110" height="14" fill={line} />
			<rect x="235" {y} width={row % 2 ? 180 : 240} height="14" fill={line} />
		{/each}
	{/each}
</svg>
