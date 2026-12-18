<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { formatBytes } from '@tiffin/core';
	import type { RunState } from '#lib/engine/run.svelte.js';
	import { ledger } from '#lib/stores/ledger.svelte.js';
	import ProgressRibbon from './ProgressRibbon.svelte';
	import Chip from './Chip.svelte';
	import Button from './Button.svelte';

	/** "Show the work": visible, honest processing (labor-illusion research, Buell & Norton 2011). */
	let { run }: { run: RunState } = $props();
	let open = $state(false);
	const lines = $derived(open ? run.log : run.log.slice(-4));
</script>

<section class="feed card" aria-live="polite" aria-label={tr('Work in progress')}>
	<header>
		<div class="status">
			<span class="dot" class:busy={run.running} aria-hidden="true"></span>
			<strong>
				{run.running
					? tr(run.stepLabel) || tr('Working')
					: run.status === 'done'
						? tr('Done')
						: run.status === 'cancelled'
							? tr('Cancelled')
							: tr('Stopped')}
			</strong>
			<span class="muted mono pct">{Math.round(run.progress * 100)}%</span>
		</div>
		<div class="chips">
			<Chip tone="local" icon="cpu">{tr('On this device')}</Chip>
			<Chip tone="local" icon="shield">
				{tr('{uploadedBytes} sent', { uploadedBytes: formatBytes(ledger.uploadedBytes) })}
			</Chip>
		</div>
	</header>
	<ProgressRibbon
		value={run.progress}
		active={run.running}
		label={tr(run.stepLabel) || tr('Progress')}
	/>
	<ol class="log mono">
		{#each lines as l (l)}
			<li><span class="t">{(l.t / 1000).toFixed(1)}s</span>{tr(l.text)}</li>
		{/each}
	</ol>
	<footer>
		{#if run.log.length > 4}
			<button class="link" type="button" onclick={() => (open = !open)}>
				{open ? tr('Show less') : tr('Show all {count} lines', { count: run.log.length })}
			</button>
		{/if}
		{#if run.running}
			<Button size="sm" variant="ghost" icon="square" onclick={() => run.cancel()}>
				{tr('Cancel')}
			</Button>
		{/if}
	</footer>
</section>

<style>
	.feed {
		padding: var(--s-4);
		display: grid;
		gap: var(--s-3);
	}
	header {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
	}
	.status {
		display: flex;
		align-items: center;
		gap: 8px;
	}
	.pct {
		font-size: var(--fs-14);
	}
	.chips {
		display: flex;
		gap: 6px;
		flex-wrap: wrap;
	}
	.dot {
		width: 8px;
		height: 8px;
		border-radius: 50%;
		background: var(--success);
	}
	.dot.busy {
		background: var(--accent);
		animation: pulse 1.2s var(--ease) infinite;
	}
	@keyframes pulse {
		50% {
			opacity: 0.35;
		}
	}
	.log {
		list-style: none;
		margin: 0;
		padding: 0;
		font-size: var(--fs-12);
		color: var(--muted);
		display: grid;
		gap: 2px;
		max-height: 260px;
		overflow: auto;
	}
	.log li {
		display: flex;
		gap: 10px;
		overflow-wrap: anywhere;
	}
	.t {
		flex: none;
		width: 5ch;
		text-align: end;
		color: var(--muted);
	}
	footer {
		display: flex;
		justify-content: space-between;
		align-items: center;
	}
	.link {
		border: 0;
		background: none;
		color: var(--muted);
		font-size: var(--fs-12);
		cursor: pointer;
		padding: 6px 0;
	}
	.link:hover {
		color: var(--text);
	}
</style>
