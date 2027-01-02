<script lang="ts">
	let {
		values,
		marked,
		label,
		start,
		most,
		end
	}: {
		values: readonly number[];
		/** A part of each value that's drawn in a second colour. */
		marked?: readonly number[];
		/** The chart in words, for screen readers. */
		label: string;
		/** What's written under it: its first time, its highest value and its last time. */
		start: string;
		most: string;
		end: string;
	} = $props();
	const top = $derived(Math.max(1, ...values));
	const height = (value: number) => (value ? Math.max(2, (value / top) * 100) : 0);
</script>

<figure>
	<svg viewBox="0 0 {values.length} 100" preserveAspectRatio="none" role="img" aria-label={label}>
		{#each values as value, i (i)}
			<rect x={i + 0.1} y={100 - height(value)} width="0.8" height={height(value)} />
			{#if marked?.[i]}
				<rect
					class="marked"
					x={i + 0.1}
					y={100 - height(marked[i])}
					width="0.8"
					height={height(marked[i])}
				/>
			{/if}
		{/each}
	</svg>
	<!-- Time goes from left to right in every language here, as the bars do. -->
	<figcaption class="muted" dir="ltr">
		<span>{start}</span>
		<span>≤ {most}</span>
		<span>{end}</span>
	</figcaption>
</figure>

<style>
	figure {
		margin: 0;
	}
	svg {
		display: block;
		width: 100%;
		height: 72px;
		border-bottom: 1px solid var(--line-strong);
	}
	rect {
		fill: var(--cat-security);
	}
	.marked {
		fill: var(--warning);
	}
	figcaption {
		display: flex;
		justify-content: space-between;
		gap: var(--s-2);
		padding-top: var(--s-1);
		font-size: var(--fs-12);
		font-variant-numeric: tabular-nums;
	}
</style>
