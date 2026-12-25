<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { tick } from 'svelte';
	import Button from './Button.svelte';

	/** Asks once more before something nobody can undo. */
	interface Props {
		/** Leave out for a button with only an icon, and say what it does in aria-label. */
		label?: string;
		/** What the second button says. Name the action, not "Yes". */
		confirm: string;
		question?: string;
		/** Turn off to skip the question when nothing would be lost. */
		ask?: boolean;
		onconfirm: () => void;
		variant?: 'ghost' | 'danger';
		size?: 'sm' | 'md';
		icon?: string;
		disabled?: boolean;
		'aria-label'?: string;
	}
	let {
		label,
		confirm,
		question,
		ask = true,
		size,
		variant = 'ghost',
		onconfirm,
		...rest
	}: Props = $props();
	let asking = $state(false);
	let group: HTMLSpanElement;

	async function show(on: boolean) {
		asking = on;
		await tick();
		// That's Cancel while asking, so holding Enter doesn't confirm by accident.
		group.querySelector<HTMLElement>('button:last-of-type')?.focus();
	}
</script>

<span class="group" bind:this={group}>
	{#if asking}
		{#if question}<span role="alert">{question}</span>{/if}
		<Button
			variant="danger"
			icon="trash"
			{size}
			onclick={() => {
				void show(false);
				onconfirm();
			}}
		>
			{confirm}
		</Button>
		<Button variant="ghost" {size} onclick={() => show(false)}>{tr('Cancel')}</Button>
	{:else}
		<Button {variant} {size} {...rest} onclick={() => (ask ? show(true) : onconfirm())}>
			{#if label}{label}{/if}
		</Button>
	{/if}
</span>

<style>
	.group {
		display: inline-flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--s-2);
	}
</style>
