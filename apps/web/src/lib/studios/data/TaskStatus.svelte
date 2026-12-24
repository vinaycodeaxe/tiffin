<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import Button from '#lib/ui/Button.svelte';
	import LoadFailed from '#lib/ui/LoadFailed.svelte';
	import ProgressRibbon from '#lib/ui/ProgressRibbon.svelte';
	import type { Task } from './task.svelte.js';

	let { task, oncancel }: { task: Task; oncancel?: () => void } = $props();
</script>

{#if task.doing}
	<div class="doing">
		<p role="status">{tr(task.doing)}</p>
		{#if oncancel}<Button size="sm" icon="x" onclick={oncancel}>{tr('Cancel')}</Button>{/if}
		{#if task.progress !== null}
			<div class="bar"><ProgressRibbon value={task.progress} label={tr('Progress')} /></div>
		{/if}
	</div>
{:else if task.unloaded}
	<LoadFailed error={task.unloaded} onretry={task.retry} />
{:else if task.error}
	<p role="alert">{tr(task.error)}</p>
{:else if task.said}
	<p role="status" class="hint">{tr(task.said)}</p>
{/if}

<style>
	.doing {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: var(--s-2);
	}
	.bar {
		flex-basis: 100%;
	}
</style>
