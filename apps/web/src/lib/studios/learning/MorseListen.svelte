<script lang="ts">
	import { language, tr } from '#lib/i18n/messages.svelte.js';
	import { onDestroy } from 'svelte';
	import { phrase, ToolError, uiLabel, type TFile, type UiMessage } from '@tiffin/core';
	import { decode, encode, type Alphabet } from '@tiffin/tools/lib/morse';
	import { render, timeline } from '@tiffin/tools/lib/morse-sound';
	import { explained } from '@tiffin/tools/lib/util';
	import Button from '#lib/ui/Button.svelte';
	import CopyButton from '#lib/ui/CopyButton.svelte';
	import DropZone from '#lib/ui/DropZone.svelte';
	import { accessProblem, isBlocked, openDevice, turnOff } from '../devices/access.svelte.js';
	import Problem from '../devices/Problem.svelte';
	import { picked } from '../file-selection';
	import type { MorseHeard, MorseSound } from './morse.worker';

	/** Morse code from a recording or from the microphone. Nobody has to say how fast or how high it is. */
	let { alphabet, files }: { alphabet: Alphabet; files: TFile[] } = $props();

	const RATE = 16_000;
	/** In seconds: of a recording, and of the microphone, which then turns itself off. */
	const LONGEST = 600;
	const LIVE = 180;

	let phase = $state<'idle' | 'asking' | 'live' | 'reading'>('idle');
	let heard = $state.raw<MorseHeard['heard']>();
	let error = $state<UiMessage>('');
	let blocked = $state(false);
	const reading = $derived(heard ? decode(heard.code, alphabet) : undefined);

	let worker: Worker | undefined;
	let id = 0;
	let waiting = false;
	let stream: MediaStream | undefined;
	let context: AudioContext | undefined;
	let input: MediaStreamAudioSourceNode | undefined;
	let timer: ReturnType<typeof setInterval> | undefined;

	function ask(samples: Float32Array, rate: number) {
		worker ??= new Worker(new URL('./morse.worker.ts', import.meta.url), {
			type: 'module',
			name: 'tiffin-morse'
		});
		const mine = ++id;
		waiting = true;
		worker.onmessage = ({ data }: MessageEvent<MorseHeard>) => {
			if (data.id !== id) return;
			waiting = false;
			// While the microphone listens, a message stays, even if the last moments were only noise. A few tones don't.
			const few = (heard?.code.match(/[.-]/g)?.length ?? 0) < 8;
			if (data.heard || phase !== 'live' || few) ({ heard } = data);
			if (phase === 'reading') phase = 'idle';
		};
		worker.onerror = (event) => {
			event.preventDefault();
			stop();
			error = 'Check your connection and try again — it downloads once, then works offline.';
		};
		worker.postMessage({ id: mine, samples, rate } satisfies MorseSound, [samples.buffer]);
	}

	function stop() {
		if (phase === 'live') heard ??= null;
		clearInterval(timer);
		turnOff(stream);
		input?.disconnect();
		if (context && context.state !== 'closed') void context.close();
		stream = context = input = undefined;
		if (phase === 'asking' || phase === 'reading') id++;
		waiting = false;
		phase = 'idle';
	}
	onDestroy(() => {
		stop();
		worker?.terminate();
	});
	function begin() {
		stop();
		// What an earlier sound says mustn't come now.
		id++;
		worker?.terminate();
		worker = undefined;
		heard = undefined;
		error = '';
		blocked = false;
	}

	async function open(file: TFile | undefined) {
		if (!file) return;
		begin();
		phase = 'reading';
		const mine = id;
		try {
			const sound = await explained(
				async () =>
					new OfflineAudioContext(1, 1, RATE).decodeAudioData(await file.blob.arrayBuffer()),
				phrase("Couldn't read the audio in “{name}”.", { name: file.name }),
				'Try MP3, M4A, WAV, MP4 or WebM.'
			);
			if (mine !== id) return;
			if (sound.duration > LONGEST)
				throw new ToolError('This recording is longer than 10 minutes. Trim it first.');
			// Some recordings have the signal on one side only.
			const both = sound.getChannelData(0).slice();
			for (let side = 1; side < sound.numberOfChannels; side++)
				for (const [i, value] of sound.getChannelData(side).entries()) both[i]! += value;
			ask(both, RATE);
		} catch (e) {
			if (mine !== id) return;
			phase = 'idle';
			error = e instanceof ToolError ? e.description : String(e);
		}
	}

	async function listen() {
		begin();
		phase = 'asking';
		const mine = id;
		try {
			if (!navigator.mediaDevices?.getUserMedia)
				throw new ToolError('This browser doesn’t let pages use the microphone.');
			// Safari starts a clock only during the click itself.
			const clock = (context = new AudioContext());
			const resumed = clock.resume();
			resumed.catch(() => {});
			// What cleans up speech would take the tones for noise.
			const opened = await openDevice('audio', '', {
				echoCancellation: false,
				noiseSuppression: false,
				autoGainControl: false
			});
			if (mine !== id) return turnOff(opened);
			stream = opened;
			opened.getAudioTracks()[0]?.addEventListener('ended', stop);
			await resumed;
			const ear = clock.createAnalyser();
			ear.fftSize = 32_768;
			input = clock.createMediaStreamSource(opened);
			input.connect(ear);
			phase = 'live';
			// Fewer samples a second are enough for tones up to 2,200 Hz.
			const step = Math.max(1, Math.floor(clock.sampleRate / 8000));
			const rate = clock.sampleRate / step;
			const all = new Float32Array(Math.ceil(LIVE * rate));
			const newest = new Float32Array(ear.fftSize);
			let length = 0;
			let last = clock.currentTime;
			let asked = 0;
			timer = setInterval(() => {
				const time = clock.currentTime;
				ear.getFloatTimeDomainData(newest);
				const fresh = Math.min(newest.length, Math.round((time - last) * clock.sampleRate));
				last = time;
				for (let i = newest.length - fresh; i + step <= newest.length; i += step) {
					let sum = 0;
					for (let j = i; j < i + step; j++) sum += newest[j]!;
					if (length < all.length) all[length++] = sum / step;
				}
				if (!waiting && length > asked + rate * 0.5) {
					asked = length;
					ask(all.slice(0, length), rate);
				}
				if (length >= all.length) stop();
			}, 200);
		} catch (e) {
			if (mine !== id) return;
			stop();
			blocked = isBlocked(e);
			error =
				e instanceof ToolError
					? e.description
					: (accessProblem(e, uiLabel('microphone')) ??
						'Could not open the microphone. Another app may be using it. Close that app, then start again.');
		}
	}

	/** A message with noise, as from a radio far away. */
	function sample() {
		begin();
		phase = 'reading';
		const parts = timeline(encode('CQ CQ DE TEA HOUSE = KETTLE IS ON K'), {
			letters: 18,
			overall: 18
		});
		const sound = render(parts, 640, RATE, 0.4);
		ask(
			sound.map((value) => value + 0.15 * (Math.random() + Math.random() - 1)),
			RATE
		);
	}

	$effect(() => {
		if (files.length) void open(files[0]);
	});
</script>

<svelte:window onpagehide={stop} />
<svelte:document onvisibilitychange={() => document.hidden && phase === 'live' && stop()} />

{#if phase === 'live' || phase === 'asking'}
	<div class="row">
		<Button variant="primary" icon="square" onclick={stop}>{tr('Stop')}</Button>
		<span role="status">{tr('Listening. Put the device near the sound.')}</span>
	</div>
{:else}
	<DropZone
		accept={['audio/*', 'video/*']}
		multiple={false}
		hint={tr('Or use the microphone. The speed and the pitch are found for you.')}
		onfiles={([file]: File[]) => file && void open(picked(file))}
	/>
	<div class="row">
		<Button icon="mic" onclick={listen}>{tr('Use the microphone')}</Button>
		<Button icon="play" onclick={sample}>{tr('Try a sample')}</Button>
	</div>
{/if}
{#if error}<Problem message={error} {blocked} />{/if}

<div aria-live="polite" aria-busy={phase === 'reading'}>
	{#if phase === 'reading'}
		<p>{tr('Working…')}</p>
	{:else if reading && heard}
		<div class="heard">
			<p class="text" dir="auto">{reading.text}</p>
			<p class="code" dir="ltr">{heard.code}</p>
			<p class="hint">
				{tr('About {speed} words a minute, {hz} Hz', {
					speed: Math.round(heard.speed).toLocaleString(language.current),
					hz: (Math.round(heard.hz / 10) * 10).toLocaleString(language.current)
				})}
			</p>
			<div><CopyButton text={reading.text} /></div>
		</div>
	{:else if heard === null && phase === 'idle'}
		<p>{tr('There’s no Morse code in this sound, or it’s too faint.')}</p>
	{/if}
</div>

<style>
	.heard {
		display: grid;
		gap: var(--s-3);
		padding: var(--s-4);
		border-radius: var(--r-input);
		background: var(--tile);
	}
	.text {
		font-size: var(--fs-24);
		overflow-wrap: anywhere;
	}
	.code {
		font: var(--fs-16) var(--font-mono);
		color: var(--muted);
		overflow-wrap: anywhere;
	}
	[aria-live]:empty {
		display: none;
	}
</style>
