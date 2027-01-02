<script lang="ts">
	import { language, tr } from '#lib/i18n/messages.svelte.js';
	import Button from '#lib/ui/Button.svelte';

	let {
		first,
		count,
		size,
		total,
		more = false,
		disabled = false,
		onturn
	}: {
		/** Position of the first row shown, from 0. */
		first: number;
		/** How many are shown. */
		count: number;
		size: number;
		/** Unknown when it would take too long to count. */
		total?: number | null;
		/** There are more after these, when the total is unknown. */
		more?: boolean;
		disabled?: boolean;
		onturn: (first: number) => void;
	} = $props();
	const end = $derived(first + count);
	const next = $derived(typeof total === 'number' ? end < total : more);
</script>

<nav class="pager" aria-label={tr('Pages of rows')}>
	<p role="status">
		{#if typeof total === 'number'}
			{count
				? tr('Rows {from} to {to} of {total}', {
						from: (first + 1).toLocaleString(language.intl),
						to: end.toLocaleString(language.intl),
						total: total.toLocaleString(language.intl)
					})
				: tr('No rows.')}
		{:else}
			{tr('Rows {from} to {to}', {
				from: (first + 1).toLocaleString(language.intl),
				to: end.toLocaleString(language.intl)
			})}
		{/if}
	</p>
	<div>
		<Button
			size="sm"
			disabled={disabled || first === 0}
			onclick={() => onturn(Math.max(0, first - size))}
		>
			{tr('Previous')}
		</Button>
		<Button size="sm" disabled={disabled || !next} onclick={() => onturn(first + size)}>
			{tr('Next')}
		</Button>
		{#if typeof total === 'number' && total > size * 2}
			<Button
				size="sm"
				variant="ghost"
				disabled={disabled || !next}
				onclick={() => onturn(Math.floor((total - 1) / size) * size)}
			>
				{tr('Last')}
			</Button>
		{/if}
	</div>
</nav>

<style>
	.pager,
	div {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--s-2);
	}
	.pager {
		justify-content: space-between;
	}
	p {
		font-size: var(--fs-14);
		font-variant-numeric: tabular-nums;
	}
</style>
