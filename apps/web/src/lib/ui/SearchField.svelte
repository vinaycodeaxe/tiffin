<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import Button from './Button.svelte';
	import Icon from './Icon.svelte';

	let {
		value = $bindable(),
		label,
		placeholder,
		hint,
		controls,
		describedby,
		onkeydown
	}: {
		value: string;
		label: string;
		placeholder: string;
		hint?: string;
		/** ID of the list the field filters. */
		controls?: string;
		/** ID of a visible note about what can be found. */
		describedby?: string;
		onkeydown?: (event: KeyboardEvent) => void;
	} = $props();
	const hintId = $props.id();
	let input: HTMLInputElement;

	export function focus(options?: FocusOptions) {
		input.focus(options);
	}

	export function clear() {
		value = '';
		input.focus();
	}
</script>

<div class="search">
	<Icon name="search" size={18} />
	{#if hint}<span id={hintId} class="visually-hidden">{hint}</span>{/if}
	<input
		bind:this={input}
		bind:value
		type="search"
		dir="auto"
		aria-label={label}
		aria-controls={controls}
		aria-describedby={hint ? hintId : describedby}
		{placeholder}
		{onkeydown}
		autocomplete="off"
		autocorrect="off"
		autocapitalize="off"
		spellcheck="false"
	/>
	{#if value}
		<Button variant="ghost" icon="x" aria-label={tr('Clear search')} onclick={clear} />
	{/if}
</div>

<style>
	.search {
		display: flex;
		align-items: center;
		gap: var(--s-2);
		max-inline-size: 640px;
		min-block-size: 52px;
		padding-inline: var(--s-4) 3px;
		background: var(--surface);
		border: 1px solid var(--line-strong);
		border-radius: 14px;
		color: var(--muted);
		transition:
			border-color var(--t-micro) var(--ease),
			box-shadow var(--t-micro) var(--ease);
	}
	.search:hover {
		border-color: var(--muted);
	}
	.search:focus-within {
		border-color: var(--focus);
		box-shadow: 0 0 0 3px color-mix(in srgb, var(--focus) 25%, transparent);
	}
	.search > :global(svg) {
		flex: none;
	}
	input {
		flex: 1;
		min-inline-size: 0;
		min-block-size: 48px;
		padding: 0;
		border: 0;
		outline: none;
		appearance: none;
		background: none;
		color: var(--text);
		font-size: var(--fs-16);
		text-overflow: ellipsis;
	}
	input::placeholder {
		color: var(--muted);
		opacity: 1;
	}
	input::-webkit-search-cancel-button {
		display: none;
	}
</style>
