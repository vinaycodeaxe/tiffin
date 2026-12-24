<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { onDestroy } from 'svelte';
	import { ToolError, uiLabel, type UiMessage } from '@tiffin/core';

	import { frameRate, isBlack } from '@tiffin/tools/lib/device-test';
	import Button from '#lib/ui/Button.svelte';
	import { accessProblem, isBlocked, turnOff, type DeviceList } from './access.svelte.js';
	import Choice from './Choice.svelte';
	import Problem from './Problem.svelte';

	let { devices }: { devices: DeviceList } = $props();

	let phase = $state<'off' | 'asking' | 'on'>('off');
	let chosen = $state('');
	let mirrored = $state(true);
	let width = $state(0);
	let height = $state(0);
	let fps = $state(0);
	let most = $state.raw<{ width: number; height: number }>();
	let black = $state(false);
	let error = $state<UiMessage>('');
	let blocked = $state(false);
	let video = $state<HTMLVideoElement>();

	let session: AbortController | undefined;
	let stream: MediaStream | undefined;

	function stop() {
		session?.abort();
		session = undefined;
		turnOff(stream);
		stream = undefined;
		if (video) video.srcObject = null;
		phase = 'off';
		width = height = fps = 0;
		black = false;
		most = undefined;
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
			const opened = await navigator.mediaDevices.getUserMedia({
				// Browsers settle for less without a high wish. The camera gives what it can.
				video: {
					...(chosen && { deviceId: { exact: chosen } }),
					width: { ideal: 3840 },
					height: { ideal: 2160 }
				}
			});
			// The permission prompt can outlive this page, or a press on Turn off.
			if (signal.aborted) return turnOff(opened);
			stream = opened;
			const track = opened.getVideoTracks()[0];
			if (!track || !video) throw new ToolError('This camera did not provide a picture.');
			const settings = track.getSettings();
			chosen = settings.deviceId ?? chosen;
			mirrored = settings.facingMode !== 'environment';
			const can = track.getCapabilities?.();
			most =
				can?.width?.max && can.height?.max
					? { width: can.width.max, height: can.height.max }
					: undefined;
			track.addEventListener(
				'ended',
				() => {
					stop();
					error = 'The camera was unplugged or turned off. Start it again to go on.';
				},
				{ signal }
			);
			video.srcObject = opened;
			await video.play();
			if (signal.aborted) return;
			phase = 'on';
			void devices.refresh();
			measure(video, settings.frameRate ?? 0, signal);
		} catch (e) {
			if (signal.aborted) return;
			stop();
			blocked = isBlocked(e);
			error =
				e instanceof ToolError
					? e.detail
					: (accessProblem(e, uiLabel('camera')) ??
						'Could not open the camera. Try again, or choose another one.');
		}
	}

	/** What arrives, not what was asked for: dim light alone can halve a camera's frame rate. */
	function measure(from: HTMLVideoElement, promised: number, signal: AbortSignal) {
		let times: number[] = [];
		const count = (now: number) => {
			if (signal.aborted) return;
			times.push(now);
			from.requestVideoFrameCallback(count);
		};
		if ('requestVideoFrameCallback' in from) from.requestVideoFrameCallback(count);
		const small = document.createElement('canvas');
		small.width = 32;
		small.height = 18;
		const g = small.getContext('2d', { willReadFrequently: true });
		const look = () => {
			fps = frameRate(times) || fps || Math.round(promised);
			times = times.slice(-60);
			if (!g || from.readyState < 2) return;
			g.drawImage(from, 0, 0, 32, 18);
			black = isBlack(g.getImageData(0, 0, 32, 18).data);
		};
		const timer = setInterval(look, 1000);
		signal.addEventListener('abort', () => clearInterval(timer), { once: true });
	}

	function sized() {
		width = video?.videoWidth ?? 0;
		height = video?.videoHeight ?? 0;
	}

	onDestroy(stop);
</script>

<svelte:window onpagehide={stop} />

<section class="card panel" aria-labelledby="camera-title">
	<h2 id="camera-title">{tr('Camera')}</h2>
	{#if phase === 'off'}
		<p class="hint">{tr('See yourself, and the real size and speed of the picture.')}</p>
	{/if}
	<video
		bind:this={video}
		class:mirrored
		hidden={phase !== 'on'}
		aria-label={tr('Live camera preview')}
		playsinline
		muted
		onloadedmetadata={sized}
		onresize={sized}
	></video>
	{#if phase === 'on'}
		<p role="status">
			{#if black}
				{tr('The picture is black. Open the lens cover or turn on a light.')}
			{:else if width}
				{tr('The camera works.')}
			{/if}
		</p>
		<Choice
			label={tr('Camera')}
			options={devices.of('videoinput')}
			bind:value={chosen}
			onchange={start}
		/>
		<dl>
			<div>
				<dt>{tr('Picture size now')}</dt>
				<dd class="mono">{width ? `${width} × ${height}` : '–'}</dd>
			</div>
			{#if most}
				<div>
					<dt>{tr('Largest this camera offers')}</dt>
					<dd class="mono">{most.width} × {most.height}</dd>
				</div>
			{/if}
			<div>
				<dt>{tr('Frames per second')}</dt>
				<dd class="mono">{fps || tr('Measuring…')}</dd>
			</div>
		</dl>
		<label class="check">
			<input type="checkbox" bind:checked={mirrored} />
			{tr('Mirror the preview')}
		</label>
		<div class="row">
			<Button icon="square" onclick={stop}>{tr('Turn off camera')}</Button>
		</div>
	{:else}
		<div class="row">
			<Button icon="video" variant="primary" disabled={phase === 'asking'} onclick={start}>
				{phase === 'asking' ? tr('Waiting for permission…') : tr('Test camera')}
			</Button>
			{#if phase === 'asking'}<Button onclick={stop}>{tr('Cancel')}</Button>{/if}
		</div>
	{/if}
	{#if error}<Problem message={error} {blocked} />{/if}
</section>

<style>
	video {
		width: 100%;
		max-height: 60vh;
		border-radius: var(--r-input);
		background: var(--tile);
	}
	video[hidden] {
		display: none;
	}
	.mirrored {
		transform: scaleX(-1);
	}
	dl {
		margin: 0;
	}
	dl div {
		display: flex;
		flex-wrap: wrap;
		justify-content: space-between;
		gap: var(--s-1) var(--s-3);
		padding: var(--s-2) 0;
		border-top: 1px solid var(--line);
	}
	dt {
		font-size: var(--fs-14);
		color: var(--muted);
	}
	dd {
		margin: 0;
	}
</style>
