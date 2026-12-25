<script lang="ts">
	import { language, tr } from '#lib/i18n/messages.svelte.js';
	import { onDestroy } from 'svelte';
	import { ToolError, type UiMessage } from '@tiffin/core';
	import {
		checkTone,
		decibels,
		HZ_RANGE,
		hzToSlider,
		loopedNoise,
		noises,
		peakOf,
		renderTone,
		sliderToHz,
		TONE_RATE,
		TONE_SECONDS,
		toneName,
		waves,
		type NoiseColour,
		type Side,
		type ToneSound,
		type Wave
	} from '@tiffin/tools/lib/tone';
	import { pcmWav } from '@tiffin/tools/lib/wav';
	import Button from '#lib/ui/Button.svelte';
	import Icon from '#lib/ui/Icon.svelte';
	import Segmented from '#lib/ui/Segmented.svelte';
	import { studioDownloads } from '../downloads';
	import Workspace from '../publishing/Workspace.svelte';

	/** Seconds a sound takes to come up and to die away while playing. */
	const RISE = 0.5;
	const FALL = 0.2;
	const LOUD = 50;
	const LONG_SECONDS = 600;

	const downloads = studioDownloads();
	let kind = $state<ToneSound['kind']>('tone');
	let hz = $state(440);
	let wave = $state<Wave>('sine');
	let from = $state(100);
	let to = $state(10_000);
	let curve = $state<'log' | 'linear'>('log');
	let sweepSeconds = $state(10);
	let colour = $state<NoiseColour>('pink');
	let percent = $state(20);
	let side = $state<Side>('both');
	let length = $state(5);
	let playing = $state(false);
	let elapsed = $state(0);
	let saving = $state(false);
	let status = $state<UiMessage>('');
	let error = $state<UiMessage>('');

	const sound = $derived.by((): ToneSound => {
		if (kind === 'tone') return { kind, hz, wave };
		if (kind === 'sweep') return { kind, from, to, curve };
		return { kind, colour };
	});
	/** A sweep lasts as long as it is set to. Other sounds only have a length when saved. */
	const seconds = $derived(kind === 'sweep' ? sweepSeconds : length);
	const check = (lasts: number): UiMessage => {
		try {
			checkTone(sound, lasts);
			return '';
		} catch (e) {
			return e instanceof ToolError ? e.description : '';
		}
	};
	const problem = $derived(check(kind === 'sweep' ? sweepSeconds : TONE_SECONDS.min));
	const lengthProblem = $derived(problem ? '' : check(seconds));
	const level = $derived(decibels(peakOf(percent)));
	const passing = $derived(
		curve === 'log'
			? from * (to / from) ** Math.min(1, elapsed / sweepSeconds)
			: from + (to - from) * Math.min(1, elapsed / sweepSeconds)
	);
	/** Pitches many speakers play faintly, which tempts people to turn them up. */
	const extreme = $derived(
		(kind === 'tone' ? [hz] : kind === 'sweep' ? [from, to] : []).some((f) => f < 60 || f > 8000)
	);

	let context: AudioContext | undefined;
	/** Reactive, so that settings changed before it exists or while it sounds reach it. */
	let source = $state.raw<OscillatorNode | AudioBufferSourceNode>();
	let gain: GainNode | undefined;
	let timer: ReturnType<typeof setInterval> | undefined;
	let startup: ReturnType<typeof setTimeout> | undefined;

	/** Moves smoothly from the level it has now. Firefox can't hold a rise halfway, so there it starts again from silence. */
	function glide(level: AudioParam, target: number, now: number, pace: number) {
		if (typeof level.cancelAndHoldAtTime === 'function') level.cancelAndHoldAtTime(now);
		else level.cancelScheduledValues(now);
		level.setTargetAtTime(target, now, pace);
	}

	function stop() {
		clearInterval(timer);
		clearTimeout(startup);
		playing = false;
		const [ctx, node, volume] = [context, source, gain];
		context = source = gain = undefined;
		if (!ctx || ctx.state === 'closed') return;
		const now = ctx.currentTime;
		if (!node || !volume || ctx.state !== 'running') return void ctx.close();
		// Falling to silence first avoids a click.
		glide(volume.gain, 0, now, FALL / 5);
		setTimeout(() => void ctx.close(), FALL * 1000 + 50);
	}

	async function play() {
		stop();
		error = status = '';
		if (problem) return;
		const [what, lasts] = [sound, sweepSeconds];
		let ctx: AudioContext | undefined;
		try {
			ctx = context = new AudioContext();
			playing = true;
			elapsed = 0;
			startup = setTimeout(() => {
				stop();
				error = 'The sound did not start. Check the audio permissions for this tab.';
			}, 8000);
			await ctx.resume();
			if (context !== ctx) return;
			clearTimeout(startup);
			const clock = ctx;
			const now = clock.currentTime;
			const volume = (gain = clock.createGain());
			volume.gain.setValueAtTime(0, now);
			volume.gain.linearRampToValueAtTime(peakOf(percent), now + RISE);
			const ears = clock.createChannelMerger(2);
			if (side !== 'right') volume.connect(ears, 0, 0);
			if (side !== 'left') volume.connect(ears, 0, 1);
			ears.connect(clock.destination);
			if (what.kind === 'noise') {
				const rate = clock.sampleRate;
				const plane = loopedNoise(what.colour, 6, rate);
				const buffer = clock.createBuffer(1, plane.length, rate);
				buffer.copyToChannel(plane, 0);
				const node = clock.createBufferSource();
				node.buffer = buffer;
				node.loop = true;
				source = node;
			} else {
				const node = clock.createOscillator();
				if (what.kind === 'tone') {
					node.type = what.wave;
					node.frequency.value = what.hz;
				} else {
					node.frequency.setValueAtTime(what.from, now);
					if (what.curve === 'log')
						node.frequency.exponentialRampToValueAtTime(what.to, now + lasts);
					else node.frequency.linearRampToValueAtTime(what.to, now + lasts);
				}
				source = node;
			}
			source.connect(volume);
			source.start(now);
			timer = setInterval(() => {
				elapsed = clock.currentTime - now;
				if (what.kind === 'sweep' && elapsed >= lasts) {
					stop();
					status = 'The sweep has finished.';
				}
			}, 100);
		} catch {
			if (context !== ctx) return;
			stop();
			error =
				'Could not play the sound. This browser needs Web Audio and permission to play sound.';
		}
	}

	// Smooth steps, so moving a slider doesn't crackle.
	$effect(() => {
		const peak = peakOf(percent);
		if (!playing || !gain || !context) return;
		glide(gain.gain, peak, context.currentTime, 0.05);
	});
	$effect(() => {
		if (!(source instanceof OscillatorNode) || kind !== 'tone' || problem) return;
		source.frequency.setTargetAtTime(hz, source.context.currentTime, 0.015);
		source.type = wave;
	});

	async function save() {
		if (problem || lengthProblem) return;
		saving = true;
		error = status = '';
		// Let the button show that it is working before the page is busy.
		await new Promise((resolve) => setTimeout(resolve, 30));
		try {
			const bytes = pcmWav(renderTone(sound, { seconds, percent, side }), TONE_RATE);
			const name = toneName(sound);
			downloads.save({ name, type: 'audio/wav', blob: new Blob([bytes], { type: 'audio/wav' }) });
			status = 'WAV saved. Check your downloads.';
		} catch {
			error = 'Could not save the sound. Try a shorter length.';
		} finally {
			saving = false;
		}
	}

	const shown = (value: number) => value.toLocaleString(language.current);
	const minutes = (t: number) =>
		`${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;

	onDestroy(stop);
</script>

<svelte:window onpagehide={stop} />

{#snippet pitch(label: string, value: number, set: (value: number) => void)}
	<div class="pitch">
		<label>
			{label}
			<input
				class="input"
				type="number"
				min={HZ_RANGE.min}
				max={HZ_RANGE.max}
				step="any"
				value={Number.isNaN(value) ? '' : value}
				oninput={(e) => set(e.currentTarget.valueAsNumber)}
			/>
		</label>
		<input
			type="range"
			min="0"
			max="1000"
			value={hzToSlider(value)}
			aria-label={tr('{label}, slider', { label })}
			aria-valuetext={tr('{hz} Hz', { hz: Number.isNaN(value) ? HZ_RANGE.min : shown(value) })}
			oninput={(e) => set(sliderToHz(e.currentTarget.valueAsNumber))}
		/>
	</div>
{/snippet}

<Workspace>
	<div class="split">
		<section class="card panel" aria-label={tr('Sound')}>
			<h2>{tr('Sound')}</h2>
			<div>
				<Segmented
					label={tr('Kind of sound')}
					options={[
						{ value: 'tone', label: 'Tone' },
						{ value: 'sweep', label: 'Sweep' },
						{ value: 'noise', label: 'Noise' }
					]}
					bind:value={
						() => kind,
						(value) => {
							stop();
							kind = value;
						}
					}
				/>
			</div>
			{#if kind === 'tone'}
				{@render pitch(tr('Frequency (Hz)'), hz, (value) => (hz = value))}
				<div class="row" role="group" aria-label={tr('Common frequencies')}>
					{#each [60, 250, 440, 1000, 4000, 10_000] as common (common)}
						<Button size="sm" aria-pressed={hz === common} onclick={() => (hz = common)}>
							{tr('{hz} Hz', { hz: shown(common) })}
						</Button>
					{/each}
				</div>
				<label>
					{tr('Wave shape')}
					<select class="input" bind:value={wave}>
						{#each waves as option (option.value)}
							<option value={option.value}>{tr(option.label)}</option>
						{/each}
					</select>
				</label>
			{:else if kind === 'sweep'}
				{@render pitch(tr('From (Hz)'), from, (value) => {
					stop();
					from = value;
				})}
				{@render pitch(tr('To (Hz)'), to, (value) => {
					stop();
					to = value;
				})}
				<div class="pair">
					<label>
						{tr('Length (seconds)')}
						<input
							class="input"
							type="number"
							min={TONE_SECONDS.min}
							max={TONE_SECONDS.max}
							bind:value={sweepSeconds}
							oninput={stop}
						/>
					</label>
					<label>
						{tr('Speed')}
						<select class="input" bind:value={curve} onchange={stop}>
							<option value="log">{tr('Same time for each octave')}</option>
							<option value="linear">{tr('Same time for each hertz')}</option>
						</select>
					</label>
				</div>
			{:else}
				<label>
					{tr('Colour of the noise')}
					<select class="input" bind:value={colour} onchange={stop}>
						{#each noises as option (option.value)}
							<option value={option.value}>{tr(option.label)}</option>
						{/each}
					</select>
				</label>
			{/if}
			{#if problem}<p role="alert">{tr(problem)}</p>{/if}
		</section>
		<div class="fields">
			<section class="card panel" aria-label={tr('Play')}>
				<h2>{tr('Play')}</h2>
				<label>
					{tr('Level: {percent}%', { percent })}
					<input
						type="range"
						min="0"
						max="100"
						bind:value={percent}
						aria-valuetext={tr('{percent}%, {level} decibels below full volume', {
							percent,
							level: percent ? Math.round(-level) : '∞'
						})}
					/>
					<span class="hint" aria-hidden="true">
						{#if percent}<bdi dir="ltr">−{(-level).toFixed(0)} dBFS</bdi>{:else}{tr('Silent')}{/if}
					</span>
				</label>
				<label>
					{tr('Play on')}
					<select class="input" bind:value={side} onchange={stop}>
						<option value="both">{tr('Both sides')}</option>
						<option value="left">{tr('Left only')}</option>
						<option value="right">{tr('Right only')}</option>
					</select>
				</label>
				<div class="warnings" role="status">
					{#if percent > LOUD}
						<p>
							<Icon name="triangle-exclamation-point" size={18} />
							{tr(
								'This level can be very loud, above all in headphones. Take them off, or turn your device down first.'
							)}
						</p>
					{/if}
					{#if extreme}
						<p>
							<Icon name="triangle-exclamation-point" size={18} />
							{tr(
								'If you can’t hear this pitch, don’t turn it up. Your speakers may not play it well, and it can still be strong enough to harm ears and speakers.'
							)}
						</p>
					{/if}
					{#if playing && elapsed > LONG_SECONDS}
						<p>
							<Icon name="timer" size={18} />
							{tr(
								'You’ve been listening for over 10 minutes. Give your ears a rest, or turn it down.'
							)}
						</p>
					{/if}
				</div>
				<div class="row">
					{#if playing}
						<Button variant="primary" size="lg" icon="square" onclick={stop}>{tr('Stop')}</Button>
						<span class="now" role="timer">
							{minutes(elapsed)}
							{#if kind === 'sweep'}· {tr('{hz} Hz', { hz: shown(Math.round(passing)) })}{/if}
						</span>
					{:else}
						<Button variant="primary" size="lg" icon="play" disabled={!!problem} onclick={play}>
							{tr('Play')}
						</Button>
						<span class="hint">{tr('Starts quietly and fades in')}</span>
					{/if}
				</div>
				{#if error}<p role="alert">{tr(error)}</p>{/if}
			</section>
			<section class="card panel" aria-label={tr('Save as WAV')}>
				<h2>{tr('Save as WAV')}</h2>
				{#if kind !== 'sweep'}
					<label>
						{tr('Length (seconds)')}
						<input
							class="input"
							type="number"
							min={TONE_SECONDS.min}
							max={TONE_SECONDS.max}
							bind:value={length}
						/>
					</label>
				{/if}
				{#if lengthProblem}<p role="alert">{tr(lengthProblem)}</p>{/if}
				<div class="row">
					<Button
						icon="download"
						busy={saving}
						disabled={!!problem || !!lengthProblem || saving}
						onclick={save}
					>
						{tr('Save WAV')}
					</Button>
				</div>
				<p class="hint">
					{tr('48 kHz, 16-bit, at the level chosen above, with short fades at both ends.')}
				</p>
				{#if status}<p role="status">{tr(status)}</p>{/if}
			</section>
		</div>
	</div>
	<p class="hint">
		{tr(
			'This is not a hearing test. Speakers and headphones play some frequencies weakly or not at all.'
		)}
	</p>
</Workspace>

<style>
	.pitch {
		display: grid;
		gap: var(--s-2);
		grid-template-columns: minmax(0, 1fr);
	}
	.warnings {
		display: grid;
		gap: var(--s-2);
	}
	/* Always there, so new warnings are announced, but without a gap of its own while empty. */
	.warnings:not(:has(p)) {
		position: absolute;
	}
	.warnings p {
		display: flex;
		gap: var(--s-2);
		align-items: flex-start;
		padding: var(--s-3);
		border: 1px solid var(--warning);
		border-radius: var(--r-input);
		font-size: var(--fs-14);
	}
	.warnings :global(svg) {
		flex: none;
		color: var(--warning);
	}
	.now {
		font-size: var(--fs-20);
		font-weight: 650;
		font-variant-numeric: tabular-nums;
	}
</style>
