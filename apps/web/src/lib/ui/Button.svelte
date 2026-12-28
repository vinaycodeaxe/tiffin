<script lang="ts">
	import type { Snippet } from 'svelte';
	import type { HTMLButtonAttributes } from 'svelte/elements';
	import Icon from './Icon.svelte';

	type Variant = 'primary' | 'secondary' | 'ghost' | 'danger';
	interface Props extends HTMLButtonAttributes {
		variant?: Variant;
		size?: 'sm' | 'md' | 'lg';
		icon?: string;
		iconRight?: string;
		href?: string;
		target?: string;
		rel?: string;
		download?: string;
		busy?: boolean;
		full?: boolean;
		children?: Snippet;
	}

	let {
		variant = 'secondary',
		size = 'md',
		icon,
		iconRight,
		href,
		target,
		rel,
		download,
		busy = false,
		full = false,
		children,
		...rest
	}: Props = $props();
	const iconSize = $derived(size === 'lg' ? 20 : size === 'sm' ? 16 : 18);
</script>

{#if href}
	<a
		class="btn {variant} {size}"
		class:full
		{href}
		{target}
		rel={target === '_blank' ? (rel ?? 'noopener noreferrer') : rel}
		{download}
		aria-label={rest['aria-label']}
		aria-disabled={rest.disabled ? 'true' : undefined}
	>
		{#if icon}<Icon name={icon} size={iconSize} />{/if}
		{@render children?.()}
		{#if iconRight}<Icon name={iconRight} size={iconSize} />{/if}
	</a>
{:else}
	<button
		class="btn {variant} {size}"
		class:full
		class:busy
		type="button"
		aria-busy={busy || undefined}
		{...rest}
	>
		{#if busy}
			<span class="spinner" aria-hidden="true"></span>
		{:else if icon}
			<Icon name={icon} size={iconSize} />
		{/if}
		{@render children?.()}
		{#if iconRight && !busy}<Icon name={iconRight} size={iconSize} />{/if}
	</button>
{/if}

<style>
	.btn {
		--h: 44px;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		gap: 8px;
		min-height: var(--h);
		padding: 0 16px;
		border-radius: var(--r-btn);
		border: 1px solid transparent;
		font-weight: 600;
		font-size: var(--fs-14);
		letter-spacing: -0.005em;
		line-height: 1;
		cursor: pointer;
		max-inline-size: 100%;
		/* Next to a wide box a button shrinks to its longest word. The page's own setting would let it shrink to a letter. */
		overflow-wrap: break-word;
		text-align: center;
		text-decoration: none;
		user-select: none;
		transition:
			transform var(--t-press) var(--ease),
			background var(--t-micro) var(--ease),
			border-color var(--t-micro) var(--ease),
			box-shadow var(--t-micro) var(--ease),
			color var(--t-micro) var(--ease);
	}
	.btn:hover {
		text-decoration: none;
	}
	.btn:active:not(:disabled) {
		transform: scale(0.97);
	}
	.sm {
		--h: 36px;
		padding: 0 12px;
		font-size: var(--fs-14);
	}
	/* Fingers get full-size targets (44 px), whatever the button's size. */
	@media (pointer: coarse) {
		.sm {
			--h: 44px;
		}
		/* Icon-only buttons too: as wide as they are tall. */
		.btn {
			min-width: var(--h);
		}
	}
	.lg {
		--h: 52px;
		padding: 0 22px;
		font-size: var(--fs-16);
		border-radius: 14px;
	}
	.full {
		width: 100%;
	}
	:global(html:not([lang='en'])) .btn {
		padding-block: 5px;
		line-height: var(--lines, 1.3);
	}
	.primary {
		background: var(--primary);
		color: var(--on-primary);
		box-shadow: var(--shadow-1);
	}
	.primary:hover:not(:disabled) {
		box-shadow: var(--glow);
	}
	.secondary {
		background: var(--tile);
		color: var(--text);
		border-color: var(--line);
	}
	.secondary:hover:not(:disabled) {
		background: var(--tile-hover);
		border-color: var(--line-strong);
	}
	.ghost {
		background: transparent;
		color: var(--text);
	}
	.ghost:hover:not(:disabled) {
		background: var(--tile);
	}
	.danger {
		background: var(--danger-soft);
		color: var(--danger);
		border-color: color-mix(in srgb, var(--danger) 30%, transparent);
	}
	.danger:hover:not(:disabled) {
		background: color-mix(in srgb, var(--danger) 18%, transparent);
	}
	/* Not ready yet: quiet but legible, not a faded copy of the main action. */
	.btn:disabled,
	.btn[aria-disabled='true'] {
		cursor: not-allowed;
	}
	.btn:disabled:not(.busy, .ghost),
	.btn[aria-disabled='true'] {
		background: var(--tile);
		border-color: var(--line);
		box-shadow: none;
		color: var(--muted);
	}
	.ghost:disabled {
		opacity: 0.45;
	}
	.busy:disabled {
		cursor: progress;
	}
	.spinner {
		width: 16px;
		height: 16px;
		border-radius: 50%;
		border: 2px solid currentColor;
		border-right-color: transparent;
		animation: spin 700ms linear infinite;
	}
	@keyframes spin {
		to {
			transform: rotate(360deg);
		}
	}
</style>
