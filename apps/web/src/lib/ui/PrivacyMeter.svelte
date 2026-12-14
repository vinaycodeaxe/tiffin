<script lang="ts">
	import { link } from '#lib/paths.js';
	import { ledger } from '#lib/stores/ledger.svelte.js';
	import Icon from './Icon.svelte';

	/** Header chip: live proof that nothing is being sent. */
	const crossRequests = $derived(ledger.crossOrigin.reduce((n, c) => n + c.requests, 0));
</script>

<a
	class="meter"
	class:offline={!ledger.online}
	class:alert={crossRequests > 0 || ledger.uploads > 0}
	href={link('/privacy')}
	title="Open the Privacy center"
>
	<span class="dot" aria-hidden="true"></span>
	{#if !ledger.online}
		<Icon name="plane" size={14} />
		<span class="mono">Offline ✓</span>
	{:else}
		<Icon name="shield" size={14} />
		<span class="mono">0 B sent</span>
	{/if}
	<span class="visually-hidden">— no files have been uploaded. Open the Privacy center.</span>
</a>

<style>
	.meter {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		height: 32px;
		padding: 0 10px;
		border-radius: 999px;
		color: var(--local);
		background: var(--local-soft);
		border: 1px solid color-mix(in srgb, var(--local) 30%, transparent);
		font-size: var(--fs-12);
		font-weight: 600;
		text-decoration: none;
		white-space: nowrap;
	}
	.meter:hover {
		text-decoration: none;
		border-color: var(--local);
	}
	.dot {
		width: 6px;
		height: 6px;
		border-radius: 50%;
		background: currentColor;
		animation: breathe 3s var(--ease) infinite;
	}
	@keyframes breathe {
		50% {
			opacity: 0.3;
		}
	}
	.alert {
		color: var(--warning);
		background: color-mix(in srgb, var(--warning) 10%, transparent);
	}
	:global([data-calm='true']) .dot {
		animation: none;
	}
</style>
