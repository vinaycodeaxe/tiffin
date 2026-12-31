<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import type { Snippet } from 'svelte';
	import ConfirmButton from './ConfirmButton.svelte';

	/** One kind of data that's stored on this device, and the button that erases it. */
	interface Props {
		title: string;
		/** How much there is, and what to know before erasing it. */
		children: Snippet;
		/** The word on the button, if it isn't "Clear". */
		action?: string;
		/** Whether to ask once more first: for what people wrote or set up themselves. */
		ask?: boolean;
		/** There's nothing to erase. */
		empty?: boolean;
		/** Leave out for what can't be erased here. */
		onerase?: () => void;
		/** Its parts, each with a button of its own. */
		parts?: Snippet;
	}
	let { title, children, action, ask = false, empty = false, onerase, parts }: Props = $props();
	const word = $derived(action ?? tr('Clear'));
</script>

<li>
	<span>
		<strong>{title}</strong>
		<span class="muted">{@render children()}</span>
	</span>
	{#if onerase}
		<ConfirmButton
			size="sm"
			label={word}
			aria-label="{word}: {title}"
			{ask}
			confirm={tr('Delete for good')}
			disabled={empty}
			onconfirm={onerase}
		/>
	{/if}
	{@render parts?.()}
</li>

<style>
	li {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: var(--s-3);
		padding: var(--s-3) 0;
		border-bottom: 1px solid var(--line);
	}
</style>
