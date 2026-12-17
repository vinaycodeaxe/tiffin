<script lang="ts">
	import { onMount } from 'svelte';
	import type { Recording, Selection } from '@tiffin/tools/lib/sound';
	import Button from '#lib/ui/Button.svelte';
	import { SoundJob } from './job.svelte.js';
	import Audition from './Audition.svelte';
	import Graph from './Graph.svelte';

	let { clip }: { clip: Recording } = $props();
	const job = new SoundJob();
	let start = $state(0);
	let end = $state(0);
	let channel = $state<Selection['channel']>('both');
	let range = $state.raw<Selection>();
	const duration = $derived(clip.frames / clip.rate);

	function draw() {
		const from = Math.round(start * clip.rate);
		const to = Math.round(end * clip.rate);
		if (
			!Number.isFinite(start) ||
			!Number.isFinite(end) ||
			start < 0 ||
			to > clip.frames ||
			from >= to
		) {
			job.clear('Choose a start and a later end within the recording.');
			return;
		}
		range = { start: from, end: to, channel };
		job.run({ kind: 'plot', clip, range });
	}

	function full() {
		start = 0;
		end = duration;
		draw();
	}

	onMount(full);
</script>

<section class="card panel" aria-label="Audio plot">
	<div class="row between">
		<h2>Waveform & spectrogram</h2>
		{#if clip.planes.length === 2}
			<label>
				Plot and listen to
				<select
					class="input"
					value={channel}
					onchange={(e) => {
						const v = e.currentTarget.value;
						channel = v === 'left' || v === 'right' ? v : 'both';
						draw();
					}}
				>
					<option value="both">Both channels</option>
					<option value="left">Left only</option>
					<option value="right">Right only</option>
				</select>
			</label>
		{/if}
	</div>
	<div class="row zoom">
		<label>
			Start (s)
			<input class="input" type="number" min="0" max={duration} step="any" bind:value={start} />
		</label>
		<label>
			End (s)
			<input class="input" type="number" min="0" max={duration} step="any" bind:value={end} />
		</label>
		<Button onclick={draw}>Apply range</Button>
		<Button onclick={full}>Full clip</Button>
	</div>
	{#if job.busy}
		<div class="row">
			<span role="status">Analysing the selected audio…</span>
			<Button onclick={() => job.clear('Analysis cancelled. Apply a range to try again.')}>
				Cancel plot
			</Button>
		</div>
	{:else if job.error}
		<p role="alert">{job.error}</p>
	{:else if job.result?.kind === 'plot' && range}
		{@const plot = job.result.plot}
		{@const channelLabel =
			clip.planes.length === 1
				? 'Mono'
				: range.channel === 'both'
					? 'Stereo'
					: range.channel === 'left'
						? 'Left'
						: 'Right'}
		<div class="row between">
			<strong role="status">
				{channelLabel} · {(range.start / clip.rate).toFixed(3)}–{(range.end / clip.rate).toFixed(3)} s
			</strong>
			<span>
				{#if plot.peak}
					{#if plot.peak.estimateHz !== undefined}
						Peak ≈ {plot.peak.estimateHz.toFixed(1)} Hz ·
					{/if}
					Loudest bin: {((plot.peak.bin * clip.rate) / plot.size).toFixed(1)} Hz
				{:else}
					No peak above −90 dBFS
				{/if}
			</span>
		</div>
		<Audition {clip} {range} />
		<Graph {plot} {range} {channelLabel} rate={clip.rate} />
		<p class="hint">
			Time runs left to right. The waveform shows sample minima and maxima. Brighter colours mean
			stronger frequencies, from −90 to 0 dBFS. Peak per column, {plot.size}-sample Hann windows ({(
				(1000 * plot.size) /
				clip.rate
			).toFixed(1)} ms, {(clip.rate / plot.size).toFixed(2)} Hz per bin).
			{#if channelLabel === 'Stereo'}Both channels contribute peaks without being mixed.{/if}
			Peak frequency is an estimate, most accurate for a single steady tone.
			{#if range.end - range.start < plot.size}This short selection is zero-padded; frequency detail
				is limited.{/if}
		</p>
	{/if}
</section>

<style>
	.zoom label {
		flex: 1 1 7rem;
		max-width: 13rem;
	}
	.zoom :global(button) {
		align-self: end;
	}
</style>
