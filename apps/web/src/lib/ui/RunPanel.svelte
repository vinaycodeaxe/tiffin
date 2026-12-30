<script lang="ts">
	import { onMount, type Snippet } from 'svelte';
	import { holdFocus } from '#lib/focus.js';

	interface Props {
		/** Keep the main button in view, wherever its place on the page is. */
		pinned: boolean;
		/** Something runs. On phones the card makes way for the work, and a bar says how far it is all along the page. */
		working?: boolean;
		/** The card with the settings. */
		children: Snippet;
		/** `free`: not right after `working`, when a tap may still be meant for the Stop button that was in this place. */
		button: Snippet<[free: boolean]>;
		after?: Snippet;
	}
	/**
	 * What a tool or recipe runs with, and the button that runs it. On wide screens that is one card beside the files. On
	 * phones it is the workspace's own content, so that the button can stay in view all along the workspace.
	 */
	let { pinned, working = false, children, button, after }: Props = $props();

	let height = $state(0);
	let free = $state(true);
	$effect(() => {
		if (working) return void (free = false);
		const timer = setTimeout(() => (free = true), 500);
		return () => clearTimeout(timer);
	});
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

<aside bind:offsetHeight={height} style:--height="{height}px" class:working>
	{@render children()}
	<div class="run" class:pinned={pinned && !working && !typing} {@attach holdFocus()}>
		{@render button(free)}
	</div>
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
		/* As high as its button, also while another one takes its place: WebKit measures it without any then. */
		box-sizing: content-box;
		min-block-size: 52px;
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
	@media (width < 960px) {
		.working > :global(.card) {
			display: none;
		}
		.working .run {
			position: fixed;
			z-index: 6;
			inset: auto 0 calc(57px + env(safe-area-inset-bottom));
			min-block-size: 44px;
			margin: 0;
			padding: 10px var(--s-4);
			background: var(--surface);
			border-block-start: 1px solid var(--line);
		}
		:global(html:has(aside.working)) {
			scroll-padding-bottom: calc(57px + env(safe-area-inset-bottom) + 80px);
		}
		/* The end of the page stays clear of the bar. */
		:global(body:has(aside.working)) {
			padding-block-end: 66px;
		}
	}
	@media (width >= 800px) {
		.pinned {
			bottom: 0;
		}
		:global(html:has(.run.pinned)) {
			scroll-padding-bottom: 80px;
		}
	}
	@media (720px <= width < 960px) {
		.working .run {
			padding-inline: var(--s-6);
		}
	}
	@media (800px <= width < 960px) {
		.working .run {
			inset-block-end: 0;
			padding-block-end: calc(10px + env(safe-area-inset-bottom));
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
