<script lang="ts">
	import type { UiMessage } from '@tiffin/core';
	import { tr } from '#lib/i18n/messages.svelte.js';
	import Button from './Button.svelte';
	import Icon from './Icon.svelte';

	/**
	 * Takes the place of a part of a tool that loads after the page and couldn't. Bind `error` to what
	 * loadError() says. Trying again clears it first, so a repeated failure is noticed too.
	 */
	let { error = $bindable(), onretry }: { error: UiMessage | null; onretry?: () => void } =
		$props();

	function retry() {
		error = null;
		onretry?.();
	}
</script>

{#if error}
	<div class="failed" role="alert">
		<Icon name="triangle-exclamation-point" size={16} />
		<p>{tr(error)}</p>
		<Button size="sm" icon="refresh-cw" onclick={retry}>{tr('Try again')}</Button>
	</div>
{/if}

<style>
	.failed {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--s-2);
		font-size: var(--fs-14);
		text-align: start;
	}
	.failed > :global(svg) {
		flex: none;
		color: var(--danger);
	}
	p {
		flex: 1;
		min-width: min(12rem, 70%);
		margin: 0;
		color: var(--danger);
	}
</style>
