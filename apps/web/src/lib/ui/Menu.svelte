<script lang="ts">
	import type { Snippet } from 'svelte';
	import Icon from './Icon.svelte';

	/** A few secondary actions behind one button. They stay ordinary buttons and links in the page. */
	let { label, children }: { label: string; children: Snippet } = $props();
	let menu: HTMLDetailsElement;

	function close(refocus = false) {
		if (!menu.open) return;
		menu.open = false;
		if (refocus) menu.querySelector('summary')?.focus();
	}

	function leave(event: Event) {
		const target = event.target as Node;
		// Pressing a button in Safari focuses not the button but the closest focusable element around it.
		if (menu.contains(target) || (event.type === 'focusin' && target.contains(menu))) return;
		close();
	}

	function onKey(event: KeyboardEvent) {
		if (event.key === 'Escape') close(true);
	}
</script>

<!-- A press or keyboard focus anywhere else closes it, and so does Escape. -->
<svelte:window onpointerdown={leave} onfocusin={leave} onkeydown={onKey} />

<details bind:this={menu}>
	<summary aria-label={label} title={label}><Icon name="ellipsis" size={20} /></summary>
	<div>{@render children()}</div>
</details>

<style>
	details {
		position: relative;
	}
	summary {
		display: grid;
		place-items: center;
		inline-size: 40px;
		block-size: 40px;
		border-radius: var(--r-btn);
		color: var(--muted);
		cursor: pointer;
		list-style: none;
	}
	summary::-webkit-details-marker {
		display: none;
	}
	summary:hover,
	details[open] summary {
		background: var(--tile);
		color: var(--text);
	}
	div {
		position: absolute;
		z-index: 10;
		inset-block-start: calc(100% + 6px);
		inset-inline-end: 0;
		display: grid;
		gap: 2px;
		inline-size: max-content;
		max-inline-size: min(300px, calc(100vw - 32px));
		padding: 6px;
		border: 1px solid var(--line-strong);
		border-radius: 14px;
		background: var(--surface);
		box-shadow: var(--shadow-2);
		/* Safari could hold the page in place by an item in here. The press that closed the menu then moved the
		   page, and landed on whatever came under it. */
		overflow-anchor: none;
	}
	div :global(.btn) {
		justify-content: flex-start;
		min-block-size: 44px;
		line-height: var(--lines, 1.3);
		text-align: start;
	}
	@media (pointer: coarse) {
		summary {
			inline-size: 44px;
			block-size: 44px;
		}
	}
</style>
