<script lang="ts">
	import { language, tr } from '#lib/i18n/messages.svelte.js';
	import { onDestroy } from 'svelte';
	import type { UiMessage } from '@tiffin/core';
	import { MediaQuery } from 'svelte/reactivity';
	import { type Sent } from '@tiffin/tools/lib/morse';
	import { lasts, render, timeline, type Part } from '@tiffin/tools/lib/morse-sound';
	import { pcmWav } from '@tiffin/tools/lib/wav';
	import { clock } from '#lib/run/texts.js';
	import { prefs } from '#lib/stores/prefs.svelte.js';
	import Button from '#lib/ui/Button.svelte';
	import { studioDownloads } from '../downloads';

	/** Plays a message as sound, as a light and as vibration, and saves it. */
	let { words }: { words: Sent[][] } = $props();

	const RATE = 22_050;
	/** In seconds. Longer ones would take a lot of memory. */
	const LONGEST = 600;
	/** A short signal and its gap make a flash. At this speed there are 2.9 of them a second, and more than 3 can harm. */
	const LIGHT_SPEED = 7;

	let letters = $state(15);
	let overall = $state(15);
	let hz = $state(600);
	let light = $state(false);
	let vibration = $state(false);
	let playing = $state(false);
	/** What sounds right now. */
	let now = $state.raw<Part>();
	let error = $state<UiMessage>('');
	const downloads = studioDownloads();
	const still = new MediaQuery('(prefers-reduced-motion: reduce)');
	const calm = $derived(still.current || prefs.calm);
	const canVibrate =
		typeof navigator.vibrate === 'function' && matchMedia('(pointer: coarse)').matches;

	const pace = $derived.by(() => {
		const most = light && !calm ? LIGHT_SPEED : 40;
		const speed = Math.min(letters, most);
		return { letters: speed, overall: Math.min(overall, speed) };
	});
	const parts = $derived(timeline(words, pace));
	const seconds = $derived(lasts(parts));
	const shown = $derived(words[now?.word ?? 0]?.[now?.sign ?? 0]);

	let context: AudioContext | undefined;
	let frame = 0;
	function stop() {
		cancelAnimationFrame(frame);
		if (canVibrate && vibration) navigator.vibrate(0);
		if (context && context.state !== 'closed') void context.close();
		context = undefined;
		playing = false;
		now = undefined;
	}
	onDestroy(stop);
	// Another message or speed isn't what sounds any more.
	$effect(() => {
		void parts;
		void hz;
		return stop;
	});

	async function play() {
		stop();
		error = '';
		const ctx = (context = new AudioContext());
		playing = true;
		try {
			await ctx.resume();
			if (context !== ctx) return;
			const list = parts;
			const samples = render(list, hz, RATE);
			const buffer = ctx.createBuffer(1, samples.length, RATE);
			buffer.copyToChannel(samples, 0);
			const source = ctx.createBufferSource();
			source.buffer = buffer;
			source.connect(ctx.destination);
			const start = ctx.currentTime + 0.05;
			source.start(start);
			source.onended = () => context === ctx && stop();
			let at = -1;
			let until = start + 0.05;
			const follow = () => {
				if (context !== ctx) return;
				let moved = false;
				while (ctx.currentTime >= until && at < list.length - 1) {
					until += list[++at]!.seconds;
					moved = true;
				}
				if (moved) {
					now = list[at];
					if (vibration && canVibrate && now!.on) navigator.vibrate(now!.seconds * 1000);
				}
				frame = requestAnimationFrame(follow);
			};
			follow();
		} catch {
			if (context !== ctx) return;
			stop();
			error =
				'Could not play the sound. This browser needs Web Audio and permission to play sound.';
		}
	}

	function save() {
		const bytes = pcmWav([render(parts, hz, RATE)], RATE);
		downloads.save({
			name: 'morse-code.wav',
			type: 'audio/wav',
			blob: new Blob([bytes], { type: 'audio/wav' })
		});
	}
	const number = (value: number) => value.toLocaleString(language.current);
</script>

<svelte:window onpagehide={stop} />

<div
	class="screen"
	class:lit={light && !calm && now?.on}
	class:waiting={!playing}
	aria-hidden="true"
>
	<strong>{shown?.text}</strong>
	<span dir="ltr">
		{(shown?.signals.join(' ') ?? '.-').replaceAll('.', '•').replaceAll('-', '−')}
	</span>
</div>
<div class="row">
	<Button
		variant="primary"
		icon={playing ? 'square' : 'play'}
		disabled={!parts.length || seconds > LONGEST}
		onclick={() => (playing ? stop() : void play())}
	>
		{playing ? tr('Stop') : tr('Play')}
	</Button>
	<Button icon="download" disabled={!parts.length || seconds > LONGEST} onclick={save}>
		{tr('Download WAV')}
	</Button>
	{#if parts.length}<span class="hint">{clock(Math.round(seconds) * 1000)}</span>{/if}
</div>
{#if seconds > LONGEST}
	<p role="alert">{tr('At this speed it would take more than 10 minutes. Shorten the text.')}</p>
{/if}
{#if error}<p role="alert">{tr(error)}</p>{/if}

<div class="settings">
	<label>
		<span>
			{tr('Speed of the letters')}: {tr('{speed} words a minute', { speed: number(pace.letters) })}
		</span>
		<input
			type="range"
			min="5"
			max="40"
			bind:value={
				() => pace.letters,
				(value: number) => {
					// Both move together until somebody sets the message slower.
					if (overall === letters || overall > value) overall = value;
					letters = value;
				}
			}
		/>
	</label>
	<label>
		<span>
			{tr('Speed of the message')}: {tr('{speed} words a minute', { speed: number(pace.overall) })}
		</span>
		<input
			type="range"
			min="3"
			max="40"
			bind:value={() => pace.overall, (value: number) => (overall = Math.min(value, letters))}
		/>
	</label>
	<label>
		<span>{tr('Pitch of the tone')}: {tr('{hz} Hz', { hz: number(hz) })}</span>
		<input type="range" min="300" max="1000" step="10" bind:value={hz} />
	</label>
</div>
<p class="hint">
	{tr('A message that’s slower than its letters has longer gaps. That helps while you learn.')}
</p>
<div class="row">
	<label class="check">
		<input type="checkbox" bind:checked={light} disabled={calm} />
		<span>{tr('Light signal')}</span>
	</label>
	{#if canVibrate}
		<label class="check">
			<input type="checkbox" bind:checked={vibration} />
			<span>{tr('Vibration')}</span>
		</label>
	{/if}
</div>
{#if calm}
	<p class="hint">{tr('The light stays off, because reduced motion or Calm mode is on.')}</p>
{:else if light}
	<p class="hint">
		{tr(
			'With the light, it sends at most 7 words a minute. More than three flashes a second can harm some people.'
		)}
	</p>
{/if}

<style>
	.screen {
		display: grid;
		place-content: center;
		justify-items: center;
		min-height: 104px;
		border: 1px solid var(--line);
		border-radius: var(--r-input);
		background: var(--tile);
		font-size: var(--fs-32);
		line-height: 1.3;
	}
	.screen span {
		font: 700 var(--fs-20) var(--font-mono);
		letter-spacing: 0.15em;
	}
	.waiting {
		color: var(--muted);
	}
	.lit {
		background: var(--accent);
		color: var(--bg);
	}
	.settings {
		display: grid;
		gap: var(--s-3);
	}
	@media (min-width: 640px) {
		.settings {
			grid-template-columns: repeat(3, minmax(0, 1fr));
			align-items: end;
		}
	}
	.settings label > span {
		font-size: var(--fs-14);
	}
</style>
