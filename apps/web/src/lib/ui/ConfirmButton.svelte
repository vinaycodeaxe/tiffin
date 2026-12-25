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
		/** Whether to ask at all: not when nothing would be lost. A function can look that up at the last moment. */
		ask?: boolean | (() => Promise<boolean>);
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
	let group = $state<HTMLSpanElement | null>(null);

	async function show(on: boolean) {
		asking = on;
		await tick();
		// That's Cancel while asking, so holding Enter doesn't confirm by accident. The group is gone when what was
		// confirmed removed it.
		group?.querySelector<HTMLElement>('button:last-of-type')?.focus();
	}

	async function press() {
		if (typeof ask === 'function' ? await ask() : ask) await show(true);
		else onconfirm();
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
		<Button {variant} {size} {...rest} onclick={press}>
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
