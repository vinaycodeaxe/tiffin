<script lang="ts" generics="T extends object">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { tick, type Snippet } from 'svelte';
	import Button from '#lib/ui/Button.svelte';

	/**
	 * `label` is what a line is called, also within a sentence such as “Add {label}”. For a word with several
	 * meanings, say everything in full instead with `title`, `addLabel` and `removeLabel`.
	 */
	let {
		items = $bindable(),
		label = '',
		title = (index) => `${label} ${index}`,
		addLabel,
		removeLabel = (index) => tr('Remove {label} {index}', { label: label.toLowerCase(), index }),
		create,
		min = 1,
		max,
		children
	}: {
		items: T[];
		label?: string;
		title?: (index: number) => string;
		addLabel?: string;
		removeLabel?: (index: number) => string;
		create: () => T;
		min?: number;
		max: number;
		children: Snippet<[T]>;
	} = $props();
	let list: HTMLDivElement;

	async function focus(index: number) {
		await tick();
		const row = list.querySelectorAll('fieldset')[index];
		// With no rows left, that's the button that adds one.
		(row?.querySelector('input') ?? (list.nextElementSibling as HTMLElement)).focus();
	}

	function add() {
		items.push(create());
		void focus(items.length - 1);
	}

	function remove(i: number) {
		items.splice(i, 1);
		void focus(Math.min(items.length - 1, i));
	}
</script>

<div class="rows" bind:this={list}>
	{#each items as item, i (item)}
		<fieldset>
			<legend>{title(i + 1)}</legend>
			{@render children(item)}
			{#if items.length > min}
				<Button variant="ghost" size="sm" icon="trash" onclick={() => remove(i)}>
					{removeLabel(i + 1)}
				</Button>
			{/if}
		</fieldset>
	{/each}
</div>
<Button icon="plus" disabled={items.length >= max} onclick={add}>
	{addLabel ?? tr('Add {label}', { label: label.toLowerCase() })}
</Button>
{#if items.length >= max}<p class="hint muted">{tr('Limit reached: {max} lines.', { max })}</p>{/if}

<style>
	.rows {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: var(--s-3);
	}
</style>
