<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import Icon from '#lib/ui/Icon.svelte';

	/** A text of the made-up shop. A flag in it is a button. */
	let { text, onflag }: { text: string; onflag: (flag: string) => void } = $props();
	const parts = $derived(text.split(/(flag\{[\w-]+\})/));
</script>

{#each parts as part, i (i)}{#if i % 2}<button
			type="button"
			onclick={() => onflag(part)}
			aria-label="{part}: {tr('Take the flag')}"
		>
			<Icon name="flag" size={14} /><span>{part}</span>
		</button>{:else}{part}{/if}{/each}

<style>
	button {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		min-height: 32px;
		max-width: 100%;
		padding: 2px 10px;
		border: 2px solid var(--accent);
		border-radius: 999px;
		background: var(--primary-soft);
		color: var(--text);
		font: 600 var(--fs-14) var(--font-mono);
		text-align: start;
		overflow-wrap: anywhere;
		cursor: pointer;
	}
	button:hover {
		background: var(--tile-hover);
	}
	@media (pointer: coarse) {
		button {
			min-height: 44px;
		}
	}
	@media (prefers-reduced-motion: no-preference) {
		button {
			animation: found 600ms var(--ease-spring);
		}
	}
	@keyframes found {
		from {
			transform: scale(0.85);
			opacity: 0.3;
		}
	}
</style>
