<script lang="ts">
	import BiodataBorder from './BiodataBorder.svelte';

	/** A design's own border, with lines for its text. */
	let { design, colour }: { design: string; colour: string } = $props();
	const [width, height] = [595, 842];
	const line = '#b8bec7';
	const centred = $derived(design === 'leaves' || design === 'arch');
	const top = $derived(design === 'arch' ? 150 : 110);
</script>

<svg viewBox="0 0 {width} {height}">
	<BiodataBorder {design} {colour} {width} {height} thinnest={2.5} />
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
