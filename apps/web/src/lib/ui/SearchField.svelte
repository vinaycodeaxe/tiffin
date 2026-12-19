<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import Button from './Button.svelte';
	import Icon from './Icon.svelte';

	let {
		value = $bindable(),
		label,
		placeholder,
		hint
	}: {
		value: string;
		label: string;
		placeholder: string;
		hint?: string;
	} = $props();
	const hintId = $props.id();
	let input: HTMLInputElement;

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
		class="input"
		type="search"
		dir="auto"
		aria-label={label}
		aria-describedby={hint ? hintId : undefined}
		{placeholder}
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
		max-inline-size: 560px;
		color: var(--muted);
	}
	.input {
		min-block-size: 48px;
		color: var(--text);
		font-size: var(--fs-16);
	}
	.input::-webkit-search-cancel-button {
		display: none;
	}
</style>
