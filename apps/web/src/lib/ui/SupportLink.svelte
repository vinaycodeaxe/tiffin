<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { SITE } from '#lib/site.js';
	import Icon from './Icon.svelte';

	let { afterResult = false, header = false }: { afterResult?: boolean; header?: boolean } =
		$props();
</script>

{#snippet profile()}
	<a
		class:tip={afterResult || header}
		class:header
		href={SITE.coffee}
		target="_blank"
		rel="noopener noreferrer"
		referrerpolicy="no-referrer"
		data-sveltekit-preload-data="off"
		aria-label={tr('Buy me a coffee')}
		title={tr('Opens Buy Me a Coffee in a new tab')}
	>
		{#if afterResult || header}<Icon name="coffee" size={header ? 19 : 17} />{/if}
		<span>{tr('Buy me a coffee')}</span>
		{#if !header}<Icon name="external-link" size={14} />{/if}
	</a>
{/snippet}

{#if SITE.coffee}
	{#if afterResult}
		<p class="thanks">
			<span>{tr('Saved you time? A coffee helps keep Tiffin free.')}</span>
			{@render profile()}
		</p>
	{:else}
		{@render profile()}
	{/if}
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
	.thanks {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: 6px 12px;
		color: var(--muted);
		font-size: var(--fs-14);
	}
	.thanks > span {
		max-width: 26ch;
		text-wrap: balance;
	}
	.header {
		flex: none;
		justify-content: center;
		white-space: nowrap;
	}
	:global([data-calm='true']) .header {
		display: none;
	}
	@media (375px <= width < 600px) {
		.header {
			padding-inline: 8px;
		}
		.header span {
			width: 4.5em;
			font-size: var(--fs-12);
			line-height: 1.2;
			white-space: normal;
			text-wrap: balance;
		}
	}
	@media (width < 375px), (800px <= width < 1100px) {
		.header {
			width: 44px;
			padding: 0;
		}
		.header span {
			display: none;
		}
	}
	@media (min-width: 720px) {
		.thanks {
			margin-inline-start: auto;
		}
	}
	@media (width < 1320px) {
		:global(html:not([lang='en'])) .header {
			width: 44px;
			padding: 0;
		}
		:global(html:not([lang='en'])) .header span {
			display: none;
		}
	}
	@media (pointer: coarse) {
		a,
		.tip {
			min-height: 44px;
		}
	}
</style>
