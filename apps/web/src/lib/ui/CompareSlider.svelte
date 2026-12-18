<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import type { TFile } from '@tiffin/core';

	let { before, after }: { before: TFile; after: TFile } = $props();
	let pos = $state(50);
	let box: HTMLDivElement | undefined = $state();

	let urls = $state<[string, string] | null>(null);
	$effect(() => {
		const a = URL.createObjectURL(before.blob);
		const b = URL.createObjectURL(after.blob);
		urls = [a, b];
		return () => {
			URL.revokeObjectURL(a);
			URL.revokeObjectURL(b);
		};
	});

	function move(clientX: number) {
		if (!box) return;
		const r = box.getBoundingClientRect();
		pos = Math.max(0, Math.min(100, ((clientX - r.left) / r.width) * 100));
	}
</script>

{#if urls}
	<div
		class="compare"
		bind:this={box}
		role="slider"
		tabindex="0"
		aria-label={tr('Before and after comparison')}
		aria-valuemin="0"
		aria-valuemax="100"
		aria-valuenow={Math.round(pos)}
		aria-valuetext={tr('{pos}% before, {value}% after', {
			pos: Math.round(pos),
			value: 100 - Math.round(pos)
		})}
		onpointerdown={(e) => {
			(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
			move(e.clientX);
		}}
		onpointermove={(e) => {
			if (e.buttons) move(e.clientX);
		}}
		onkeydown={(e) => {
			if (e.key === 'Home') pos = 0;
			else if (e.key === 'End') pos = 100;
			else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') pos = Math.max(0, pos - 5);
			else if (e.key === 'ArrowRight' || e.key === 'ArrowUp') pos = Math.min(100, pos + 5);
			else return;
			e.preventDefault();
		}}
	>
		<img
			class="after"
			style:clip-path="inset(0 0 0 {pos}%)"
			src={urls[1]}
			alt={tr('After')}
			draggable="false"
		/>
		<div class="before" style:clip-path="inset(0 {100 - pos}% 0 0)">
			<img src={urls[0]} alt={tr('Before')} draggable="false" />
		</div>
		<div class="handle" style:left="{pos}%" aria-hidden="true"><span></span></div>
		<span class="label l mono">{tr('Before')}</span>
		<span class="label r mono">{tr('After')}</span>
	</div>
{/if}

<style>
	.compare {
		position: relative;
		overflow: hidden;
		border-radius: var(--r-tile);
		border: 1px solid var(--line);
		background-color: var(--tile);
		background-image:
			linear-gradient(45deg, var(--line) 25%, transparent 25%),
			linear-gradient(-45deg, var(--line) 25%, transparent 25%),
			linear-gradient(45deg, transparent 75%, var(--line) 75%),
			linear-gradient(-45deg, transparent 75%, var(--line) 75%);
		background-size: 16px 16px;
		background-position:
			0 0,
			0 8px,
			8px -8px,
			-8px 0;
		touch-action: pan-y;
		cursor: ew-resize;
		user-select: none;
	}
	img {
		width: 100%;
		min-height: 88px;
		max-height: 520px;
		object-fit: contain;
	}
	.before {
		position: absolute;
		inset: 0;
	}
	.before img {
		height: 100%;
	}
	.handle {
		position: absolute;
		top: 0;
		bottom: 0;
		width: 2px;
		background: var(--accent);
		transform: translateX(-1px);
	}
	.handle span {
		position: absolute;
		top: 50%;
		left: 50%;
		width: 28px;
		height: 28px;
		border-radius: 50%;
		background: var(--accent);
		transform: translate(-50%, -50%);
		box-shadow: 0 0 0 4px rgb(0 0 0 / 0.25);
	}
	.label {
		position: absolute;
		top: 10px;
		padding: 3px 8px;
		font-size: var(--fs-12);
		border-radius: 6px;
		background: var(--glass);
		backdrop-filter: blur(8px);
	}
	.l {
		left: 10px;
	}
	.r {
		right: 10px;
	}
</style>
