<script lang="ts">
	import { onMount, type Snippet } from 'svelte';

	interface Props {
		/** Keep the main button in view, wherever its place on the page is. */
		pinned: boolean;
		/** The card with the settings. */
		children: Snippet;
		button: Snippet;
		after?: Snippet;
	}
	/**
	 * What a tool or recipe runs with, and the button that runs it. On wide screens that is one card beside the files. On
	 * phones it is the workspace's own content, so that the button can stay in view all along the workspace.
	 */
	let { pinned, children, button, after }: Props = $props();

	let height = $state(0);
	/** The on-screen keyboard is open. Back in its own place, the button can't cover the field in use. */
	let typing = $state(false);

	onMount(() => {
		const view = window.visualViewport;
		if (!view) return;
		// Nothing else takes this much from the visible part of the page and not from the page itself.
		const check = () => {
			typing = document.documentElement.clientHeight - view.height * view.scale > 150;
		};
		view.addEventListener('resize', check);
		return () => view.removeEventListener('resize', check);
	});
</script>

<aside bind:offsetHeight={height} style:--height="{height}px">
	{@render children()}
	<div class="run" class:pinned={pinned && !typing}>{@render button()}</div>
	{@render after?.()}
</aside>

<style>
	aside {
		display: contents;
	}
	/* The room around a pinned button is there all the time, so nothing moves when it is let go. */
	.run {
		display: grid;
		gap: var(--s-2);
		margin-block: calc(-1 * var(--s-2));
		padding-block: var(--s-2);
	}
	.pinned {
		position: sticky;
		z-index: 5;
		bottom: calc(57px + env(safe-area-inset-bottom));
		background: linear-gradient(transparent, var(--behind, var(--bg)) 10px);
	}
	/* What gets focus or is scrolled to stays clear of it too, as of the tab bar (app.css). */
	:global(html:has(.run.pinned)) {
		scroll-padding-bottom: calc(57px + env(safe-area-inset-bottom) + 80px);
	}
	@media (width >= 800px) {
		.pinned {
			bottom: 0;
		}
		:global(html:has(.run.pinned)) {
			scroll-padding-bottom: 80px;
		}
	}
	@media (width >= 960px) {
		/* If it's taller than the window, it stops once its end is in view instead of its start. */
		aside {
			--behind: var(--surface);
			display: flex;
			flex-direction: column;
			grid-area: 1 / 2 / 3;
			position: sticky;
			top: min(var(--header-h) + 16px, 100dvh - var(--height) - 16px);
			min-inline-size: 0;
			background: var(--surface);
			border: 1px solid var(--line);
			border-radius: var(--r-tile);
			box-shadow: var(--shadow-1);
		}
		aside > :global(.card) {
			border: 0;
			box-shadow: none;
		}
		.run {
			margin-block-end: 0;
			padding: var(--s-2) var(--s-4) var(--s-4);
			border-radius: 0 0 15px 15px;
		}
	}
</style>
