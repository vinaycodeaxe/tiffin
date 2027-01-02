<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';

	/** A text in which “{name}” stands for code or an address. Those are the same in every language. */
	let { text, code = {} }: { text: string; code?: Record<string, string> } = $props();
	/** Code is a list of pieces. The two hyphens of an SQL note stay together at the end of a line. */
	const parts = $derived(
		tr(text)
			.split(/\{(\w+)\}/)
			.map((part, i) => (i % 2 ? (code[part] ?? part).split(/(--)/) : part))
	);
</script>

{#each parts as part, i (i)}{#if typeof part === 'string'}{part}{:else}<code dir="ltr">
			{#each part as piece, j (j)}<span class:whole={j % 2}>{piece}</span>{/each}
		</code>{/if}{/each}

<style>
	code {
		padding: 1px 5px;
		border-radius: 6px;
		background: var(--tile);
		border: 1px solid var(--line);
		white-space: pre-wrap;
		overflow-wrap: anywhere;
	}
	.whole {
		white-space: nowrap;
	}
</style>
