<script lang="ts">
	import type { Snippet } from 'svelte';
	let { children }: { children: Snippet } = $props();
</script>

<div class="publishing">
	{@render children()}
</div>

<style>
	.publishing,
	.publishing :global(.panel),
	.publishing :global(.fields) {
		display: grid;
		min-width: 0;
		align-content: start;
		gap: var(--s-4);
		grid-template-columns: minmax(0, 1fr);
	}
	.publishing :global(.panel) {
		padding: clamp(14px, 2.5vw, 24px);
	}
	.publishing :global(.tile) {
		background: var(--tile);
		padding: var(--s-3);
		border-radius: var(--r-input);
	}
	.publishing :global(.row),
	.publishing :global(.check) {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: var(--s-2) var(--s-3);
	}
	.publishing :global(.between) {
		justify-content: space-between;
	}
	.publishing :global(.pair),
	.publishing :global(.split) {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: var(--s-4);
		align-items: start;
	}
	@media (min-width: 720px) {
		.publishing :global(.pair) {
			grid-template-columns: repeat(2, minmax(0, 1fr));
		}
	}
	@media (min-width: 900px) {
		.publishing :global(.split) {
			grid-template-columns: minmax(0, 1fr) minmax(320px, 36%);
		}
		/* Keeps a preview and its download in view beside longer settings. */
		.publishing :global(.follow) {
			position: sticky;
			top: calc(var(--header-h) + var(--s-3));
		}
	}
	.publishing :global(.stage) {
		display: grid;
		place-items: center;
		min-height: 112px;
		border-radius: var(--r-input);
		background-color: var(--tile);
		overflow: hidden;
	}
	.publishing :global(.stage canvas),
	.publishing :global(.stage img) {
		max-height: min(60vh, 560px);
		max-width: 100%;
	}
	.publishing :global(.checker) {
		background: repeating-conic-gradient(var(--tile) 0 25%, var(--surface) 0 50%) 0 / 24px 24px;
	}
	.publishing :global(h2) {
		font-size: var(--fs-20);
	}
	.publishing :global(.hint),
	.publishing :global([role='alert']) {
		font-size: var(--fs-14);
		color: var(--muted);
		overflow-wrap: anywhere;
	}
	.publishing :global([role='alert']) {
		color: var(--danger);
	}
	.publishing :global(label) {
		display: grid;
		gap: var(--s-1);
		min-width: 0;
		font-weight: 550;
	}
	.publishing :global(input),
	.publishing :global(select),
	.publishing :global(textarea) {
		min-width: 0;
		accent-color: var(--accent);
		font-weight: 400;
	}
	.publishing :global(input[type='range']) {
		width: 100%;
		margin: 0;
	}
	/* A long label wraps beside its box, not under it. */
	.publishing :global(.check) {
		flex-wrap: nowrap;
		cursor: pointer;
		min-height: 44px;
	}
	.publishing :global(.check input) {
		flex: none;
		width: 24px;
		height: 24px;
		margin: 0;
	}
	.publishing :global(textarea.input) {
		font-size: var(--fs-16);
		tab-size: 4;
	}
</style>
