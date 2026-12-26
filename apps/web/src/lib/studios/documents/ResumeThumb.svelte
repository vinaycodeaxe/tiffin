<script lang="ts">
	import type { ResumeDesign } from '@tiffin/tools/lib/resume';

	/** The idea of a design: where its name, headings and text go. */
	let { design, colour }: { design: string; colour: string } = $props();
	const line = '#b8bec7';
	const ink = '#4b525d';
	const rows = [26, 36, 46, 56];
	const of = (id: ResumeDesign) => design === id;
</script>

<svg viewBox="0 0 48 68">
	{#if of('columns')}
		<rect width="15" height="68" fill={colour} opacity="0.14" />
		<rect x="19" y="6" width="17" height="4" fill={ink} />
		<rect x="19" y="12" width="11" height="2" fill={colour} />
		{#each rows as y, i (y)}
			<rect x="19" y={y - 6} width="10" height="2.2" fill={colour} />
			<rect x="19" y={y - 2} width="24" height="1.4" fill={line} />
			<rect x="19" {y} width={i % 2 ? 24 : 18} height="1.4" fill={line} />
			<rect x="3" y={y - 14} width="7" height="2.2" fill={colour} />
			<rect x="3" y={y - 10} width="9" height="1.4" fill={line} />
		{/each}
	{:else}
		{@const middle = of('classic')}
		<rect x={middle ? 14 : 5} y="6" width="20" height="4.4" fill={middle ? colour : ink} />
		<rect x={middle ? 10 : 5} y="12.5" width="28" height="1.4" fill={line} />
		{#if middle}<rect x="5" y="16" width="38" height="0.9" fill={colour} />{/if}
		{#each rows as y, i (y)}
			{#if middle}
				<rect x="5" y={y - 5.1} width="10" height="0.5" fill={colour} />
				<rect x="33" y={y - 5.1} width="10" height="0.5" fill={colour} />
				<rect x="18" y={y - 6} width="12" height="2.2" fill={colour} />
			{:else}
				<rect x="5" y={y - 6} width="12" height="2.2" fill={colour} />
				<rect x="5" y={y - 3} width="38" height="0.5" fill={colour} />
			{/if}
			<rect x="5" y={y - 1} width="38" height="1.4" fill={line} />
			<rect x="5" y={y + 1.4} width={i % 2 ? 34 : 26} height="1.4" fill={line} />
		{/each}
	{/if}
</svg>
