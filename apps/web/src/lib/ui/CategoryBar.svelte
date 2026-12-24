<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import Icon from './Icon.svelte';

	/**
	 * Stays under the header. On a category's page `current` marks it. With `spy`, the links lead to
	 * sections of this page (by ID) and the one being read is marked.
	 */
	let {
		items,
		current = '',
		spy = false
	}: {
		items: { id: string; title: string; icon: string; href: string }[];
		current?: string;
		spy?: boolean;
	} = $props();
	let bar: HTMLElement;
	let reading = $state('');
	/** The section just asked for. The last ones can't reach the top, so scrolling alone would miss them. */
	let chosen = $state('');
	const active = $derived(spy ? chosen || reading : current);

	/** Scrolling the page ends that. Using the bar doesn't: it must not move under a finger. */
	function moveOn(event: Event) {
		const scrolls =
			event instanceof KeyboardEvent
				? /^(Page|Arrow[UD]|Home|End| )/.test(event.key)
				: !bar.contains(event.target as Node);
		if (scrolls) chosen = '';
	}

	/** Brings a link to the middle where the bar scrolls sideways, without moving the page. */
	function centre(link: Element | null, behavior: ScrollBehavior) {
		if (!link) return;
		const { left, width } = link.getBoundingClientRect();
		const box = bar.getBoundingClientRect();
		bar.scrollBy({ left: left + width / 2 - box.left - box.width / 2, behavior });
	}

	$effect(() => {
		if (!spy) return;
		const asked = items.find(({ id }) => location.hash === `#${id}`)?.id;
		if (asked) {
			chosen = asked;
			centre(bar.querySelector(`[href="#${asked}"]`), 'instant');
		}
		const inView = new Set<string>();
		const observer = new IntersectionObserver(
			(entries) => {
				for (const { isIntersecting, target } of entries)
					inView[isIntersecting ? 'add' : 'delete'](target.id);
				reading = items.find(({ id }) => inView.has(id))?.id ?? reading;
			},
			// A band just below the bar.
			{ rootMargin: '-160px 0px -55%' }
		);
		for (const { id } of items) {
			const section = document.getElementById(id);
			if (section) observer.observe(section);
		}
		return () => observer.disconnect();
	});

	$effect(() => {
		if (active && !chosen) centre(bar.querySelector('[aria-current]'), spy ? 'auto' : 'instant');
	});

	function choose(event: MouseEvent & { currentTarget: Element }, id: string) {
		// Now, not once it is marked: in Chrome that would stop the page on its way to the section.
		centre(event.currentTarget, 'instant');
		if (spy) chosen = id;
	}
</script>

<svelte:window onwheel={moveOn} ontouchmove={moveOn} onpointerdown={moveOn} onkeydown={moveOn} />

<div class="wrap no-print">
	<nav class="container" aria-label={tr('Categories')} bind:this={bar}>
		{#each items as item (item.id)}
			<a
				href={item.href}
				data-cat={item.id}
				aria-current={active === item.id ? (spy ? 'true' : 'page') : undefined}
				onclick={(event) => choose(event, item.id)}
			>
				<Icon name={item.icon} size={16} />{tr(item.title)}
			</a>
		{/each}
	</nav>
</div>

<style>
	.wrap {
		position: sticky;
		z-index: 15;
		top: var(--header-h);
		border-block-end: 1px solid var(--line);
		background: var(--bg);
	}
	nav {
		display: flex;
		gap: 4px;
		padding-block: 6px;
		overflow-x: auto;
		overscroll-behavior-x: contain;
		scroll-behavior: smooth;
		scrollbar-width: none;
	}
	nav::-webkit-scrollbar {
		display: none;
	}
	a {
		display: inline-flex;
		align-items: center;
		flex: none;
		gap: 7px;
		min-block-size: 38px;
		padding-inline: 10px;
		border-radius: var(--r-btn);
		color: var(--muted);
		font-size: var(--fs-14);
		font-weight: 550;
		white-space: nowrap;
	}
	a > :global(svg) {
		color: var(--cat, var(--accent));
	}
	a:hover {
		background: var(--tile);
		color: var(--text);
		text-decoration: none;
	}
	a[aria-current] {
		background: color-mix(in srgb, var(--cat, var(--accent)) var(--tint), transparent);
		color: var(--text);
	}
	a:focus-visible {
		outline-offset: -2px;
	}
	@media (pointer: coarse) {
		a {
			min-block-size: 44px;
		}
	}
	/* A mouse can't swipe: show all of them, in a second row if there is no room for one. */
	@media (width >= 800px) {
		nav {
			flex-wrap: wrap;
			gap: 0;
			padding-inline: 25px;
		}
		a {
			gap: 5px;
			padding-inline: 7px;
			font-size: 0.8125rem;
		}
	}
</style>
