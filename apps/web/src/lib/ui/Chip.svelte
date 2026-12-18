<script lang="ts">
	import type { Snippet } from 'svelte';
	import Icon from './Icon.svelte';

	let {
		tone = 'neutral',
		icon,
		children
	}: {
		tone?: 'neutral' | 'local' | 'accent' | 'warning' | 'danger';
		icon?: string;
		children: Snippet;
	} = $props();
</script>

<span class="chip {tone}">
	{#if icon}<Icon name={icon} size={14} />{/if}
	{@render children()}
</span>

<style>
	.chip {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		min-height: 26px;
		padding: 0 10px;
		border-radius: 999px;
		font-size: var(--fs-12);
		font-weight: 550;
		font-family: var(--font-label-mono);
		letter-spacing: 0.01em;
		border: 1px solid var(--line);
		background: var(--tile);
		color: var(--muted);
		max-inline-size: 100%;
	}
	.local {
		color: var(--local);
		background: var(--local-soft);
		border-color: color-mix(in srgb, var(--local) 30%, transparent);
	}
	.accent {
		color: var(--accent);
		background: var(--primary-soft);
		border-color: color-mix(in srgb, var(--accent) 30%, transparent);
	}
	.warning {
		color: var(--warning);
		background: color-mix(in srgb, var(--warning) 10%, transparent);
		border-color: color-mix(in srgb, var(--warning) 30%, transparent);
	}
	.danger {
		color: var(--danger);
		background: var(--danger-soft);
	}
</style>
