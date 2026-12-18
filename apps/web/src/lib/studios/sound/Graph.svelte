<script lang="ts">
	import { type UiMessage } from '@tiffin/core';
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { onDestroy, onMount } from 'svelte';
	import { canvasToBlob } from '@tiffin/tools/lib/pdfjs';
	import { fileError } from '#lib/files.js';
	import Button from '#lib/ui/Button.svelte';
	import { studioDownloads } from '../downloads.js';
	import { drawGraph, type Chart } from './graph.js';

	let { plot, range, channelLabel, rate }: Chart = $props();
	let canvas = $state<HTMLCanvasElement>();
	let width = $state(0);
	let bounds = $state.raw<ReturnType<typeof drawGraph>>();
	let column = $state(0);
	let bin = $state(0);
	let note = $state('');
	let error = $state<UiMessage>('');
	let saving = $state(false);
	let disposed = false;
	const downloads = studioDownloads();
	const chart = $derived({ plot, range, channelLabel, rate });
	const time = $derived(
		(range.start + ((column + 0.5) * (range.end - range.start)) / plot.width) / rate
	);
	const hz = $derived((bin * rate) / plot.size);
	const level = $derived(plot.levels[column * plot.bins + bin]!);
	const db = $derived(level === 0 ? '≤ −90' : level === 90 ? '≥ 0' : String(level - 90));
	const readout = $derived(`Marker: ${time.toFixed(4)} s · ${hz.toFixed(1)} Hz · ${db} dBFS`);
	const peak = $derived.by(() => {
		const bins = plot.levels.subarray(column * plot.bins, (column + 1) * plot.bins);
		const value = Math.max(...bins);
		return value ? bins.indexOf(value) : null;
	});

	onMount(() => {
		column = plot.peak?.column ?? Math.floor(plot.width / 2);
		bin = plot.peak?.bin ?? 0;
	});
	onDestroy(() => (disposed = true));

	$effect(() => {
		if (!canvas || width < 80) return;
		const target = canvas;
		try {
			bounds = drawGraph(target, width, chart);
			error = '';
		} catch (e) {
			bounds = undefined;
			error = fileError(e);
		}
		return () => {
			target.width = target.height = 0;
		};
	});

	function mark(e: PointerEvent) {
		if (!bounds) return;
		const { left, w, bottom, top, h } = bounds;
		column = Math.max(
			0,
			Math.min(plot.width - 1, Math.floor(((e.offsetX - left) * plot.width) / w))
		);
		if (e.offsetY >= top) {
			bin = Math.max(0, Math.round(((bottom - e.offsetY) * (plot.bins - 1)) / h));
		}
	}

	async function save() {
		const output = document.createElement('canvas');
		saving = true;
		error = '';
		try {
			drawGraph(output, 1280, chart, { column, bin, readout, note: note.trim() });
			const blob = await canvasToBlob(output, 'image/png');
			if (!disposed) downloads.save({ name: 'audio-plot.png', type: 'image/png', blob });
		} catch (e) {
			if (!disposed) error = fileError(e);
		} finally {
			output.width = output.height = 0;
			saving = false;
		}
	}
</script>

<div
	class="chart"
	bind:clientWidth={width}
	role="img"
	aria-label={tr(
		'{channelLabel} waveform and spectrogram, {value} to {value2} seconds, 0 to {value3} Hz',
		{
			channelLabel,
			value: (range.start / rate).toFixed(3),
			value2: (range.end / rate).toFixed(3),
			value3: rate / 2
		}
	)}
>
	<canvas
		bind:this={canvas}
		onpointerdown={mark}
		onpointermove={(e) => {
			if (e.buttons === 1) mark(e);
		}}
	></canvas>
	{#if bounds}
		<div
			class="vertical"
			style:left="{bounds.left + ((column + 0.5) * bounds.w) / plot.width}px"
			style:top="{bounds.wave}px"
			style:height="{bounds.bottom - bounds.wave}px"
		></div>
		<div
			class="horizontal"
			style:left="{bounds.left}px"
			style:top="{bounds.bottom - (bin * bounds.h) / (plot.bins - 1)}px"
			style:width="{bounds.w}px"
		></div>
	{/if}
</div>
<div class="tile fields">
	<strong>{readout}</strong>
	<p class="hint">
		{tr(
			'Waveform: {value} to {value2} · {value3}. Tap the graph or move the sliders with the arrow keys.',
			{
				value: plot.low[column]!.toFixed(3),
				value2: plot.high[column]!.toFixed(3),
				value3:
					peak === null
						? tr('No visible peak here')
						: tr('Peak here: {value} Hz', { value: ((peak * rate) / plot.size).toFixed(1) })
			}
		)}
	</p>
	<div class="pair">
		<label>
			{tr('Marker time')}
			<input
				type="range"
				min="0"
				max={plot.width - 1}
				bind:value={column}
				aria-valuetext={tr('{time} seconds', { time: time.toFixed(4) })}
			/>
		</label>
		<label>
			{tr('Marker frequency')}
			<input
				type="range"
				min="0"
				max={plot.bins - 1}
				bind:value={bin}
				aria-valuetext={tr('{hz} hertz, {db} dBFS', { hz: hz.toFixed(1), db })}
			/>
		</label>
	</div>
</div>
<div class="row">
	<label class="note">
		{tr('PNG annotation (optional)')}
		<input class="input" maxlength="64" autocomplete="off" spellcheck="false" bind:value={note} />
	</label>
	<Button icon="download" onclick={save} disabled={saving || !bounds}>{tr('Download PNG')}</Button>
</div>
{#if error}<p role="alert">{tr(error)}</p>{/if}

<style>
	.chart {
		position: relative;
		overflow: hidden;
		border-radius: var(--r-input);
	}
	canvas {
		width: 100%;
		cursor: crosshair;
	}
	.vertical,
	.horizontal {
		position: absolute;
		pointer-events: none;
		opacity: 0.85;
	}
	.vertical {
		border-left: 1px dashed white;
	}
	.horizontal {
		border-top: 1px dashed white;
	}
	.note {
		flex: 1 1 16rem;
	}
	.row :global(button) {
		align-self: end;
	}
</style>
