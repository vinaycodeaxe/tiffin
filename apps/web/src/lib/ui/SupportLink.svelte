<script lang="ts">
	import { SITE } from '#lib/site.js';
	import Icon from './Icon.svelte';

	let { afterResult = false }: { afterResult?: boolean } = $props();
</script>

{#if SITE.coffee}
	<a
		class:tip={afterResult}
		href={SITE.coffee}
		target="_blank"
		rel="noopener noreferrer"
		referrerpolicy="no-referrer"
		data-sveltekit-preload-data="off"
		title="Opens Buy Me a Coffee in a new tab"
	>
		{#if afterResult}<Icon name="coffee" size={17} />{/if}
		Buy me a coffee <Icon name="external-link" size={14} />
	</a>
{/if}

<style>
	a {
		display: inline-flex;
		align-items: center;
		justify-self: start;
		gap: 6px;
		min-height: 24px;
		font-size: var(--fs-14);
		color: var(--muted);
	}
	a:hover {
		color: var(--text);
	}
	.tip {
		min-height: 36px;
		padding: 4px 12px;
		border-radius: var(--r-btn);
		background: color-mix(in srgb, var(--warning) 7%, transparent);
		border: 1px solid color-mix(in srgb, var(--warning) 30%, transparent);
		color: var(--text);
		font-weight: 550;
	}
	.tip :global(svg) {
		color: var(--warning);
	}
	.tip:hover {
		border-color: var(--warning);
	}
	@media (min-width: 720px) {
		.tip {
			margin-left: auto;
		}
	}
	@media (pointer: coarse) {
		a,
		.tip {
			min-height: 44px;
		}
	}
</style>
