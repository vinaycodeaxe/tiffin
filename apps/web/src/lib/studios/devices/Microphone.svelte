<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { onDestroy } from 'svelte';
	import { ToolError, uiLabel, type UiMessage } from '@tiffin/core';

	import { CUT, Listener, meter, SILENT, type Hearing } from '@tiffin/tools/lib/device-test';
	import { pcmWav } from '@tiffin/tools/lib/wav';
	import { releaseMedia } from '#lib/files.js';
	import Button from '#lib/ui/Button.svelte';
	import {
		accessProblem,
		isBlocked,
		openDevice,
		turnOff,
		type DeviceList
	} from './access.svelte.js';
	import Choice from './Choice.svelte';
	import Problem from './Problem.svelte';

	let { devices, sink }: { devices: DeviceList; sink: string } = $props();

	const SECONDS = 5;
	let phase = $state<'off' | 'asking' | 'on'>('off');
	let chosen = $state('');
	let level = $state(0);
	let hearing = $state<Hearing>('waiting');
	let rate = $state(0);
	let error = $state<UiMessage>('');
	let blocked = $state(false);
	let canRecord = $state(true);
	/** Seconds left of the sample being recorded. */
	let left = $state(0);
	let clip = $state<{ url: string; cut: boolean; silent: boolean }>();
	let player = $state<HTMLAudioElement>();

	let session: AbortController | undefined;
	let stream: MediaStream | undefined;
	let audio: AudioContext | undefined;
	let recorder: MediaRecorder | undefined;
	let frame = 0;
	let countdown: ReturnType<typeof setInterval> | undefined;

	const words = $derived.by(() => {
		switch (hearing) {
			case 'waiting':
				return tr('Listening. Say something.');
			case 'silent':
				return tr(
					'No sound at all. Check the mute switch on the microphone and the input volume in your system settings, or choose another microphone.'
				);
			case 'quiet':
				return tr('Very quiet. Move closer or raise the input volume in your system settings.');
			case 'good':
				return tr('We can hear you.');
			case 'loud':
				return tr('Too loud: the sound is being cut off. Move back or lower the input volume.');
		}
	});

	function stop() {
		session?.abort();
		session = undefined;
		cancelAnimationFrame(frame);
		clearInterval(countdown);
		if (recorder) {
			recorder.onstop = recorder.ondataavailable = recorder.onerror = null;
			if (recorder.state !== 'inactive') recorder.stop();
		}
		recorder = undefined;
		turnOff(stream);
		stream = undefined;
		if (audio && audio.state !== 'closed') void audio.close();
		audio = undefined;
		phase = 'off';
		level = left = 0;
	}

	/** It turned off without being asked to: unplugged, or the page went out of sight. */
	function lost() {
		stop();
		error = 'The microphone was unplugged or turned off. Start it again to go on.';
	}

	function forget() {
		releaseMedia(player, clip?.url);
		clip = undefined;
	}

	function leave() {
		stop();
		forget();
	}

	async function start() {
		stop();
		error = '';
		blocked = false;
		const { signal } = (session = new AbortController());
		phase = 'asking';
		try {
			if (!navigator.mediaDevices?.getUserMedia)
				throw new ToolError('This browser can’t open a microphone or camera. Try a recent one.');
			// Made while the press still counts as permission to use sound.
			const context = (audio = new AudioContext());
			const opened = await openDevice('audio', chosen);
			// The permission prompt can outlive this page, or a press on Turn off.
			if (signal.aborted) return turnOff(opened);
			stream = opened;
			const track = opened.getAudioTracks()[0];
			if (!track) throw new ToolError('This microphone sent no sound.');
			const settings = track.getSettings();
			chosen = settings.deviceId ?? chosen;
			rate = settings.sampleRate ?? context.sampleRate;
			track.addEventListener('ended', lost, { signal });
			const analyser = context.createAnalyser();
			analyser.fftSize = 2048;
			context.createMediaStreamSource(opened).connect(analyser);
			// Not awaited: the microphone is on from here, so the page has to say so and offer to turn it off.
			void context.resume().catch(() => {});
			canRecord = typeof MediaRecorder !== 'undefined';
			// The page can also go out of sight while the browser asks for permission.
			if (document.hidden) return lost();
			phase = 'on';
			void devices.refresh();
			listen(analyser);
		} catch (e) {
			if (signal.aborted) return;
			stop();
			blocked = isBlocked(e);
			error =
				e instanceof ToolError
					? e.detail
					: (accessProblem(e, uiLabel('microphone')) ??
						'Could not open the microphone. Try again, or choose another one.');
		}
	}

	function listen(analyser: AnalyserNode) {
		const samples = new Float32Array(analyser.fftSize);
		const listener = new Listener();
		const draw = (now: number) => {
			analyser.getFloatTimeDomainData(samples);
			const heard = meter(samples);
			// Rises at once and falls slowly, so a short word can be seen.
			level = Math.max(heard.level, level - 1.5);
			hearing = listener.hear(heard.peak, now);
			frame = requestAnimationFrame(draw);
		};
		hearing = 'waiting';
		frame = requestAnimationFrame(draw);
	}

	function record() {
		if (!stream || recorder) return;
		forget();
		const chunks: Blob[] = [];
		try {
			const taking = (recorder = new MediaRecorder(stream));
			taking.ondataavailable = (e) => chunks.push(e.data);
			taking.onstop = () => void keep(new Blob(chunks, { type: taking.mimeType }));
			taking.onerror = () => {
				stop();
				error = 'The test recording failed. Start the microphone again.';
			};
			taking.start();
		} catch {
			recorder = undefined;
			canRecord = false;
			return;
		}
		left = SECONDS;
		countdown = setInterval(() => {
			if (--left <= 0) finish();
		}, 1000);
	}

	function finish() {
		clearInterval(countdown);
		left = 0;
		if (recorder?.state === 'recording') recorder.stop();
	}

	async function keep(recording: Blob) {
		const mine = session;
		recorder = undefined;
		let blob = recording;
		/** Unknown when this browser can't decode its own recording. */
		let peak: number | undefined;
		try {
			// Recorders leave out the length, which players need to show progress. A WAV has it.
			const sound = await audio!.decodeAudioData(await recording.arrayBuffer());
			const planes = Array.from({ length: Math.min(2, sound.numberOfChannels) }, (_, i) =>
				sound.getChannelData(i)
			);
			peak = Math.max(...planes.map((p) => meter(p).peak));
			blob = new Blob([pcmWav(planes, sound.sampleRate)], { type: 'audio/wav' });
		} catch {
			// Play the recording as it came.
		}
		if (!mine || mine !== session) return;
		clip = {
			url: URL.createObjectURL(blob),
			cut: peak !== undefined && peak >= CUT,
			silent: peak !== undefined && peak < SILENT
		};
	}

	$effect(() => {
		const output = sink;
		if (!player || !clip) return;
		const target = player;
		void (async () => {
			try {
				if ('setSinkId' in target) await target.setSinkId(output);
				await target.play();
			} catch {
				// A browser that won't start by itself still has the play button.
			}
		})();
	});

	onDestroy(leave);
</script>

<svelte:window onpagehide={leave} />
<svelte:document onvisibilitychange={() => document.hidden && phase === 'on' && lost()} />

<section class="card panel" aria-labelledby="mic-title">
	<h2 id="mic-title">{tr('Microphone')}</h2>
	{#if phase === 'on'}
		<div
			class="meter"
			role="meter"
			aria-label={tr('Microphone level')}
			aria-valuemin="0"
			aria-valuemax="100"
			aria-valuenow={Math.round(level)}
		>
			<div class:cut={hearing === 'loud'} style:width="{level}%"></div>
		</div>
		<p role="status">{words}</p>
	{/if}
	<!-- Also while the microphone is off, for when the one that was chosen won't start. -->
	<Choice
		label={tr('Microphone')}
		options={devices.of('audioinput')}
		bind:value={chosen}
		onchange={() => phase === 'on' && start()}
	/>
	{#if phase === 'on'}
		{#if rate}<p class="hint">
				{tr('Sample rate: {value} kHz', { value: Number((rate / 1000).toFixed(1)) })}
			</p>{/if}
		<div class="row">
			{#if !canRecord}
				<p class="hint">
					{tr('This browser can’t record a test, but the level meter still works.')}
				</p>
			{:else if left}
				<Button icon="square" onclick={finish}>{tr('Stop and listen')}</Button>
				<span role="timer" class="mono">{tr('{left} s left', { left })}</span>
			{:else}
				<Button icon="circle-dot" variant="primary" onclick={record}>
					{tr('Record {seconds} seconds and listen', { seconds: SECONDS })}
				</Button>
			{/if}
			<Button icon="square" onclick={stop}>{tr('Turn off microphone')}</Button>
		</div>
	{:else}
		<p class="hint">
			{tr('Speak and watch the level, then record a few seconds and hear how you sound.')}
		</p>
		<div class="row">
			<Button icon="mic" variant="primary" disabled={phase === 'asking'} onclick={start}>
				{phase === 'asking' ? tr('Waiting for permission…') : tr('Test microphone')}
			</Button>
			{#if phase === 'asking'}<Button onclick={stop}>{tr('Cancel')}</Button>{/if}
		</div>
	{/if}
	{#if clip}
		<div class="clip">
			<audio bind:this={player} src={clip.url} controls aria-label={tr('Your test recording')}
			></audio>
			<p class="hint">
				{#if clip.silent}
					{tr('This recording is silent. Check the microphone and try again.')}
				{:else if clip.cut}
					{tr('Parts were too loud and got cut off.')}
				{:else}
					{tr('Kept in memory only. It is gone when you leave or record again.')}
				{/if}
			</p>
		</div>
	{/if}
	{#if error}<Problem message={error} {blocked} />{/if}
</section>

<style>
	.meter {
		height: 24px;
		border: 1px solid var(--line-strong);
		border-radius: 999px;
		background: var(--tile);
		overflow: hidden;
	}
	.meter div {
		height: 100%;
		background: var(--success);
	}
	.meter .cut {
		background: var(--danger);
	}
	.clip {
		display: grid;
		gap: var(--s-2);
	}
	audio {
		width: 100%;
	}
</style>
