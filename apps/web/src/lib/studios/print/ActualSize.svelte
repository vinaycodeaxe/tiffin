<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import Icon from '#lib/ui/Icon.svelte';
</script>

<p class="actual">
	<Icon name="printer" size={18} />
	<span>
		{tr(
			'Print at “Actual size” or 100%. “Fit to page” changes the measurements. In the print dialog choose the same paper as here.'
		)}
	</span>
</p>

<style>
	.actual {
		display: flex;
		gap: var(--s-2);
		padding: var(--s-3);
		border-radius: var(--r-input);
		background: var(--tile);
		font-size: var(--fs-14);
	}
	.actual :global(svg) {
		flex: none;
		margin-top: 1px;
		color: var(--local);
	}
</style>
