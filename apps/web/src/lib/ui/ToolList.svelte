<script lang="ts">
	import type { Tile } from '#lib/registry.js';
	import ToolTile from './ToolTile.svelte';

	/**
	 * On phones: `brief` keeps one line of each summary, `pairs` just the names, two to a row. `columns`:
	 * how many fit across the page, so a selection fills its rows.
	 */
	let {
		tools,
		brief = false,
		pairs = false,
		columns = 3,
		label = true
	}: {
		tools: Tile[];
		brief?: boolean;
		pairs?: boolean;
		columns?: 3 | 4;
		label?: boolean;
	} = $props();
</script>

<ul class="tools links" class:narrow={pairs} class:brief class:pairs class:four={columns === 4}>
	{#each tools as tool (tool.id)}<li><ToolTile {tool} {label} /></li>{/each}
</ul>

<style>
	.tools {
		list-style: none;
		margin: 0;
		padding: 0;
	}
	@media (width < 640px) {
		.tools:not(.pairs) {
			overflow: hidden;
			border: 1px solid var(--line);
			border-radius: var(--r-tile);
			background: var(--surface);
		}
		.tools:not(.pairs) li + li {
			border-block-start: 1px solid var(--line);
		}
		.pairs {
			display: grid;
			grid-template-columns: repeat(2, minmax(0, 1fr));
			gap: var(--s-2);
		}
		.pairs :global(.tile) {
			gap: var(--s-2);
			block-size: 100%;
			min-block-size: 54px;
			padding: var(--s-2);
			border: 1px solid var(--line);
			border-radius: var(--r-btn);
			background: var(--surface);
		}
		.pairs :global(.symbol) {
			inline-size: 34px;
			block-size: 34px;
			border-radius: 10px;
		}
		.pairs :global(.title) {
			font-size: var(--fs-14);
			line-height: var(--lines, 1.25);
		}
		.pairs :global(.sum) {
			display: none;
		}
		.pairs :global(.tag) {
			padding-inline: 5px;
		}
		.brief :global(.sum) {
			overflow: hidden;
			text-overflow: ellipsis;
			white-space: nowrap;
		}
	}
	@media (width >= 640px) {
		.tools {
			display: grid;
			gap: var(--s-3);
			grid-template-columns: repeat(auto-fill, minmax(min(100%, 280px), 1fr));
		}
		.four {
			grid-template-columns: repeat(auto-fill, minmax(min(100%, 240px), 1fr));
		}
	}
</style>
