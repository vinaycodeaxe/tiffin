<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { extOf, formatBytes, type TFile } from '@tiffin/core';
	import { keepFocus } from '#lib/focus.js';
	import FileThumb from './FileThumb.svelte';
	import Icon from './Icon.svelte';

	interface Props {
		files: TFile[];
		orderable?: boolean;
		onremove?: (index: number) => void;
		onmove?: (from: number, to: number) => void;
	}
	let { files, orderable = false, onremove, onmove }: Props = $props();
	let dragging = $state<number | null>(null);
	let list = $state<HTMLElement>();

	/** A row loses its focus when it moves. At the end of the list, the other direction takes over. */
	function move(from: number, to: number) {
		onmove?.(from, to);
		const pressed = to < from ? 0 : 1;
		void keepFocus(() => {
			const pair = list?.children[to]?.querySelectorAll<HTMLButtonElement>('button') ?? [];
			return pair[pressed]?.disabled ? pair[1 - pressed] : pair[pressed];
		});
	}
	/** One step for each press: a key that's held down would send the file back again. */
	const once = (e: KeyboardEvent) => {
		if (e.repeat && e.key === 'Enter') e.preventDefault();
	};
</script>

<ol class="list" aria-label={tr('Selected files')} bind:this={list}>
	{#each files as f, i (f)}
		<li
			class="row"
			class:dragging={dragging === i}
			draggable={orderable}
			ondragstart={(e) => {
				dragging = i;
				e.dataTransfer?.setData('text/plain', String(i));
			}}
			ondragend={() => (dragging = null)}
			ondragover={(e) => orderable && e.preventDefault()}
			ondrop={(e) => {
				if (!orderable || dragging === null) return;
				e.preventDefault();
				e.stopPropagation();
				onmove?.(dragging, i);
				dragging = null;
			}}
		>
			{#if orderable}
				<span class="handle" aria-hidden="true"><Icon name="grip-vertical" size={16} /></span>
				<span class="num mono">{i + 1}</span>
			{/if}
			<FileThumb file={f} size={40} />
			<span class="meta">
				<span class="name" title={f.name}><bdi>{f.name}</bdi></span>
				<span class="sub mono">
					{extOf(f.name).toUpperCase() || f.type} · {formatBytes(f.blob.size)}
				</span>
			</span>
			{#if orderable}
				<button
					class="icon-btn"
					type="button"
					aria-label={tr('Move {name} up', { name: f.name })}
					disabled={i === 0}
					onkeydown={once}
					onclick={() => move(i, i - 1)}
				>
					<Icon name="arrow-up" size={16} />
				</button>
				<button
					class="icon-btn"
					type="button"
					aria-label={tr('Move {name} down', { name: f.name })}
					disabled={i === files.length - 1}
					onkeydown={once}
					onclick={() => move(i, i + 1)}
				>
					<Icon name="arrow-down" size={16} />
				</button>
			{/if}
			{#if onremove}
				<button
					class="icon-btn"
					type="button"
					aria-label={tr('Remove {name}', { name: f.name })}
					onclick={() => onremove(i)}
				>
					<Icon name="x" size={16} />
				</button>
			{/if}
		</li>
	{/each}
</ol>

<style>
	.list {
		list-style: none;
		margin: 0;
		padding: 0;
		display: grid;
		gap: 6px;
	}
	.row {
		display: flex;
		align-items: center;
		gap: 10px;
		padding: 8px 10px;
		border-radius: 12px;
		background: var(--tile);
		border: 1px solid var(--line);
		transition:
			transform var(--t-micro) var(--ease),
			border-color var(--t-micro) var(--ease);
	}
	.row[draggable='true'] {
		cursor: grab;
	}
	.dragging {
		opacity: 0.5;
		border-color: var(--accent);
	}
	.handle {
		color: var(--muted);
	}
	.num {
		width: 1.6em;
		text-align: end;
		color: var(--muted);
		font-size: var(--fs-12);
	}
	.meta {
		display: grid;
		min-width: 0;
		flex: 1;
	}
	.name {
		font-weight: 550;
		font-size: var(--fs-14);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.sub {
		color: var(--muted);
		font-size: var(--fs-12);
	}
	.icon-btn {
		display: grid;
		place-items: center;
		width: 36px;
		height: 36px;
		border-radius: 10px;
		border: 0;
		background: transparent;
		color: var(--muted);
		cursor: pointer;
	}
	.icon-btn:hover:not(:disabled) {
		background: var(--tile-hover);
		color: var(--text);
	}
	.icon-btn:disabled {
		opacity: 0.3;
		cursor: default;
	}
	@media (width < 480px) {
		.row[draggable='true'] {
			flex-wrap: wrap;
			gap: 8px;
		}
		.row[draggable='true'] .meta {
			flex-basis: calc(100% - 110px);
			overflow-wrap: anywhere;
		}
		.row[draggable='true'] .icon-btn {
			flex-grow: 1;
			height: 44px;
		}
	}
</style>
