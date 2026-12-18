<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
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
	title={tr('Open the Privacy center')}
>
	<span class="dot" aria-hidden="true"></span>
	{#if !ledger.online}
		<Icon name="plane" size={14} />
		<span class="mono">{tr('Offline ✓')}</span>
	{:else}
		<Icon name="shield" size={14} />
		<span class="mono">{tr('0 B sent')}</span>
	{/if}
	<span class="visually-hidden">
		{tr('— no files have been uploaded. Open the Privacy center.')}
	</span>
</a>

<style>
	/* The pill is drawn by ::before, so fingers can get a taller target than the pill. */
	.meter {
		--bg: var(--local-soft);
		--bd: color-mix(in srgb, var(--local) 30%, transparent);
		position: relative;
		isolation: isolate;
		display: inline-flex;
		flex: none;
		align-items: center;
		gap: 6px;
		height: 32px;
		padding: 0 10px;
		border-radius: 999px;
		color: var(--local);
		font-size: var(--fs-12);
		font-weight: 600;
		text-decoration: none;
		white-space: nowrap;
	}
	.meter::before {
		content: '';
		position: absolute;
		inset: 0;
		z-index: -1;
		border-radius: 999px;
		background: var(--bg);
		border: 1px solid var(--bd);
	}
	.meter:hover {
		text-decoration: none;
		--bd: var(--local);
	}
	@media (pointer: coarse) {
		.meter {
			height: 44px;
		}
		.meter::before {
			inset: 6px 0;
		}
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
		--bg: color-mix(in srgb, var(--warning) 10%, transparent);
	}
	@media (width < 480px), (800px <= width < 1100px) {
		.meter {
			width: 44px;
			justify-content: center;
			padding: 0;
		}
		.dot {
			display: none;
		}
		.mono {
			position: absolute;
			clip-path: inset(50%);
			width: 1px;
			height: 1px;
			overflow: hidden;
		}
	}
	:global([data-calm='true']) .dot {
		animation: none;
	}
</style>
