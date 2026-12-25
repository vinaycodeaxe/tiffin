<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { onDestroy } from 'svelte';
	import Button from '#lib/ui/Button.svelte';
	import Workspace from '../publishing/Workspace.svelte';

	type Beat = 'accent' | 'normal' | 'rest';
	let bpm = $state(100);
	let beats = $state(4);
	let volume = $state(35);
	let pattern = $state<Beat[]>(
		Array.from({ length: 12 }, (_, i) => (i === 0 ? 'accent' : 'normal'))
	);
	let running = $state(false);
	let current = $state(-1);
	let bar = $state(0);
	let error = $state('');
	const valid = $derived(Number.isInteger(bpm) && bpm >= 30 && bpm <= 240);
	let context: AudioContext | undefined;
	let master = $state.raw<GainNode>();
	let timer: ReturnType<typeof setInterval> | undefined;
	let startup: ReturnType<typeof setTimeout> | undefined;

	function stop() {
		clearInterval(timer);
		clearTimeout(startup);
		master?.disconnect();
		master = undefined;
		if (context && context.state !== 'closed') void context.close();
		context = undefined;
		running = false;
		current = -1;
		bar = 0;
	}

	function click(ctx: AudioContext, output: GainNode, when: number, beat: Beat) {
		if (beat === 'rest') return;
		const tone = ctx.createOscillator();
		const envelope = ctx.createGain();
		tone.frequency.value = beat === 'accent' ? 1200 : 800;
		envelope.gain.setValueAtTime(0, when);
		envelope.gain.linearRampToValueAtTime(beat === 'accent' ? 0.6 : 0.35, when + 0.002);
		envelope.gain.exponentialRampToValueAtTime(0.0001, when + 0.05);
		tone.connect(envelope).connect(output);
		tone.start(when);
		tone.stop(when + 0.055);
	}

	async function start() {
		if (!valid || running) return;
		error = '';
		let ctx: AudioContext | undefined;
		try {
			ctx = context = new AudioContext();
			running = true;
			startup = setTimeout(() => {
				stop();
				error = 'The audio clock did not start. Check the audio permissions for this tab.';
			}, 8000);
			await ctx.resume();
			if (context !== ctx) return;
			clearTimeout(startup);
			const output = (master = ctx.createGain());
			output.gain.value = volume / 100;
			output.connect(ctx.destination);
			const clock = ctx;
			let next = clock.currentTime;
			let index = 0;
			let measure = 1;
			let pending: { time: number; index: number; measure: number } | undefined;
			// Timers only wake the scheduler. The audio clock sets the beat and the visual count.
			function schedule() {
				const now = clock.currentTime;
				if (pending && now >= pending.time) {
					current = pending.index;
					bar = pending.measure;
					pending = undefined;
				}
				if (!valid || next > now + 0.1) return;
				// After a long stall restart at "now", never burst through missed clicks.
				next = Math.max(now, next);
				click(clock, output, next, pattern[index]!);
				pending = { time: next, index, measure };
				next += 60 / bpm;
				if (++index === beats) {
					index = 0;
					measure++;
				}
			}
			schedule();
			timer = setInterval(schedule, 20);
		} catch {
			if (context !== ctx) return;
			stop();
			error =
				'Could not start the metronome. This browser needs Web Audio and permission to play sound.';
		}
	}

	$effect(() => {
		if (master) master.gain.value = volume / 100;
	});
	onDestroy(stop);
</script>

<svelte:window onpagehide={stop} />
<svelte:document
	onvisibilitychange={() => {
		if (document.hidden) stop();
	}}
/>

<Workspace>
	<section class="card panel" aria-label={tr('Practice clock')}>
		<div class="row between">
			<div role="timer">
				{#if current < 0}
					{running ? tr('Starting…') : tr('Stopped')}
				{:else}
					{tr('Bar {bar} · Beat {value} of {beats}', { bar, value: current + 1, beats })}
				{/if}
			</div>
			{#if running}
				<Button variant="primary" icon="square" onclick={stop}>{tr('Stop')}</Button>
			{:else}
				<Button variant="primary" icon="play" onclick={start} disabled={!valid}>
					{tr('Start')}
				</Button>
			{/if}
		</div>
		<div class="count" aria-hidden="true">
			{#each pattern.slice(0, beats) as beat, i (i)}
				<span
					class:active={current === i}
					class:accent={beat === 'accent'}
					class:rest={beat === 'rest'}
				>
					{beat === 'rest' ? '–' : i + 1}
				</span>
			{/each}
		</div>
		{#if error}<p role="alert">{tr(error)}</p>{/if}
		<div class="pair">
			<label>
				{tr('Beats per minute')}
				<input class="input" type="number" min="30" max="240" bind:value={bpm} oninput={stop} />
			</label>
			<label>
				{tr('Beats per bar')}
				<select class="input" bind:value={beats} onchange={stop}>
					{#each Array.from({ length: 12 }, (_, i) => i + 1) as count (count)}
						<option value={count}>{count}</option>
					{/each}
				</select>
			</label>
			<label>
				{tr('Adjust tempo')}
				<input type="range" min="30" max="240" bind:value={bpm} aria-valuetext="{bpm} BPM" />
			</label>
			<label>
				{tr('Volume: {volume}%', { volume })}
				<input type="range" min="0" max="100" bind:value={volume} aria-valuetext="{volume}%" />
			</label>
		</div>
		{#if !valid}<p role="alert">{tr('Enter a whole number from 30 to 240 BPM.')}</p>{/if}
		<h2>{tr('Beat pattern')}</h2>
		<div class="pattern">
			{#each pattern.slice(0, beats) as _, i (i)}
				<label>
					{tr('Beat {index}', { index: i + 1 })}
					<select class="input" bind:value={pattern[i]}>
						<option value="accent">{tr('Accent')}</option>
						<option value="normal">{tr('Normal')}</option>
						<option value="rest">{tr('Silent beat')}</option>
					</select>
				</label>
			{/each}
		</div>
		<p class="hint">
			{tr(
				'Accents are higher and louder. Silent beats are counted but not played. Move the sliders while playing, or set volume to zero for a visual beat. Typing a tempo, changing the bar length or leaving this tab stops the clock.'
			)}
		</p>
	</section>
</Workspace>

<style>
	[role='timer'] {
		font-size: var(--fs-20);
		font-weight: 650;
		font-variant-numeric: tabular-nums;
	}
	.pattern {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(min(100%, 8rem), 1fr));
		gap: var(--s-3);
	}
	.count {
		display: flex;
		gap: var(--s-1);
		font-variant-numeric: tabular-nums;
	}
	.count span {
		text-align: center;
		flex: 1;
		background: var(--tile);
		padding-block: var(--s-3);
		border-radius: var(--r-input);
		border-bottom: 4px solid transparent;
	}
	.accent {
		font-weight: 800;
	}
	.rest {
		color: var(--muted);
	}
	.count .active {
		border-color: var(--accent);
		color: var(--accent);
	}
	@media (width < 480px) {
		.count {
			font-size: var(--fs-12);
			gap: 2px;
		}
	}
</style>
