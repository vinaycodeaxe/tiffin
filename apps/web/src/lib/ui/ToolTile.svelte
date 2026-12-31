<script lang="ts">
	import { formatBytes } from '@tiffin/core';
	import { tr } from '#lib/i18n/messages.svelte.js';
	import type { Tile } from '#lib/registry.js';
	import Icon from './Icon.svelte';

	/** `label: false` where the section already says what all of its tools need. */
	let { tool, label = true }: { tool: Tile; label?: boolean } = $props();
	const exception = $derived.by(() => {
		if (tool.note) return tool.note;
		if (!label) return '';
		if (tool.chrome) return tr('Chrome only');
		if (!tool.download) return '';
		const size = formatBytes(tool.download, 0).replace(' ', '\u00a0');
		return tool.downloadsMore ? tr('from {size} once', { size }) : tr('{size} once', { size });
	});
</script>

<a class="tile" data-cat={tool.category} href={tool.href}>
	<span class="symbol"><Icon name={tool.icon} size={20} /></span>
	<span class="body">
		<span class="title">{tr(tool.title)}</span>
		<span class="sum">{tr(tool.summary)}</span>
		{#if exception}<span class="tag">{exception}</span>{/if}
	</span>
</a>

<style>
	/* A row in a list (ToolList) on phones, a card in a grid on wider screens. */
	.tile {
		display: grid;
		grid-template-columns: auto minmax(0, 1fr);
		align-items: center;
		gap: var(--s-3);
		padding: 10px var(--s-3);
		border: 0 solid var(--line);
		color: var(--text);
		text-decoration: none;
	}
	.tile:hover {
		background: var(--tile);
		text-decoration: none;
	}
	/* Scope the whole tile once, not each child of every prerendered catalogue entry. */
	.tile :global(.body) {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		gap: 0 var(--s-2);
		min-inline-size: 0;
	}
	.tile :global(.title) {
		font-weight: 600;
		font-size: 0.9375rem;
		line-height: var(--lines, 1.35);
		letter-spacing: -0.01em;
	}
	.tile :global(.sum) {
		flex: 1 0 100%;
		order: 1;
		color: var(--muted);
		font-size: 0.8125rem;
		line-height: var(--lines, 1.4);
	}
	.tile :global(.tag) {
		padding: 1px 7px;
		border-radius: 6px;
		background: var(--tile);
		color: var(--muted);
		font-size: var(--fs-12);
		font-weight: 550;
		line-height: var(--lines, 1.5);
	}
	@media (width < 640px) {
		/* The list clips its rounded corners, so keep the focus ring inside the row. */
		.tile:focus-visible {
			outline-offset: -2px;
		}
		.tile:hover :global(.tag) {
			background: var(--surface);
		}
	}
	@media (width >= 640px) {
		.tile {
			align-items: start;
			block-size: 100%;
			padding: var(--s-4);
			border-width: 1px;
			border-radius: var(--r-tile);
			background: var(--surface);
			transition:
				border-color var(--t-state) var(--ease),
				transform var(--t-state) var(--ease),
				box-shadow var(--t-state) var(--ease);
		}
		.tile:hover {
			border-color: color-mix(in srgb, var(--cat, var(--accent)) 55%, var(--line));
			background: var(--surface);
			box-shadow: var(--shadow-2);
			transform: translateY(-2px);
		}
		.tile:active {
			transform: none;
		}
		.tile :global(.body) {
			gap: 3px var(--s-2);
		}
		.tile :global(.title) {
			font-size: var(--fs-16);
			line-height: var(--lines, 1.3);
		}
		.tile :global(.sum) {
			font-size: var(--fs-14);
		}
	}
</style>
