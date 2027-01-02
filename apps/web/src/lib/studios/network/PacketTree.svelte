<script lang="ts" module>
	import { SvelteSet } from 'svelte/reactivity';
	/** Which branches are open, by name, so that the next packet opens the same ones. */
	const opened = new SvelteSet<string>();
	let fresh = true;
</script>

<script lang="ts">
	import type { Detail } from '@tiffin/tools/security/pcap/explain';
	import { tr } from '#lib/i18n/messages.svelte.js';
	import Icon from '#lib/ui/Icon.svelte';

	let {
		layers,
		chosen,
		onchoose
	}: { layers: Detail[]; chosen: Detail | undefined; onchoose: (detail: Detail) => void } =
		$props();
	let tree = $state<HTMLElement>();
	/** The one that Tab goes to. */
	let current = $state('');

	$effect.pre(() => {
		// The first time, what's said on top is open and the envelopes around it are closed.
		if (!fresh || !layers.length) return;
		fresh = false;
		for (const layer of layers.slice(-2)) opened.add(`/${layer.name}`);
	});
	const first = $derived(layers[0] ? `/${layers[0].name}#0` : '');

	function choose(detail: Detail, id: string, path: string, event?: Event) {
		current = id;
		if (detail.inside && event) toggle(path);
		onchoose(detail);
	}
	function toggle(path: string) {
		if (!opened.delete(path)) opened.add(path);
	}
	const items = () => [...(tree?.querySelectorAll<HTMLElement>('[role="treeitem"]') ?? [])];
	function onkeydown(event: KeyboardEvent) {
		const here = (event.target as HTMLElement).closest<HTMLElement>('[role="treeitem"]');
		if (!here || event.metaKey || event.ctrlKey || event.altKey) return;
		const all = items();
		const i = all.indexOf(here);
		const path = here.dataset.path!;
		let next: HTMLElement | undefined;
		if (event.key === 'ArrowDown') next = all[i + 1];
		else if (event.key === 'ArrowUp') next = all[i - 1];
		else if (event.key === 'Home') next = all[0];
		else if (event.key === 'End') next = all.at(-1);
		else if (event.key === 'ArrowRight') {
			if (here.ariaExpanded === 'false') opened.add(path);
			else if (here.ariaExpanded) next = all[i + 1];
		} else if (event.key === 'ArrowLeft') {
			if (here.ariaExpanded === 'true') opened.delete(path);
			else next = here.parentElement?.closest<HTMLElement>('[role="treeitem"]') ?? undefined;
		} else if (event.key === 'Enter' || event.key === ' ') {
			if (here.ariaExpanded) toggle(path);
		} else return;
		event.preventDefault();
		event.stopPropagation();
		if (next) {
			next.focus();
			next.querySelector<HTMLElement>('.line')?.dispatchEvent(new CustomEvent('walk'));
		}
	}
	/** Opens the way to a detail and goes there, for a click on a byte. */
	export async function reveal(detail: Detail) {
		const way = (list: Detail[], path: string): string | undefined => {
			for (const [i, one] of list.entries()) {
				const here = `${path}/${one.name}`;
				if (one === detail) return `${here}#${i}`;
				const found = one.inside && way(one.inside, here);
				if (found) {
					opened.add(here);
					return found;
				}
			}
			return undefined;
		};
		const id = way(layers, '');
		if (!id) return;
		current = id;
		await Promise.resolve();
		requestAnimationFrame(() => {
			const item = items().find((one) => one.dataset.id === id);
			if (!item || !tree) return;
			const [a, b] = [item.getBoundingClientRect(), tree.getBoundingClientRect()];
			if (a.top < b.top || a.bottom > b.bottom) tree.scrollTop += a.top - b.top - b.height / 3;
		});
	}
</script>

{#snippet branch(list: Detail[], path: string)}
	{#each list as detail, i (i)}
		{@const here = `${path}/${detail.name}`}
		{@const id = `${here}#${i}`}
		{@const open = detail.inside ? opened.has(here) : undefined}
		<li
			role="treeitem"
			aria-expanded={open}
			aria-selected={detail === chosen}
			tabindex={id === (current || first) ? 0 : -1}
			data-path={here}
			data-id={id}
		>
			<div
				class="line"
				onclick={(event) => choose(detail, id, here, event)}
				{...{ onwalk: () => choose(detail, id, here) }}
			>
				<span class="mark">
					{#if detail.inside}<Icon name={open ? 'chevron-down' : 'chevron-right'} size={14} />{/if}
				</span>
				<span>
					<span class="name">{detail.name}</span>
					{#if detail.value}<bdi>{detail.value}</bdi>{/if}
				</span>
			</div>
			{#if detail.inside && open}
				<ul role="group">{@render branch(detail.inside, here)}</ul>
			{/if}
		</li>
	{/each}
{/snippet}

<ul class="tree" role="tree" dir="ltr" aria-label={tr('Content')} bind:this={tree} {onkeydown}>
	{@render branch(layers, '')}
</ul>

<style>
	ul {
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.tree {
		max-height: 30rem;
		overflow: auto;
		padding: var(--s-1);
		border: 1px solid var(--line);
		border-radius: var(--r-input);
		font-size: var(--fs-14);
	}
	ul ul {
		padding-inline-start: 1.1rem;
	}
	.line {
		display: flex;
		gap: 2px;
		padding: 3px var(--s-1);
		border-radius: 6px;
		cursor: pointer;
	}
	.line:hover {
		background: var(--tile);
	}
	li[aria-selected='true'] > .line {
		background: var(--primary-soft);
	}
	li:focus {
		outline: none;
	}
	li:focus-visible > .line {
		outline: 2px solid var(--focus);
		outline-offset: -2px;
	}
	.mark {
		flex: none;
		width: 16px;
		padding-top: 2px;
		color: var(--muted);
	}
	.name {
		color: var(--muted);
	}
	ul[role='tree'] > li > .line .name {
		color: var(--text);
		font-weight: 600;
	}
	bdi {
		overflow-wrap: anywhere;
	}
	@media (pointer: coarse) {
		.line {
			min-height: 36px;
			align-items: center;
		}
		.mark {
			padding-top: 0;
		}
	}
</style>
