<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import type { ToolCard } from '#lib/registry.js';
	import Icon from './Icon.svelte';

	let { tool, size = 'sm' }: { tool: ToolCard; size?: 'sm' | 'lg' } = $props();
	const ai = $derived(tool.ai);
	const pixels = $derived(size === 'lg' ? 26 : 20);
</script>

<a class="tile {size}" href={tool.href}>
	<span class="ic" class:ai>
		<Icon name={tool.icon} size={pixels} />
	</span>
	<span class="body">
		<span class="title">{tr(tool.title)}</span>
		<span class="sum">{tr(tool.summary)}</span>
	</span>
	<span class="tags mono">
		{#if ai}<span class="tag ai">{tr('AI · on-device')}</span>{/if}
		{#if tool.offlineReady}<span class="tag">{tr('offline')}</span>{/if}
	</span>
</a>

<style>
	.tile {
		--font-mono: var(--font-label-mono);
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
	/* Scope the whole tile once, not each child of every prerendered catalogue entry. */
	.tile :global(.ic) {
		display: grid;
		place-items: center;
		width: 40px;
		height: 40px;
		border-radius: 12px;
		background: var(--tile);
		border: 1px solid var(--line);
		color: var(--accent);
	}
	.lg :global(.ic) {
		width: 52px;
		height: 52px;
		border-radius: 14px;
	}
	.tile :global(.ic.ai) {
		color: var(--local);
		background: var(--local-soft);
		border-color: color-mix(in srgb, var(--local) 25%, transparent);
	}
	.tile :global(.body) {
		display: grid;
		gap: 4px;
		align-content: start;
		grid-column: 2;
		grid-row: 1 / 3;
	}
	.lg :global(.body) {
		grid-column: 1;
		grid-row: auto;
	}
	.tile :global(.title) {
		font-weight: 650;
		font-size: var(--fs-16);
		letter-spacing: -0.01em;
	}
	.lg :global(.title) {
		font-size: var(--fs-20);
	}
	.tile :global(.sum) {
		color: var(--muted);
		font-size: var(--fs-14);
		line-height: 1.4;
	}
	.tile :global(.tags) {
		grid-column: 1 / -1;
		display: flex;
		gap: 6px;
		flex-wrap: wrap;
		font-size: 11px;
	}
	.tile :global(.tag) {
		padding: 2px 7px;
		border-radius: 6px;
		background: var(--tile);
		color: var(--muted);
	}
	.tile :global(.tag.ai) {
		color: var(--local);
		background: var(--local-soft);
	}
	.tile::before,
	.tile::after {
		content: '';
		position: absolute;
		top: calc(var(--s-4) + 8px);
		inset-inline-end: calc(var(--s-4) + 3px);
		width: 10px;
		border-top: 1px solid var(--muted);
		opacity: 0;
		translate: -4px 0;
		transition:
			opacity var(--t-state) var(--ease),
			translate var(--t-state) var(--ease);
	}
	.tile::after {
		width: 7px;
		height: 7px;
		margin: -3px 1px 0 0;
		border-inline-end: 1px solid var(--muted);
		transform: rotate(45deg);
	}
	.tile:dir(rtl)::after {
		transform: rotate(-135deg);
	}
	.tile:hover::before,
	.tile:hover::after {
		opacity: 1;
		translate: none;
	}
</style>
