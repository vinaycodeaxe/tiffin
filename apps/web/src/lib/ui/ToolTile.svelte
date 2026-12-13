<script lang="ts">
	import type { ToolMeta } from '@tiffin/core';
	import { toolHref } from '#lib/registry.js';
	import Icon from './Icon.svelte';

	let { tool, size = 'sm' }: { tool: ToolMeta; size?: 'sm' | 'lg' } = $props();
	const ai = $derived(tool.category === 'ai' || !!tool.packs?.length);
</script>

<a class="tile {size}" href={toolHref(tool)}>
	<span class="ic" class:ai><Icon name={tool.icon} size={size === 'lg' ? 26 : 20} /></span>
	<span class="body">
		<span class="title">{tool.title}</span>
		<span class="sum">{tool.summary}</span>
	</span>
	<span class="tags mono">
		{#if ai}<span class="tag ai">AI · on-device</span>{/if}
		{#if tool.offlineReady}<span class="tag">offline</span>{/if}
	</span>
	<span class="go" aria-hidden="true"><Icon name="arrow-right" size={16} /></span>
</a>

<style>
	.tile {
		position: relative;
		display: grid;
		grid-template-columns: auto 1fr;
		grid-template-rows: auto 1fr auto;
		gap: 10px 12px;
		padding: var(--s-4);
		border-radius: var(--r-tile);
		background: var(--surface);
		border: 1px solid var(--line);
		color: var(--text);
		text-decoration: none;
		min-height: 100%;
		transition:
			border-color var(--t-state) var(--ease),
			transform var(--t-state) var(--ease),
			box-shadow var(--t-state) var(--ease),
			background var(--t-state) var(--ease);
	}
	.tile:hover {
		text-decoration: none;
		border-color: var(--line-strong);
		background: color-mix(in srgb, var(--surface) 70%, var(--tile));
		transform: translateY(-2px);
		box-shadow: var(--shadow-2);
	}
	.tile:active {
		transform: translateY(0) scale(0.99);
	}
	.lg {
		padding: var(--s-5);
		grid-template-columns: 1fr;
	}
	.ic {
		display: grid;
		place-items: center;
		width: 40px;
		height: 40px;
		border-radius: 12px;
		background: var(--tile);
		border: 1px solid var(--line);
		color: var(--accent);
	}
	.lg .ic {
		width: 52px;
		height: 52px;
		border-radius: 14px;
	}
	.ic.ai {
		color: var(--local);
		background: var(--local-soft);
		border-color: color-mix(in srgb, var(--local) 25%, transparent);
	}
	.body {
		display: grid;
		gap: 4px;
		align-content: start;
		grid-column: 2;
		grid-row: 1 / 3;
	}
	.lg .body {
		grid-column: 1;
		grid-row: auto;
	}
	.title {
		font-weight: 650;
		font-size: var(--fs-16);
		letter-spacing: -0.01em;
	}
	.lg .title {
		font-size: var(--fs-20);
	}
	.sum {
		color: var(--muted);
		font-size: var(--fs-14);
		line-height: 1.4;
	}
	.tags {
		grid-column: 1 / -1;
		display: flex;
		gap: 6px;
		flex-wrap: wrap;
		font-size: 11px;
	}
	.tag {
		padding: 2px 7px;
		border-radius: 6px;
		background: var(--tile);
		color: var(--muted);
	}
	.tag.ai {
		color: var(--local);
		background: var(--local-soft);
	}
	.go {
		position: absolute;
		top: var(--s-4);
		right: var(--s-4);
		color: var(--muted);
		opacity: 0;
		transform: translateX(-4px);
		transition:
			opacity var(--t-state) var(--ease),
			transform var(--t-state) var(--ease);
	}
	.tile:hover .go {
		opacity: 1;
		transform: none;
	}
</style>
