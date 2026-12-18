<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { phrase, type UiMessage, ToolError } from '@tiffin/core';
	import { MAX_SIDE } from '@tiffin/tools/lib/creator';
	import { stillArea } from '@tiffin/tools/lib/stills';
	import { getDevice } from '#lib/engine/executor.js';
	import { context, problem } from '../publishing/stills.svelte.js';
	import CanvasDownload from '../publishing/CanvasDownload.svelte';

	let {
		name,
		label,
		width,
		height,
		draw,
		repeat = false
	}: {
		name: string;
		label: string;
		width: number;
		height: number;
		draw: (g: CanvasRenderingContext2D) => void;
		repeat?: boolean;
	} = $props();
	let canvas = $state<HTMLCanvasElement>();
	let sample = $state<HTMLCanvasElement>();
	let error = $state<UiMessage>('');
	let ready = $state.raw<{ width: number; height: number }>();
	const limit = stillArea(getDevice());

	$effect(() => {
		const target = canvas;
		const tiled = sample;
		error = '';
		ready = undefined;
		if (!target) return;
		if (
			![width, height].every((n) => Number.isInteger(n) && n >= 1 && n <= MAX_SIDE) ||
			width * height > limit
		) {
			error = phrase(
				'Use whole pixels up to {MAX_SIDE} per side and {value} megapixels on this device.',
				{ MAX_SIDE, value: limit / 1e6 }
			);
			return;
		}
		try {
			const g = context(target, width, height);
			g.textRendering = 'geometricPrecision';
			draw(g);
			if (tiled) {
				const grid = context(tiled, 768, 384);
				const pattern = grid.createPattern(target, 'repeat');
				if (!pattern) throw new ToolError('This browser could not repeat the tile.');
				grid.fillStyle = pattern;
				grid.fillRect(0, 0, tiled.width, tiled.height);
			}
			ready = { width, height };
		} catch (e) {
			error = problem(e, 'The preview could not be drawn. Try a smaller size.');
		}
		return () => {
			target.width = target.height = 0;
			if (tiled) tiled.width = tiled.height = 0;
		};
	});
</script>

<div class="stage" style:display={ready ? undefined : 'none'}>
	<canvas bind:this={canvas} hidden={repeat} aria-label={label}></canvas>
	{#if repeat}<canvas bind:this={sample} aria-label={tr('Repeated tile preview')}></canvas>{/if}
</div>
{#if error}<p role="alert">{tr(error)}</p>{/if}
{#if ready}
	<div class="row between">
		<p role="status" class="hint">
			{tr('{value} · {width} × {height} px', {
				value: repeat ? tr('One tile') : 'PNG',
				width: ready.width,
				height: ready.height
			})}
		</p>
		{#key ready}<CanvasDownload {name} {canvas} />{/key}
	</div>
{/if}
