<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import type { TFile, ToolMeta } from '@tiffin/core';
	import type { Catalogue } from '#lib/catalogue.js';
	import { ui } from '#lib/stores/ui.svelte.js';
	import Button from './Button.svelte';

	let { cat, files, tools }: { cat: Catalogue; files: TFile[]; tools: ToolMeta[] } = $props();
	const more = $derived(tools.filter((t) => t.temporary));
</script>

{#if more.length}
	<details>
		<summary>{tr('More tools for these files')}</summary>
		<div>
			{#each more as tool (tool.id)}
				<Button
					size="sm"
					icon={tool.icon}
					onclick={() => ui.openWithFiles(cat.toolHref(tool), files, tool)}
				>
					{tr(tool.title)}
				</Button>
			{/each}
		</div>
	</details>
{/if}

<style>
	summary {
		cursor: pointer;
		padding: var(--s-2) 0;
	}
	div {
		display: flex;
		gap: var(--s-2);
		flex-wrap: wrap;
	}
	div :global(.btn) {
		max-width: 100%;
		white-space: normal;
		line-height: var(--lines, 1.25);
	}
</style>
