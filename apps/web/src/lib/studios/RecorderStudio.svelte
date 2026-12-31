<script lang="ts">
	import { phrase, uiLabel, type UiMessage, type TFile } from '@tiffin/core';

	import { tr } from '#lib/i18n/messages.svelte.js';
	import { onDestroy, onMount } from 'svelte';

	import { formatTime } from '@tiffin/tools/lib/media-time';
	import { makeFile } from '@tiffin/tools/lib/util';
	import { catalogue, type Catalogue } from '#lib/catalogue.js';
	import { executor } from '#lib/engine/executor.js';
	import { releaseMedia } from '#lib/files.js';
	import { holdFiles } from '#lib/storage/held-files.js';
	import { toTFile } from '#lib/stores/shelf.svelte.js';
	import { ui } from '#lib/stores/ui.svelte.js';
	import Segmented from '#lib/ui/Segmented.svelte';
	import Button from '#lib/ui/Button.svelte';
	import Icon from '#lib/ui/Icon.svelte';
	import CameraStill from './CameraStill.svelte';
	import { accessProblem } from './devices/access.svelte.js';
	import { studioDownloads } from './downloads';

	let { mode }: { mode?: string } = $props();

	type Source = 'screen' | 'camera' | 'mic' | 'photo';
	type Phase = 'idle' | 'starting' | 'recording' | 'paused' | 'saving' | 'done';

	const downloads = studioDownloads();
	const lifetime = new AbortController();
	let canScreen = $state(false);
	let canRecord = $state(true);
	let canPhoto = $state(false);
	let source = $state<Source>('camera');
	let withMic = $state(true);
	let phase = $state<Phase>('idle');
	let error = $state<UiMessage | null>(null);
	let elapsed = $state(0);
	let result = $state.raw<{ file: TFile; url: string; video: boolean; shape: string } | null>(null);
	/** Where a recording can go next. It loads while the first one is made. */
	let cat = $state.raw<Catalogue>();
	const others = () => catalogue().then((found) => (cat = found));
	let live: HTMLVideoElement | undefined = $state();
	let player: HTMLMediaElement | undefined = $state();
	/** Only sound. Several languages have another word for recording that than for video. */
	const voice = $derived(source === 'mic');

	let stream: MediaStream | null = null;
	let inputs: MediaStream[] = [];
	let audioCtx: AudioContext | null = null;
	let recorder: MediaRecorder | null = null;
	let chunks: Blob[] = [];
	let ticker: ReturnType<typeof setInterval> | null = null;
	let startedAt = 0;
	let pausedFor = 0;
	let pausedAt = 0;
	let finishing = false;
	let stopTimer: ReturnType<typeof setTimeout> | null = null;
	/** The recorded picture's aspect ratio, so its player has its final size before the video loads. */
	let shape = '16 / 9';

	onMount(() => {
		canPhoto = !!navigator.mediaDevices?.getUserMedia;
		canRecord = typeof MediaRecorder !== 'undefined' && canPhoto;
		canScreen = !!navigator.mediaDevices?.getDisplayMedia;
		if (mode === 'mic') source = 'mic';
		else if (canScreen) source = 'screen';
	});

	$effect(() => holdFiles(result ? [result.file] : []));

	onDestroy(() => {
		lifetime.abort();
		if (stopTimer) clearTimeout(stopTimer);
		if (recorder) {
			recorder.onstop = recorder.ondataavailable = recorder.onerror = null;
			if (recorder.state !== 'inactive') recorder.stop();
		}
		recorder = null;
		chunks = [];
		cleanup();
		releaseMedia(player, result?.url);
		result = null;
	});

	// A permission prompt can outlive this page.
	function acceptStream(input: MediaStream) {
		if (lifetime.signal.aborted) {
			input.getTracks().forEach((track) => track.stop());
			return false;
		}
		inputs.push(input);
		return true;
	}

	function pickType(video: boolean): string {
		const prefs = video
			? [
					'video/mp4;codecs=avc1,mp4a.40.2',
					'video/mp4',
					'video/webm;codecs=vp9,opus',
					'video/webm;codecs=vp8,opus',
					'video/webm'
				]
			: ['audio/mp4', 'audio/webm;codecs=opus', 'audio/webm'];
		return prefs.find((t) => MediaRecorder.isTypeSupported(t)) ?? '';
	}

	/** Screen audio and the microphone arrive as separate tracks; recorders keep only one, so mix them. */
	function mixed(video: MediaStreamTrack[], audio: MediaStreamTrack[]): MediaStream {
		if (audio.length < 2) return new MediaStream([...video, ...audio]);
		audioCtx = new AudioContext();
		const dest = audioCtx.createMediaStreamDestination();
		for (const t of audio) audioCtx.createMediaStreamSource(new MediaStream([t])).connect(dest);
		return new MediaStream([...video, ...dest.stream.getAudioTracks()]);
	}

	function explain(e: unknown, what: string): UiMessage {
		return (
			accessProblem(e, what) ??
			phrase('Couldn’t start recording: {value}', { value: (e as Error)?.message ?? String(e) })
		);
	}

	async function start() {
		if (phase !== 'idle' || source === 'photo') return;
		error = null;
		phase = 'starting';
		void others().catch(() => {});
		const what =
			source === 'screen'
				? uiLabel('screen')
				: source === 'camera'
					? uiLabel('camera')
					: uiLabel('microphone');
		try {
			if (source === 'screen') {
				const display = await navigator.mediaDevices.getDisplayMedia({
					video: { frameRate: 30 },
					audio: true
				});
				if (!acceptStream(display)) return;
				let mic: MediaStreamTrack[] = [];
				if (withMic) {
					try {
						const m = await navigator.mediaDevices.getUserMedia({
							audio: { echoCancellation: true, noiseSuppression: true }
						});
						if (!acceptStream(m)) return;
						mic = m.getAudioTracks();
					} catch {
						// Record the screen without the microphone rather than not at all.
					}
				}
				if (lifetime.signal.aborted) return;
				stream = mixed(display.getVideoTracks(), [...display.getAudioTracks(), ...mic]);
				// The browser's own "Stop sharing" button ends the recording too.
				display.getVideoTracks()[0]?.addEventListener('ended', stop);
			} else if (source === 'camera') {
				const camera = await navigator.mediaDevices.getUserMedia({
					video: { width: { ideal: 1280 }, height: { ideal: 720 } },
					audio: withMic
				});
				if (!acceptStream(camera)) return;
				stream = camera;
			} else {
				const microphone = await navigator.mediaDevices.getUserMedia({
					audio: { echoCancellation: true, noiseSuppression: true }
				});
				if (!acceptStream(microphone)) return;
				stream = microphone;
			}
		} catch (e) {
			cleanup();
			phase = 'idle';
			error =
				source === 'screen' && !(e as DOMException)?.name
					? 'This browser can’t record the screen.'
					: explain(e, what);
			return;
		}
		const video = stream.getVideoTracks().length > 0;
		const { width, height } = stream.getVideoTracks()[0]?.getSettings() ?? {};
		shape = width && height ? `${width} / ${height}` : '16 / 9';
		const type = pickType(video);
		try {
			recorder = new MediaRecorder(stream, type ? { mimeType: type } : undefined);
		} catch (e) {
			cleanup();
			phase = 'idle';
			error = explain(e, what);
			return;
		}
		chunks = [];
		finishing = false;
		recorder.ondataavailable = (e) => {
			if (e.data.size) chunks.push(e.data);
		};
		recorder.onerror = () => {
			error = 'Recording stopped unexpectedly. What was recorded so far is kept.';
		};
		recorder.onstop = () => void finish(video);
		try {
			recorder.start(1000);
		} catch (e) {
			cleanup();
			recorder = null;
			phase = 'idle';
			error = explain(e, what);
			return;
		}
		startedAt = performance.now();
		pausedFor = 0;
		elapsed = 0;
		ticker = setInterval(() => {
			if (phase === 'recording') elapsed = (performance.now() - startedAt - pausedFor) / 1000;
		}, 250);
		phase = 'recording';
		if (live && video) {
			live.srcObject = stream;
			void live.play().catch(() => {});
		}
	}

	function pause() {
		if (!recorder) return;
		if (phase === 'recording') {
			recorder.pause();
			pausedAt = performance.now();
			phase = 'paused';
		} else if (phase === 'paused') {
			recorder.resume();
			pausedFor += performance.now() - pausedAt;
			phase = 'recording';
		}
	}

	function stop() {
		if (recorder && recorder.state !== 'inactive') {
			phase = 'saving';
			const video = (stream?.getVideoTracks().length ?? 0) > 0;
			recorder.stop();
			// A recorder that never reports stopping mustn't leave the page spinning: keep what has arrived.
			stopTimer = setTimeout(() => void finish(video), 8000);
		}
	}

	function cleanup() {
		if (ticker) clearInterval(ticker);
		ticker = null;
		for (const s of inputs) for (const t of s.getTracks()) t.stop();
		inputs = [];
		stream?.getTracks().forEach((t) => t.stop());
		stream = null;
		void audioCtx?.close();
		audioCtx = null;
		if (live) live.srcObject = null;
	}

	async function finish(video: boolean) {
		if (stopTimer) clearTimeout(stopTimer);
		stopTimer = null;
		if (finishing || lifetime.signal.aborted) return;
		finishing = true;
		const type = (
			recorder?.mimeType ||
			chunks[0]?.type ||
			(video ? 'video/webm' : 'audio/webm')
		).split(';')[0]!;
		recorder = null;
		cleanup();
		if (!chunks.length) {
			phase = 'idle';
			error =
				'Nothing was recorded — this browser’s recorder didn’t produce any data. Try a recent Chrome, Edge, Firefox or Safari.';
			return;
		}
		const ext = type === 'video/mp4' ? 'mp4' : type === 'audio/mp4' ? 'm4a' : 'webm';
		const stamp = new Date().toISOString().slice(0, 16).replace('T', '-').replace(':', '');
		const name = `recording-${stamp}.${ext}`;
		let file = await toTFile(new Blob(chunks, { type }), name);
		chunks = [];
		if (lifetime.signal.aborted) return;
		if (ext === 'webm') {
			// Browsers write WebM without a duration or seek index; repackaging it (Convert to WebM copies the
			// tracks, no re-encoding) adds both. In the tool worker, where the media engine already lives.
			const abort = new AbortController();
			const limit = setTimeout(() => abort.abort(), 60_000);
			try {
				const { registry } = await others();
				const [out] = await executor.run(
					// It only copies here, which takes a moment, so it never waits for another task.
					{ ...registry.require('media.convert'), heavy: false, memory: 0 },
					[file],
					{ to: 'webm', quality: 'high', strip: false },
					{
						signal: AbortSignal.any([abort.signal, lifetime.signal]),
						onProgress: () => {},
						onLog: () => {}
					}
				);
				if (out) file = makeFile(name, file.type, out.blob);
			} catch {
				// Keep the recording as it came.
			} finally {
				clearTimeout(limit);
			}
		}
		if (lifetime.signal.aborted) return;
		releaseMedia(player, result?.url);
		result = { file, url: URL.createObjectURL(file.blob), video, shape };
		phase = 'done';
		if (!cat) void others().catch(() => {});
	}

	function again() {
		downloads.reset();
		releaseMedia(player, result?.url);
		result = null;
		phase = 'idle';
		elapsed = 0;
	}

	const NEXT = [
		'media.trim',
		'media.redact',
		'media.reframe',
		'media.speed',
		'media.compress',
		'media.convert',
		'media.extract-audio',
		'media.transcribe',
		'media.to-gif'
	];
	const next = $derived(
		result
			? NEXT.map((id) => cat?.registry.get(id))
					.filter((t) => !!t)
					.filter((t) => result!.video || t.accepts.includes('audio/*'))
			: []
	);

	function continueWith(id: string) {
		const tool = cat?.registry.get(id);
		if (!result || !cat || !tool) return;
		void ui.openWithFiles(
			cat.toolHref(tool),
			[result.file],
			tool,
			cat.registry.get('media.record')
		);
	}
</script>

<div class="recorder">
	{#if !canRecord}
		<p class="err" role="alert">
			<Icon name="triangle-exclamation-point" size={16} />
			{tr('This browser can’t record. Try a recent Chrome, Edge, Firefox or Safari.')}
		</p>
		{#if canPhoto && !mode}<CameraStill />{/if}
	{:else if phase === 'done' && result}
		<section class="card" aria-label={result.video ? tr('Your recording') : tr('Result')}>
			{#if result.video}
				<video
					bind:this={player}
					src={result.url}
					controls
					playsinline
					style:aspect-ratio={result.shape}
				>
					<track kind="captions" />
				</video>
			{:else}
				<audio bind:this={player} src={result.url} controls></audio>
			{/if}
			<p class="muted">
				{tr('{name} · {value} MB · {elapsed} — saved nowhere until you download it.', {
					name: result.file.name,
					value: (result.file.blob.size / 1024 / 1024).toFixed(1),
					elapsed: formatTime(elapsed)
				})}
			</p>
			<div class="row">
				<Button icon="download" onclick={() => result && downloads.save(result.file)}>
					{tr('Download')}
				</Button>
				<Button variant="ghost" icon="rotate-ccw" onclick={again}>
					{result.video ? tr('Record again') : tr('Start again')}
				</Button>
			</div>
			{#if next.length}
				<p class="eyebrow">{tr('Next step — no re-upload')}</p>
				<div class="row">
					{#each next as t (t.id)}
						<button type="button" class="chip" onclick={() => continueWith(t.id)}>
							<Icon name={t.icon} size={16} />
							{tr(t.title)}
						</button>
					{/each}
				</div>
			{/if}
		</section>
	{:else}
		<section class="card" aria-label={voice ? tr('Voice recorder') : tr('Recorder')}>
			{#if phase === 'idle' && !mode}
				<Segmented
					label={tr('What to capture')}
					bind:value={source}
					options={[
						...(canScreen ? [{ value: 'screen', label: 'Screen', icon: 'monitor' }] : []),
						{ value: 'camera', label: 'Camera', icon: 'video' },
						{ value: 'mic', label: 'Microphone', icon: 'mic' },
						{ value: 'photo', label: 'Photo', icon: 'camera' }
					]}
				/>
			{/if}
			{#if source === 'photo'}
				<CameraStill />
			{:else}
				{#if !voice}
					<label class="check">
						<input type="checkbox" bind:checked={withMic} disabled={phase !== 'idle'} />
						{tr('Include my microphone')}
					</label>
				{/if}
				<video
					class="live"
					class:hidden={phase === 'idle' || voice}
					bind:this={live}
					muted
					playsinline
				>
					<track kind="captions" />
				</video>
				<div class="row">
					{#if phase === 'idle' || phase === 'starting'}
						<Button icon="circle-dot" onclick={start} disabled={phase === 'starting'}>
							{phase === 'starting'
								? tr('Waiting for permission…')
								: voice
									? tr('Start voice recording')
									: tr('Start recording')}
						</Button>
					{:else}
						<Button icon="square" onclick={stop} disabled={phase === 'saving'}>
							{phase === 'saving' ? tr('Saving…') : tr('Stop')}
						</Button>
						<Button
							variant="secondary"
							icon={phase === 'paused' ? 'play' : 'pause'}
							onclick={pause}
							disabled={phase === 'saving'}
						>
							{phase === 'paused' ? tr('Resume') : tr('Pause')}
						</Button>
						<span
							class="mono time"
							role="timer"
							aria-label={voice ? tr('Elapsed time') : tr('Recording time')}
						>
							<span class="dot" class:paused={phase === 'paused'} aria-hidden="true"></span>
							{formatTime(Math.floor(elapsed))}
						</span>
					{/if}
				</div>
				<p class="sr-only" aria-live="polite">
					{phase === 'recording'
						? voice
							? tr('Microphone on')
							: tr('Recording')
						: phase === 'paused'
							? tr('Paused')
							: ''}
				</p>
				{#if error}<p class="err" role="alert">
						<Icon name="triangle-exclamation-point" size={16} />
						{tr(error)}
					</p>{/if}
				{#if !canScreen && !mode}<p class="muted small">
						{tr(
							'Screen recording needs a desktop browser; you can record the camera and microphone here.'
						)}
					</p>{/if}
			{/if}
		</section>
	{/if}
</div>

<style>
	.recorder {
		display: grid;
		gap: var(--s-4);
		max-width: 820px;
	}
	.card {
		display: grid;
		gap: var(--s-3);
		padding: var(--s-4);
	}
	video,
	audio {
		width: 100%;
		max-height: 60vh;
		border-radius: var(--r-tile);
	}
	video {
		background: #000;
	}
	.live.hidden {
		display: none;
	}
	.row {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--s-2);
	}
	.check {
		display: flex;
		align-items: center;
		gap: var(--s-2);
	}
	.time {
		display: inline-flex;
		align-items: center;
		gap: var(--s-2);
		margin-inline-start: auto;
		font-size: var(--fs-20);
	}
	.dot {
		width: 10px;
		height: 10px;
		border-radius: 50%;
		background: var(--danger);
		animation: blink 1s infinite;
	}
	.dot.paused {
		animation: none;
		opacity: 0.4;
	}
	@keyframes blink {
		50% {
			opacity: 0.3;
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.dot {
			animation: none;
		}
	}
	.chip {
		display: inline-flex;
		align-items: center;
		gap: var(--s-1);
		padding: 6px 12px;
		border-radius: 999px;
		border: 1px solid var(--line);
		background: var(--tile);
		color: var(--text);
		font: inherit;
		cursor: pointer;
	}
	.chip:hover {
		border-color: var(--accent);
	}
	.err {
		color: var(--danger);
		display: flex;
		gap: var(--s-2);
		align-items: center;
	}
	.small {
		font-size: var(--fs-12);
	}
	.eyebrow {
		font-size: var(--fs-12);
		text-transform: uppercase;
		letter-spacing: 0.06em;
		color: var(--muted);
		margin: 0;
	}
	.sr-only {
		position: absolute;
		width: 1px;
		height: 1px;
		overflow: hidden;
		clip: rect(0 0 0 0);
		white-space: nowrap;
	}
	/* Finger-sized: the whole label toggles the microphone. */
	@media (pointer: coarse) {
		.check {
			min-height: 44px;
		}
		.check input {
			width: 22px;
			height: 22px;
		}
	}
</style>
