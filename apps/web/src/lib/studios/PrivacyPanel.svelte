<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import type { Snippet } from 'svelte';
	import { focusFile } from '#lib/focus.js';
	import Button from '#lib/ui/Button.svelte';
	import Icon from '#lib/ui/Icon.svelte';

	let {
		label,
		onclear,
		children
	}: {
		label: string;
		/** Left out while there's nothing to clear. */
		onclear?: () => void;
		children: Snippet;
	} = $props();

	function clear() {
		onclear?.();
		void focusFile();
	}
</script>

<section class="card review" aria-label={label}>
	<header>
		<span><Icon name="shield" size={16} /> {tr('Not saved to shelf')}</span>
		{#if onclear}
			<Button size="sm" variant="ghost" icon="trash" onclick={clear}>{tr('Clear')}</Button>
		{/if}
	</header>
	{@render children()}
</section>

<style>
	.review {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: var(--s-4);
		padding: clamp(12px, 3vw, 24px);
		overflow-wrap: anywhere;
	}
	header,
	header span,
	.review :global(.task-actions) {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--s-2);
	}
	header {
		justify-content: space-between;
		font-size: var(--fs-14);
		color: var(--local);
	}
	/* It comes and goes in the space around the line, so nothing below moves. */
	header :global(.btn) {
		margin-block: -12px;
	}
	header span {
		flex: 1;
		flex-wrap: nowrap;
	}
	.review :global(.btn) {
		white-space: normal;
		max-width: 100%;
	}
	.review :global(.task-field) {
		display: grid;
		gap: var(--s-2);
		grid-template-columns: minmax(0, 1fr);
		font-weight: 600;
	}
	.review :global(.input) {
		min-width: 0;
		font-weight: 400;
	}
	.review :global(h2) {
		font-size: var(--fs-20);
	}
	.review :global([role='alert']) {
		color: var(--danger);
	}
	.review :global(.readings) {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(min(100%, var(--reading, 210px)), 1fr));
		margin: 0;
		gap: var(--s-2);
	}
	.review :global(.readings > div),
	.review :global(.review-row) {
		padding: var(--s-3);
		border-radius: var(--r-input);
		background: var(--tile);
	}
	.review :global(dt) {
		color: var(--muted);
		font-size: var(--fs-14);
	}
	.review :global(dd) {
		margin: var(--s-1) 0 0;
		font-weight: 600;
	}
	.review :global(.review-list) {
		list-style: none;
		margin: 0;
		padding: 4px;
		display: grid;
		gap: 6px;
		max-height: 24rem;
		overflow: auto;
	}
	.review :global(.review-row) {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: var(--s-2);
	}
</style>
