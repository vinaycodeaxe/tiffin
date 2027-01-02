<script lang="ts">
	import { language, tr } from '#lib/i18n/messages.svelte.js';

	let {
		counts,
		repeat = $bindable()
	}: {
		/** For each column, how many merged cells have a number that belongs to more rows than the first. */
		counts: number[];
		repeat: boolean;
	} = $props();
	const count = $derived(counts.reduce((sum, n) => sum + n, 0));
</script>

{#if count}
	<label class="check">
		<input type="checkbox" bind:checked={repeat} />
		{tr('Repeat the numbers in merged cells ({count}) on every row, not only the first', {
			count: count.toLocaleString(language.intl)
		})}
	</label>
{/if}
