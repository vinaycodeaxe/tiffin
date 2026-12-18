<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import type { Snippet } from 'svelte';
	import { flushQuery } from '#lib/url-state.js';
	import Button from '#lib/ui/Button.svelte';
	import CopyButton from '#lib/ui/CopyButton.svelte';

	let { onreset, children }: { onreset?: () => void; children?: Snippet } = $props();

	function link(): string {
		flushQuery();
		return location.href;
	}
</script>

<div class="actions no-print">
	<CopyButton text={link} label={tr('Copy link')} size="md" />
	<Button icon="printer" onclick={() => print()}>{tr('Print')}</Button>
	{@render children?.()}
	{#if onreset}<Button variant="ghost" icon="rotate-ccw" onclick={onreset}>
			{tr('Reset')}
		</Button>{/if}
</div>

<style>
	.actions {
		display: flex;
		gap: var(--s-2);
		flex-wrap: wrap;
	}
</style>
