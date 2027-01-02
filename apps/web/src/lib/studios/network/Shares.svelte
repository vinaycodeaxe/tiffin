<script lang="ts">
	let {
		rows,
		onopen
	}: {
		/** A name, how much of everything it is (0 to 1), and the same as text. */
		rows: { name: string; share: number; text: string }[];
		onopen: (index: number) => void;
	} = $props();
</script>

<ul>
	{#each rows as row, i (row.name)}
		<li>
			<button type="button" onclick={() => onopen(i)}>
				<span class="name"><bdi dir="ltr">{row.name}</bdi></span>
				<span class="bar" aria-hidden="true">
					<span style:width="{row.share * 100}%"></span>
				</span>
				<bdi class="figure">{row.text}</bdi>
			</button>
		</li>
	{/each}
</ul>

<style>
	ul {
		display: grid;
		margin: 0;
		padding: 0;
		list-style: none;
	}
	button {
		display: grid;
		grid-template-columns: minmax(6rem, 2fr) minmax(0, 3fr) minmax(4.5rem, auto);
		align-items: center;
		gap: var(--s-2);
		width: 100%;
		min-height: 32px;
		padding: 0;
		border: 0;
		background: none;
		font-size: var(--fs-14);
		text-align: start;
		cursor: pointer;
	}
	button:hover .name {
		text-decoration: underline;
	}
	.bar {
		height: 10px;
		border-radius: 999px;
		background: var(--tile);
	}
	.bar span {
		display: block;
		min-width: 3px;
		height: 100%;
		border-radius: inherit;
		background: var(--cat-security);
	}
	.figure {
		text-align: end;
		font-variant-numeric: tabular-nums;
	}
	@media (pointer: coarse) {
		button {
			min-height: 44px;
		}
	}
</style>
