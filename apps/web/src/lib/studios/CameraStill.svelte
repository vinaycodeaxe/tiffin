<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { onDestroy } from 'svelte';
	import { ToolError, type TFile } from '@tiffin/core';
	import { canvasToBlob } from '@tiffin/tools/lib/pdfjs';
	import { checkFrame } from '@tiffin/tools/lib/video-edit';
	import { getDevice } from '#lib/engine/executor.js';
	import Button from '#lib/ui/Button.svelte';
	import PrivateDownload from './PrivateDownload.svelte';

	let player: HTMLVideoElement;
	let stream: MediaStream | undefined;
	let request = $state.raw<AbortController>();
	let ready = $state(false);
	let error = $state('');
	let still = $state.raw<TFile>();
	let url = $state('');

	function stop() {
		stream?.getTracks().forEach((track) => track.stop());
		stream = undefined;
		if (player) player.srcObject = null;
		ready = false;
	}

	function clear() {
		request?.abort();
		request = undefined;
		stop();
		if (url) URL.revokeObjectURL(url);
		url = error = '';
		still = undefined;
	}

	onDestroy(clear);

	async function open() {
		clear();
		const { signal } = (request = new AbortController());
		try {
			const camera = await navigator.mediaDevices.getUserMedia({
				video: { width: { ideal: 1280 }, height: { ideal: 720 } },
				audio: false
			});
			if (signal.aborted) {
				camera.getTracks().forEach((track) => track.stop());
				return;
			}
			stream = camera;
			const track = camera.getVideoTracks()[0];
			if (!track) throw new ToolError('This camera did not provide a picture.');
			track.addEventListener(
				'ended',
				() => {
					clear();
					error = 'The camera stopped. Open it again to take a photo.';
				},
				{ signal }
			);
			player.srcObject = camera;
			await player.play();
			if (!signal.aborted) ready = true;
		} catch (e) {
			if (signal.aborted) return;
			clear();
			error =
				e instanceof ToolError
					? e.message
					: 'Could not open the camera. Check permission and that no other app is using it.';
		}
	}

	async function take() {
		if (!ready || !request) return;
		const { signal } = request;
		const canvas = document.createElement('canvas');
		try {
			const width = player.videoWidth;
			const height = player.videoHeight;
			if (player.readyState < 2 || !width || !height)
				throw new ToolError('No camera picture is available. Try again.');
			checkFrame({ width, height }, getDevice());
			canvas.width = width;
			canvas.height = height;
			const context = canvas.getContext('2d');
			if (!context) throw new ToolError('This browser could not capture the photo.');
			context.drawImage(player, 0, 0);
			stop();
			const blob = await canvasToBlob(canvas, 'image/png');
			if (signal.aborted) return;
			url = URL.createObjectURL(blob);
			still = { blob, type: blob.type, name: 'camera-photo.png' };
			request?.abort();
			request = undefined;
		} catch (e) {
			if (signal.aborted) return;
			clear();
			error =
				e instanceof ToolError
					? e.message
					: 'Could not take the photo. Try opening the camera again.';
		} finally {
			canvas.width = canvas.height = 0;
		}
	}
</script>

<svelte:window onpagehide={clear} />

<section aria-label={tr('Still photo')}>
	<video
		bind:this={player}
		aria-label={tr('Live camera preview')}
		playsinline
		muted
		hidden={!request}
	></video>
	{#if still}
		<img src={url} alt={tr('Captured still')} />
		<div class="row">
			<PrivateDownload file={still} label={tr('Download photo')} />
			<Button onclick={clear} icon="x">{tr('Clear photo')}</Button>
		</div>
	{:else if request}
		<div class="row">
			<Button onclick={take} disabled={!ready} variant="primary" icon="camera">
				{tr('Take photo')}
			</Button>
			<Button onclick={clear}>{tr('Stop camera')}</Button>
		</div>
	{:else}
		<p class="muted">
			{tr('One PNG photo, no microphone. The camera stops after you take the photo.')}
		</p>
		<Button icon="camera" onclick={open}>{tr('Open camera')}</Button>
	{/if}
	{#if error}<p role="alert">{tr(error)}</p>{/if}
</section>

<style>
	section,
	.row {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--s-3);
	}
	img,
	video {
		width: 100%;
		object-fit: contain;
		max-height: 60vh;
		border-radius: var(--r-tile);
	}
	[role='alert'] {
		color: var(--danger);
	}
</style>
