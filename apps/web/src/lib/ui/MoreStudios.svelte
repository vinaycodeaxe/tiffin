<script lang="ts">
	import type { TFile, ToolMeta } from '@tiffin/core';
	import type { Catalogue } from '#lib/catalogue.js';
	import { ui } from '#lib/stores/ui.svelte.js';
	import Button from './Button.svelte';

	let { cat, files, shown }: { cat: Catalogue; files: TFile[]; shown: ToolMeta[] } = $props();
	const more = $derived(
		cat.compatibleTools(files).filter((t) => t.temporary && !shown.includes(t))
	);
</script>

{#if more.length}
	<details>
		<summary>More tools for these files</summary>
		<div>
			{#each more as tool (tool.id)}
				<Button
					size="sm"
					icon={tool.icon}
					onclick={() => ui.openWithFiles(cat.toolHref(tool), files, tool)}
				>
					{tool.title}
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
</style>
