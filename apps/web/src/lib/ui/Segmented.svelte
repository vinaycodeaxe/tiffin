<script lang="ts" generics="T extends string">
	import { tick } from 'svelte';
	import { tr } from '#lib/i18n/messages.svelte.js';
	import Icon from './Icon.svelte';

	interface Option {
		value: T;
		label: string;
		icon?: string;
	}

	let {
		options,
		value = $bindable(),
		label,
		size = 'md'
	}: { options: Option[]; value: T; label: string; size?: 'sm' | 'md' } = $props();

	async function onkeydown(e: KeyboardEvent & { currentTarget: HTMLElement }) {
		const i = options.findIndex((o) => o.value === value);
		const rtl = document.dir === 'rtl';
		let j: number;
		if (e.key === (rtl ? 'ArrowLeft' : 'ArrowRight') || e.key === 'ArrowDown')
			j = (i + 1) % options.length;
		else if (e.key === (rtl ? 'ArrowRight' : 'ArrowLeft') || e.key === 'ArrowUp')
			j = (i - 1 + options.length) % options.length;
		else if (e.key === 'Home') j = 0;
		else if (e.key === 'End') j = options.length - 1;
		else return;
		e.preventDefault();
		const next = e.currentTarget.querySelectorAll<HTMLElement>('[role="radio"]')[j];
		value = options[j]!.value;
		// Safari doesn't scroll all the way to it while the page still changes to what was chosen.
		await tick();
		next?.focus();
	}
</script>

<div class="seg {size}" role="radiogroup" aria-label={label} tabindex="-1" {onkeydown}>
	{#each options as o (o.value)}
		<button
			type="button"
			role="radio"
			aria-checked={o.value === value}
			tabindex={o.value === value ? 0 : -1}
			onclick={() => (value = o.value)}
		>
			{#if o.icon}<Icon name={o.icon} size={16} />{/if}
			<span>{tr(o.label)}</span>
		</button>
	{/each}
</div>

<style>
	.seg {
		display: inline-flex;
		flex-wrap: wrap;
		gap: 2px;
		padding: 3px;
		background: var(--tile);
		border: 1px solid var(--line);
		border-radius: calc(var(--r-btn) + 2px);
		max-width: 100%;
	}
	.seg:focus {
		outline: none;
	}
	button {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		min-height: 38px;
		max-inline-size: 100%;
		/* Words stay whole, as in Button.svelte. */
		overflow-wrap: break-word;
		padding: 0 12px;
		border: 0;
		border-radius: var(--r-btn);
		background: transparent;
		color: var(--muted);
		font-weight: 550;
		font-size: var(--fs-14);
		cursor: pointer;
		transition:
			background var(--t-micro) var(--ease),
			color var(--t-micro) var(--ease);
	}
	.sm button {
		min-height: 32px;
		padding: 0 10px;
		font-size: var(--fs-12);
	}
	@media (pointer: coarse) {
		button,
		.sm button {
			min-height: 44px;
			min-width: 44px;
			justify-content: center;
		}
	}
	button:hover {
		color: var(--text);
	}
	button[aria-checked='true'] {
		background: var(--surface);
		color: var(--text);
		box-shadow: var(--shadow-1);
	}
	@media (forced-colors: active) {
		button[aria-checked='true'] {
			outline: 2px solid CanvasText;
		}
	}
</style>
