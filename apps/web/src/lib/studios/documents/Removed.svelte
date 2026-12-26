<script lang="ts">
	import type { Attachment } from 'svelte/attachments';
	import { tr } from '#lib/i18n/messages.svelte.js';
	import Button from '#lib/ui/Button.svelte';

	/** Stands where something was removed, and brings it back. */
	let { name, onundo }: { name: string; onundo: () => void } = $props();
	const focus: Attachment<HTMLElement> = (row) => row.querySelector('button')?.focus();
</script>

<div class="removed" {@attach focus}>
	<span role="status">{tr('Deleted “{name}”', { name })}</span>
	<Button size="sm" icon="undo-2" onclick={onundo}>{tr('Undo')}</Button>
</div>

<style>
	.removed {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: var(--s-2);
		padding: var(--s-2) var(--s-3);
		border: 1px dashed var(--line-strong);
		border-radius: var(--r-input);
		font-size: var(--fs-14);
	}
</style>
