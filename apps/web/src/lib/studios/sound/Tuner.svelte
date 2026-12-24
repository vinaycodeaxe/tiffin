<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { onDestroy } from 'svelte';
	import { ToolError, uiLabel, type ToolMeta, type UiMessage } from '@tiffin/core';
	import {
		DEFAULT_REFERENCE,
		detectPitch,
		noteHz,
		noteName,
		PitchSmoother,
		pluck,
		readPitch,
		REFERENCE_RANGE,
		tunings,
		type Reading,
		type Tuning
	} from '@tiffin/tools/lib/pitch';
	import Button from '#lib/ui/Button.svelte';
	import Icon from '#lib/ui/Icon.svelte';
	import Segmented from '#lib/ui/Segmented.svelte';
	import Workspace from '../publishing/Workspace.svelte';

	let { tool }: { tool: ToolMeta } = $props();

	/** Milliseconds between readings, and between spoken updates. */
	const EVERY = 66;
	const SPEAK_EVERY = 2500;
	/** Seconds of silence before a hint, and before the microphone turns itself off. */
	const QUIET_HINT = 6;
	const IDLE_LIMIT = 120;
	const SAMPLE = { seconds: 4, rate: 48_000, cents: -18 };

	let instrument = $state<Tuning>('guitar');
	let string = $state('auto');
	let reference = $state(DEFAULT_REFERENCE);
	let phase = $state<'idle' | 'asking' | 'listening' | 'sample'>('idle');
	let reading = $state.raw<Reading>();
	let spoken = $state('');
	let quiet = $state(false);
	let notice = $state<UiMessage>('');
	let error = $state<UiMessage>('');

	const tuning = $derived(tunings.find((t) => t.value === instrument)!);
	const strings: readonly number[] = $derived(tuning.strings);
	const chosen = $derived(string === 'auto' ? null : (strings[Number(string) - 1] ?? null));
	const validReference = $derived(
		typeof reference === 'number' &&
			reference >= REFERENCE_RANGE.min &&
			reference <= REFERENCE_RANGE.max
	);
	const pitch = $derived(validReference ? reference : DEFAULT_REFERENCE);
	const active = $derived(phase === 'listening' || phase === 'sample');
	const off = $derived(reading ? Math.round(reading.cents) : 0);
	const stringOptions = $derived([
		{ value: 'auto', label: uiLabel('Automatic') },
		// As they sit on the instrument, lowest string first.
		...strings
			.map((note, i) => ({ value: String(i + 1), label: `${i + 1} · ${noteName(note)}` }))
			.reverse()
	]);

	const verdicts = {
		in: { icon: 'circle-check', title: uiLabel('In tune'), strings: '', other: '' },
		low: {
			icon: 'arrow-up',
			title: uiLabel('Too low'),
			strings: uiLabel('Tighten the string'),
			other: uiLabel('Go higher')
		},
		high: {
			icon: 'arrow-down',
			title: uiLabel('Too high'),
			strings: uiLabel('Loosen the string'),
			other: uiLabel('Go lower')
		}
	} as const;
	const verdict = $derived(reading && verdicts[reading.verdict]);
	const turn = $derived(verdict ? (strings.length ? verdict.strings : verdict.other) : '');

	function distance(cents: number) {
		if (!cents) return tr('0 cents off');
		const count = Math.abs(cents);
		if (count === 1) return cents < 0 ? tr('1 cent flat') : tr('1 cent sharp');
		return cents < 0 ? tr('{count} cents flat', { count }) : tr('{count} cents sharp', { count });
	}

	let context: AudioContext | undefined;
	let microphone: MediaStream | undefined;
	/** Held on to because Firefox can discard an input that only an analyser is listening to. */
	let input: MediaStreamAudioSourceNode | undefined;
	let timer: ReturnType<typeof setInterval> | undefined;
	let request: AbortController | undefined;
	const smoother = new PitchSmoother();

	/** Always turns the microphone off, whatever state things are in. */
	function stop(message: UiMessage = '') {
		request?.abort();
		request = undefined;
		clearInterval(timer);
		microphone?.getTracks().forEach((track) => track.stop());
		input?.disconnect();
		microphone = input = undefined;
		if (context && context.state !== 'closed') void context.close();
		context = undefined;
		smoother.reset();
		reading = undefined;
		phase = 'idle';
		quiet = false;
		notice = message;
	}

	function begin() {
		stop();
		error = '';
		spoken = '';
		return (request = new AbortController()).signal;
	}

	/** Reads the newest sound from `take` until it is stopped. */
	function listen(take: () => { samples: Float32Array; rate: number } | null) {
		const began = performance.now();
		let heard = began;
		let anything = false;
		let said = 0;
		timer = setInterval(() => {
			const now = performance.now();
			const sound = take();
			if (!sound) return;
			const found = detectPitch(sound.samples, sound.rate);
			const hz = smoother.push(found, now / 1000);
			if (found) heard = now;
			anything ||= !!found || sound.samples.some((v) => Math.abs(v) > 0.002);
			quiet = !anything && now - began > QUIET_HINT * 1000;
			reading = hz ? readPitch(hz, strings, pitch, chosen, reading?.note ?? null) : undefined;
			if (reading && now - said > SPEAK_EVERY) {
				said = now;
				const { title } = verdicts[reading.verdict];
				spoken = [noteName(reading.note), distance(off), tr(title), turn && tr(turn)]
					.filter(Boolean)
					.join('. ');
			}
			if (now - heard > IDLE_LIMIT * 1000)
				stop('The microphone turned off after two minutes without a note.');
		}, EVERY);
	}

	async function start() {
		const signal = begin();
		phase = 'asking';
		try {
			if (!navigator.mediaDevices?.getUserMedia)
				throw new ToolError('This browser doesn’t let pages use the microphone.');
			// Safari only starts an audio clock during the click itself.
			const clock = (context = new AudioContext());
			const resumed = clock.resume();
			// Stopping while the browser still asks for permission closes the clock under this promise.
			resumed.catch(() => {});
			// Clean-up meant for speech bends and hides musical notes.
			const mic = await navigator.mediaDevices.getUserMedia({
				audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false }
			});
			// A permission prompt can outlive the click, the tool or the page.
			if (signal.aborted) return mic.getTracks().forEach((track) => track.stop());
			microphone = mic;
			mic.getAudioTracks()[0]?.addEventListener(
				'ended',
				() => {
					stop();
					error = 'The microphone stopped. Check that it is connected, then start again.';
				},
				{ signal }
			);
			await resumed;
			if (signal.aborted) return;
			const analyser = clock.createAnalyser();
			analyser.fftSize = clock.sampleRate <= 24_000 ? 4096 : 8192;
			// Not connected to the speakers, so it can't howl.
			input = clock.createMediaStreamSource(mic);
			input.connect(analyser);
			const samples = new Float32Array(analyser.fftSize);
			phase = 'listening';
			listen(() => {
				analyser.getFloatTimeDomainData(samples);
				return { samples, rate: clock.sampleRate };
			});
		} catch (e) {
			if (signal.aborted) return;
			stop();
			const name = e instanceof DOMException ? e.name : '';
			if (e instanceof ToolError) error = e.description;
			else if (name === 'NotAllowedError' || name === 'SecurityError')
				error =
					'The microphone is blocked. Allow it for this site in your browser’s settings, then start again.';
			else if (name === 'NotFoundError' || name === 'OverconstrainedError')
				error = 'No microphone was found. Connect one, then start again.';
			else
				error =
					'Could not open the microphone. Another app may be using it. Close that app, then start again.';
		}
	}

	/** The real thing on a generated string, without a microphone or a sound. */
	function sample() {
		begin();
		phase = 'sample';
		const note = chosen ?? strings.at(-1) ?? 69;
		const hz = noteHz(note, pitch) * 2 ** (SAMPLE.cents / 1200);
		const sound = pluck(hz, SAMPLE.seconds, SAMPLE.rate);
		const began = performance.now();
		listen(() => {
			const end = Math.round(((performance.now() - began) / 1000) * SAMPLE.rate);
			if (end >= sound.length) {
				const last = reading;
				stop('That was a sample note, slightly flat. Start tuning to use your own instrument.');
				reading = last;
				return null;
			}
			return end < 8192 ? null : { samples: sound.slice(end - 8192, end), rate: SAMPLE.rate };
		});
	}

	function choose(value: Tuning) {
		instrument = value;
		string = 'auto';
		reading = undefined;
	}

	/** Where the pointer sits on the scale, in percent. */
	const needle = $derived(50 + Math.max(-50, Math.min(50, off)));

	onDestroy(() => stop());
</script>

<svelte:window onpagehide={() => stop()} />
<svelte:document
	onvisibilitychange={() => {
		if (!document.hidden) return;
		if (phase === 'sample') stop();
		else if (phase !== 'idle') stop('The microphone turned off when you left this tab.');
	}}
/>

<Workspace>
	<section class="card panel" aria-label={tr('Tuner')}>
		<div>
			<Segmented
				label={tr('Instrument')}
				options={tunings.map(({ value, label }) => ({ value, label }))}
				bind:value={() => instrument, choose}
			/>
		</div>
		<div class="dial" class:lit={reading?.verdict === 'in'}>
			<p class="note" class:none={!reading} aria-hidden="true">
				{#if reading}{noteName(reading.note)}{:else}<Icon name={tool.icon} size={64} />{/if}
			</p>
			<p class="verdict" aria-hidden="true">
				{#if reading && verdict}
					<Icon name={verdict.icon} size={24} />
					<strong>{tr(verdict.title)}</strong>
				{:else if phase === 'asking'}
					{tr('Waiting for permission…')}
				{:else if active}
					{strings.length ? tr('Play one string') : tr('Play one note')}
				{:else}
					{tr('The microphone is off')}
				{/if}
			</p>
			<p class="turn" aria-hidden="true">{turn ? tr(turn) : ''}</p>
			<!-- Flat is on the left in every language, as on a real tuner. -->
			<div
				class="scale"
				dir="ltr"
				role="meter"
				aria-label={tr('How far off the note is, in cents')}
				aria-valuemin={-50}
				aria-valuemax={50}
				aria-valuenow={Math.max(-50, Math.min(50, off))}
				aria-valuetext={reading ? distance(off) : tr('No note yet')}
			>
				<span class="zone"></span>
				{#each [0, 10, 20, 30, 40, 50, 60, 70, 80, 90, 100] as at (at)}
					<span class="tick" class:major={at % 50 === 0} style:left="{at}%"></span>
				{/each}
				{#if reading}<span class="needle" style:left="{needle}%"></span>{/if}
			</div>
			<div class="ends hint" dir="ltr" aria-hidden="true">
				<span>−50</span>
				<span>
					{#if reading}
						{distance(off)} · {tr('{hz} Hz', { hz: reading.hz.toFixed(1) })}
					{:else}0{/if}
				</span>
				<span>+50</span>
			</div>
		</div>
		<p class="visually-hidden" role="status">{spoken}</p>
		<div class="row">
			{#if phase === 'idle'}
				<Button variant="primary" size="lg" icon="mic" onclick={start}>{tr('Start tuning')}</Button>
				<Button icon="play" onclick={sample}>{tr('Try a sample note')}</Button>
			{:else}
				<Button variant="primary" size="lg" icon="square" onclick={() => stop()}>
					{tr('Stop')}
				</Button>
				{#if phase === 'listening'}
					<span class="live hint"><Icon name="mic" size={16} /> {tr('Microphone on')}</span>
				{:else if phase === 'sample'}
					<span class="hint">{tr('Sample note, no microphone')}</span>
				{/if}
			{/if}
		</div>
		{#if notice}<p role="status">{tr(notice)}</p>{/if}
		{#if error}<p role="alert">{tr(error)}</p>{/if}
		{#if quiet}
			<p class="tile" role="status">
				{tr(
					'No sound is reaching the microphone. Check that the right one is selected in your browser and not muted.'
				)}
			</p>
		{/if}
		{#if strings.length}
			<div class="fields">
				<h2>{tr('String to tune')}</h2>
				<div>
					<Segmented label={tr('String to tune')} options={stringOptions} bind:value={string} />
				</div>
				<p class="hint">
					{tr(
						'Automatic picks the nearest string. If a string is far off, choose it here so the tuner compares it with the right note.'
					)}
				</p>
			</div>
		{/if}
		<div class="reference">
			<label>
				{tr('Reference pitch for A (Hz)')}
				<input
					class="input"
					type="number"
					min={REFERENCE_RANGE.min}
					max={REFERENCE_RANGE.max}
					step="1"
					bind:value={reference}
					aria-invalid={!validReference || undefined}
				/>
			</label>
			<p class="hint">
				{tr('Leave this at 440 unless you play with instruments or recordings tuned differently.')}
			</p>
		</div>
		{#if !validReference}
			<p role="alert">
				{tr('Enter a reference from {min} to {max} Hz. Using 440 for now.', REFERENCE_RANGE)}
			</p>
		{/if}
		<p class="hint">
			{tr(
				'Sound is measured on this device and never recorded. The microphone turns off when you stop, leave or switch tabs.'
			)}
		</p>
	</section>
</Workspace>

<style>
	.dial {
		display: grid;
		justify-items: center;
		gap: var(--s-2);
		padding: var(--s-5) var(--s-4);
		border: 2px solid var(--line);
		border-radius: var(--r-tile);
		background: var(--tile);
		transition: border-color var(--t-state) var(--ease);
	}
	.lit {
		border-color: var(--success);
	}
	.note {
		font-size: clamp(4rem, 18vw, 7rem);
		font-weight: 750;
		line-height: 1;
		font-variant-numeric: tabular-nums;
	}
	.none {
		display: grid;
		place-items: center;
		height: 1em;
		color: var(--muted);
	}
	.reference {
		display: grid;
		gap: var(--s-2);
	}
	.reference label {
		max-width: 16rem;
	}
	.verdict {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: center;
		gap: var(--s-2);
		min-height: 2rem;
		font-size: var(--fs-20);
		text-align: center;
	}
	.turn {
		min-height: 1.5em;
		text-align: center;
	}
	.lit .verdict {
		color: var(--success);
	}
	.scale {
		position: relative;
		width: min(100%, 34rem);
		height: 56px;
		margin-top: var(--s-2);
		border-bottom: 2px solid var(--line-strong);
	}
	.zone {
		position: absolute;
		inset-block: 0;
		left: 45%;
		width: 10%;
		border-radius: var(--r-input) var(--r-input) 0 0;
		background: color-mix(in srgb, var(--success) 22%, transparent);
	}
	.tick {
		position: absolute;
		bottom: 0;
		width: 2px;
		height: 14px;
		margin-left: -1px;
		background: var(--line-strong);
	}
	.tick.major {
		height: 26px;
		background: var(--text);
	}
	.needle {
		position: absolute;
		inset-block: 0;
		width: 6px;
		margin-left: -3px;
		border-radius: 3px;
		background: var(--accent);
		transition: left 90ms linear;
	}
	.ends {
		display: flex;
		justify-content: space-between;
		gap: var(--s-2);
		width: min(100%, 34rem);
		text-align: center;
		font-variant-numeric: tabular-nums;
	}
	.live {
		display: inline-flex;
		align-items: center;
		gap: var(--s-1);
	}
	@media (prefers-reduced-motion: reduce) {
		.needle {
			transition: none;
		}
	}
	@media (forced-colors: active) {
		.needle,
		.tick {
			background: CanvasText;
		}
		.zone {
			border: 1px solid CanvasText;
		}
	}
</style>
