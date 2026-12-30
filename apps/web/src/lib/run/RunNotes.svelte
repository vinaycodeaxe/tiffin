<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import type { RunNote } from '#lib/engine/run.svelte.js';
	import Icon from '#lib/ui/Icon.svelte';
	import { clock } from './texts.js';

	interface Props {
		title: string;
		notes: RunNote[];
		/** What the browser or an engine said. */
		technical?: string;
		/** What the tools did and found shows without opening it. */
		result?: boolean;
	}
	/** What happened in a run, for whoever wants to know. */
	let { title, notes, technical, result = false }: Props = $props();
	let open = $state(false);
	const findings = $derived(result ? notes.filter(({ finding }) => finding).slice(-4) : []);
</script>

<details bind:open>
	<summary><Icon name="chevron-right" size={16} />{title}</summary>
	{#if open}
		<ol>
			{#each notes as { at, text }, i (i)}
				<li><span>{clock(at)}</span><span><bdi>{tr(text)}</bdi></span></li>
			{/each}
			{#if technical}
				<li><span></span><code>{technical}</code></li>
			{/if}
		</ol>
	{/if}
</details>
{#if findings.length && !open}
	<ul>
		{#each findings as { text }, i (i)}<li><bdi>{tr(text)}</bdi></li>{/each}
	</ul>
{/if}

<style>
	details {
		color: var(--muted);
		font-size: var(--fs-14);
		line-height: var(--lines, 1.4);
	}
	summary {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		min-block-size: 36px;
		margin-inline-start: -4px;
		padding-inline: 4px 10px;
		border-radius: var(--r-btn);
		cursor: pointer;
	}
	summary:hover {
		color: var(--text);
	}
	summary::-webkit-details-marker {
		display: none;
	}
	summary > :global(svg) {
		flex: none;
	}
	:global([dir='rtl']) summary > :global(svg) {
		scale: -1 1;
	}
	details[open] summary > :global(svg) {
		rotate: 90deg;
	}
	ul {
		display: grid;
		gap: 4px;
		margin: 0;
		/* Below the words of the line above. */
		padding-block-end: var(--s-3);
		padding-inline: 22px 0;
		list-style: none;
		font-size: var(--fs-14);
		line-height: var(--lines, 1.4);
		overflow-wrap: anywhere;
	}
	ol {
		display: grid;
		gap: 4px;
		max-block-size: 320px;
		margin: 0;
		padding: 4px 0 var(--s-2);
		overflow: auto;
		list-style: none;
	}
	ol li {
		display: grid;
		/* As wide as the longest time. */
		grid-template-columns: 7ch minmax(0, 1fr);
		gap: var(--s-3);
		font-variant-numeric: tabular-nums;
	}
	@media (pointer: coarse) {
		summary {
			min-block-size: 44px;
		}
	}
</style>
