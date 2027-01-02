<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import type { ItemState } from '@tiffin/core';
	import Icon from './Icon.svelte';

	/** `steps`: their titles. */
	let { items, steps }: { items: ItemState[]; steps: string[] } = $props();
	const done = $derived(items.filter((i) => i.status === 'done').length);
	const failed = $derived(items.filter((i) => i.status === 'error').length);
	const current = $derived(items.findIndex((i) => i.status === 'running'));

	let list: HTMLElement;
	let place = 0;
	/** Keeps the file at work in view, unless somebody looks at others. */
	$effect(() => {
		const row = list.children[current];
		if (!row || list.scrollTop !== place) return;
		const { top, bottom } = row.getBoundingClientRect();
		const box = list.getBoundingClientRect();
		if (top >= box.top && bottom <= box.bottom) return;
		list.scrollTop += top - box.top;
		place = list.scrollTop;
	});
</script>

<section class="batch card" aria-label={tr('Batch queue')}>
	<header>
		<strong>{tr('Batch')}</strong>
		<span class="muted mono">
			{tr('{done}/{count} done{value}', {
				done,
				count: items.length,
				value: failed ? ' ' + tr('· {failed} failed', { failed }) : ''
			})}
		</span>
	</header>
	<!-- svelte-ignore a11y_no_noninteractive_tabindex (it scrolls) -->
	<ol tabindex="0" aria-label={tr('Batch')} bind:this={list}>
		{#each items as it, i (i)}
			<li class={it.status}>
				<span class="state" aria-hidden="true">
					{#if it.status === 'done'}<Icon name="check" size={14} />
					{:else if it.status === 'error'}<Icon name="x" size={14} />
					{:else if it.status === 'running'}<span class="spin"></span>
					{:else}<span class="q"></span>{/if}
				</span>
				<span class="name" title={it.name}><bdi>{it.name}</bdi></span>
				<span class="detail mono">
					{#if it.status === 'error'}{tr(it.error)}
					{:else if it.status === 'running'}{[
							steps.length > 1 ? tr(steps[it.step]) : '',
							tr(it.message)
						]
							.filter(Boolean)
							.join(' · ')}
					{:else if it.status === 'done'}{tr('done')}{:else}{tr('queued')}{/if}
				</span>
				{#if it.status === 'running'}
					<span class="bar" style:width="{Math.round(it.fraction * 100)}%"></span>
				{/if}
			</li>
		{/each}
	</ol>
</section>

<style>
	.batch {
		padding: var(--s-4);
		display: grid;
		gap: 10px;
	}
	header {
		display: flex;
		justify-content: space-between;
		font-size: var(--fs-14);
	}
	ol {
		list-style: none;
		margin: 0;
		padding: 0;
		display: grid;
		grid-auto-rows: max-content;
		gap: 4px;
		max-height: 280px;
		overflow: auto;
	}
	li {
		position: relative;
		display: grid;
		grid-template-columns: 22px minmax(0, 1fr) auto;
		align-items: center;
		gap: 8px;
		padding: 8px 10px;
		border-radius: 10px;
		background: var(--tile);
		overflow: hidden;
		font-size: var(--fs-14);
	}
	.name {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.detail {
		font-size: var(--fs-12);
		color: var(--muted);
		max-width: 46ch;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.error .detail {
		color: var(--danger);
		white-space: normal;
	}
	.state {
		display: grid;
		place-items: center;
		width: 22px;
		height: 22px;
		border-radius: 50%;
		background: var(--surface);
		color: var(--muted);
	}
	.done .state {
		color: var(--on-primary);
		background: var(--success);
	}
	.error .state {
		color: #fff;
		background: var(--danger);
	}
	.q {
		width: 6px;
		height: 6px;
		border-radius: 50%;
		background: var(--line-strong);
	}
	.spin {
		width: 12px;
		height: 12px;
		border-radius: 50%;
		border: 2px solid var(--accent);
		border-right-color: transparent;
		animation: spin 700ms linear infinite;
	}
	@keyframes spin {
		to {
			transform: rotate(360deg);
		}
	}
	.bar {
		position: absolute;
		inset-inline-start: 0;
		bottom: 0;
		height: 2px;
		background: var(--accent);
		transition: width 200ms var(--ease);
	}
</style>
