<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import type { taskLinks } from '#lib/registry.js';
	import Icon from './Icon.svelte';

	let { tasks }: { tasks: ReturnType<typeof taskLinks> } = $props();
</script>

<nav aria-labelledby="tasks-h">
	<h2 id="tasks-h">{tr('Browse by task')}</h2>
	<div>
		{#each tasks as task (task.href)}
			<a href={task.href}><Icon name={task.icon} size={18} />{tr(task.title)}</a>
		{/each}
	</div>
</nav>

<style>
	nav {
		margin-block-start: var(--s-4);
	}
	h2 {
		font-size: var(--fs-20);
		margin-block-end: var(--s-3);
	}
	div {
		display: grid;
		gap: var(--s-2);
		grid-template-columns: repeat(2, minmax(0, 1fr));
	}
	a {
		display: flex;
		align-items: center;
		gap: var(--s-2);
		min-block-size: 44px;
		padding: var(--s-2) var(--s-3);
		border-radius: var(--r-btn);
		background: var(--tile);
		color: var(--text);
		font-size: var(--fs-14);
		line-height: var(--lines, 1.3);
		font-weight: 550;
	}
	a :global(svg) {
		flex: none;
		color: var(--accent);
	}
	a:hover {
		background: var(--tile-hover);
		text-decoration: none;
	}
	@media (max-width: 599px) {
		h2 {
			margin-block-end: var(--s-2);
		}
		div,
		a {
			gap: 6px;
		}
		a {
			padding: 6px var(--s-2);
			text-wrap: balance;
		}
	}
	@media (min-width: 600px) {
		div {
			grid-template-columns: repeat(3, minmax(0, 1fr));
		}
	}
	@media (min-width: 1040px) {
		div {
			grid-template-columns: repeat(6, minmax(0, 1fr));
		}
	}
</style>
