<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { onDestroy } from 'svelte';
	import { selectedPlanes, type Recording, type Selection } from '@tiffin/tools/lib/sound';
	import Button from '#lib/ui/Button.svelte';

	let { clip, range }: { clip: Recording; range?: Selection } = $props();
	let loop = $state(false);
	let reverse = $state(false);
	let playing = $state(false);
	let position = $state(0);
	let error = $state('');
	let context: AudioContext | undefined;
	let source: AudioBufferSourceNode | undefined;
	let timer: ReturnType<typeof setInterval> | undefined;
	let startup: ReturnType<typeof setTimeout> | undefined;

	function stop() {
		clearInterval(timer);
		clearTimeout(startup);
		if (source) {
			source.onended = null;
			source.stop();
			source.disconnect();
			source = undefined;
		}
		if (context && context.state !== 'closed') void context.close();
		context = undefined;
		playing = false;
	}

	async function play() {
		error = '';
		let ctx: AudioContext | undefined;
		try {
			const selection = range ?? { start: 0, end: clip.frames, channel: 'both' };
			ctx = context = new AudioContext();
			playing = true;
			position = (reverse ? selection.end : selection.start) / clip.rate;
			startup = setTimeout(() => {
				stop();
				error = 'Playback did not start. Check the audio permissions for this tab.';
			}, 8000);
			await ctx.resume();
			if (context !== ctx) return;
			const planes = selectedPlanes(clip, selection);
			const buffer = ctx.createBuffer(planes.length, selection.end - selection.start, clip.rate);
			for (const [i, plane] of planes.entries()) {
				const samples = new Float32Array(await plane.arrayBuffer());
				if (context !== ctx) return;
				buffer.copyToChannel(reverse ? samples.reverse() : samples, i);
			}
			const node = ctx.createBufferSource();
			node.buffer = buffer;
			node.loop = loop;
			node.connect(ctx.destination);
			node.onended = stop;
			const origin = ctx.currentTime;
			node.start();
			source = node;
			clearTimeout(startup);
			timer = setInterval(() => {
				const elapsed = node.context.currentTime - origin;
				const time = loop ? elapsed % buffer.duration : Math.min(elapsed, buffer.duration);
				position = reverse ? selection.end / clip.rate - time : selection.start / clip.rate + time;
			}, 80);
		} catch {
			if (context !== ctx) return;
			stop();
			error = 'This device could not play the selection. Try a shorter range or another browser.';
		}
	}

	onDestroy(stop);
</script>

<svelte:window onpagehide={stop} />
<div class="row">
	{#if playing}
		<Button variant="primary" icon="square" onclick={stop}>{tr('Stop playback')}</Button>
	{:else}
		<Button variant={range ? 'primary' : 'secondary'} icon="play" onclick={play}>
			{range ? tr('Play range') : tr('Play original')}
		</Button>
	{/if}
	{#if range}
		<label class="check">
			<input
				type="checkbox"
				bind:checked={loop}
				onchange={(e) => {
					if (source) source.loop = e.currentTarget.checked;
				}}
			/>
			{tr('Loop')}
		</label>
		<label class="check">
			<input type="checkbox" bind:checked={reverse} onchange={stop} />
			{tr('Reverse playback')}
		</label>
	{/if}
	{#if playing}<span class="hint">
			{tr('Position: {position} s', { position: position.toFixed(2) })}
		</span>{/if}
</div>
{#if error}<p role="alert">{tr(error)}</p>{/if}
