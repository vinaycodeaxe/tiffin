<script lang="ts">
	import { onMount } from 'svelte';
	import { formatBytes, ToolError, type TFile, type ToolMeta } from '@tiffin/core';
	import {
		outputSize,
		videoLimits,
		type ClipInfo,
		type VideoEdit
	} from '@tiffin/tools/lib/video-edit';
	import { executor, getDevice } from '#lib/engine/executor.js';
	import { fileError, releaseMedia } from '#lib/files.js';
	import Button from '#lib/ui/Button.svelte';
	import DropZone from '#lib/ui/DropZone.svelte';
	import { studioDownloads } from './downloads';
	import { picked } from './file-selection';
	import Workspace from './publishing/Workspace.svelte';
	import VideoEditor from './VideoEditor.svelte';

	let {
		tool,
		mode,
		takeFiles
	}: {
		tool: ToolMeta;
		mode: VideoEdit['mode'];
		takeFiles: () => TFile[];
	} = $props();
	const limits = videoLimits(getDevice());
	const downloads = studioDownloads();
	let source = $state.raw<{ file: TFile; info: ClipInfo }>();
	let job = $state.raw<AbortController>();
	let progress = $state(0);
	let status = $state('');
	let error = $state('');
	let result = $state.raw<{
		file: TFile;
		url: string;
		width: number;
		height: number;
		duration: number;
	}>();
	let review = $state<HTMLVideoElement>();
	let ready = $state(false);
	let reviewed = $state(false);
	let timeout: ReturnType<typeof setTimeout> | undefined;

	onMount(() => {
		const files = takeFiles();
		if (files.length) void open(files);
		return clear;
	});

	function discard() {
		clearTimeout(timeout);
		downloads.reset();
		releaseMedia(review, result?.url);
		result = undefined;
		reviewed = ready = false;
		status = error = '';
	}

	function cancel() {
		job?.abort();
		job = undefined;
		clearTimeout(timeout);
		status = 'Cancelled. Nothing was saved.';
	}

	function clear() {
		cancel();
		discard();
		source = undefined;
	}

	function reject(message: string) {
		clear();
		error = message;
	}

	function reviewFailed() {
		discard();
		error = 'This browser couldn’t reopen the new clip for review. No download is available.';
	}

	function save() {
		if (!result || !ready || (mode === 'redact' && !reviewed)) return;
		try {
			downloads.save(result.file);
			error = '';
		} catch {
			error = 'Could not start the download. Check your browser’s download settings.';
		}
	}

	function loaded(player: HTMLVideoElement) {
		if (!result || player !== review) return;
		if (
			player.videoWidth !== result.width ||
			player.videoHeight !== result.height ||
			!(Math.abs(player.duration - result.duration) <= 0.1)
		) {
			reviewFailed();
			return;
		}
		clearTimeout(timeout);
		ready = true;
	}

	async function run(file: TFile, edit?: VideoEdit) {
		if (job) return;
		discard();
		const controller = new AbortController();
		job = controller;
		const { signal } = controller;
		function update(fraction: number, message?: string) {
			if (signal.aborted) return;
			progress = fraction;
			if (message) status = message;
			clearTimeout(timeout);
			timeout = setTimeout(() => {
				cancel();
				status = '';
				error =
					'The video stopped responding. Nothing was saved. Try a shorter clip or another browser.';
			}, 60_000);
		}
		update(0, edit ? 'Starting export…' : 'Checking the video and sound…');
		try {
			const files = await executor.run(
				tool,
				[file],
				edit ? { action: 'export', edit: $state.snapshot(edit) } : { action: 'inspect' },
				{ signal, onProgress: update, onLog: () => {} }
			);
			if (signal.aborted) return;
			const out = files[0];
			if (files.length !== 1 || !out?.blob.size)
				throw new ToolError('No usable result was returned.');
			if (!edit) {
				if (out.type !== 'application/json') throw new ToolError('Could not check this clip.');
				const info = JSON.parse(await out.blob.text()) as ClipInfo;
				if (signal.aborted) return;
				source = { file, info };
			} else {
				if (!source || !tool.produces.includes(out.type) || out.blob.type !== out.type)
					throw new ToolError('No verified video was returned.');
				result = {
					file: out,
					url: URL.createObjectURL(out.blob),
					...outputSize(source.info, edit),
					duration: source.info.duration / (edit.mode === 'speed' ? edit.rate : 1)
				};
			}
		} catch (e) {
			if (!signal.aborted) error = fileError(e);
		} finally {
			if (job === controller) {
				job = undefined;
				status = '';
				clearTimeout(timeout);
				if (result) timeout = setTimeout(reviewFailed, 30_000);
			}
		}
	}

	async function open(files: TFile[]) {
		clear();
		if (files.length !== 1) return reject('Choose one video at a time.');
		await run(files[0]!);
	}
</script>

<svelte:window onpagehide={clear} />

<Workspace>
	<DropZone
		accept={tool.accepts}
		multiple={false}
		paste
		title="Local video"
		onchoose={() => {
			if (result) discard();
		}}
		onfiles={(files: File[]) => void open(files.map(picked))}
		onreject={reject}
	>
		{#snippet children(choose)}
			<div class="row pick">
				<Button icon="folder-open" disabled={!!job} onclick={choose}>
					{source ? 'Replace video' : 'Choose video'}
				</Button>
				<span class="hint">
					{#if source}
						Original: {source.file.name} · {source.info.width} × {source.info.height} px · {source
							.info.duration} s · {source.info.audio ? 'With sound' : 'No sound'}
					{:else}
						Drop or paste one MP4, MOV or WebM. Nothing is recorded or uploaded.
					{/if}
				</span>
				{#if source || error}
					<Button icon="x" variant="ghost" onclick={clear}>Clear video</Button>
				{/if}
			</div>
		{/snippet}
	</DropZone>
	<p class="hint">
		Up to {limits.mb} MB, {limits.seconds} seconds and {(limits.pixels / 1e6).toFixed(2)} megapixels here.
		One video track and at most one mono or stereo soundtrack. Clearing, replacing or leaving discards
		your work. Your original stays unchanged.
	</p>
	{#if status}<p role="status">{status}</p>{/if}
	{#if error}<p role="alert">{error}</p>{/if}
	{#if source}
		{#key source}
			<VideoEditor
				{mode}
				file={source.file}
				clip={source.info}
				editing={!job && !result}
				onerror={reject}
				onexport={(edit: VideoEdit) => source && void run(source.file, edit)}
			/>
		{/key}
	{/if}
	{#if job}
		<div class="row">
			<progress max="1" value={progress} aria-label="Video progress"></progress>
			<Button icon="x" onclick={cancel}>{source ? 'Cancel export' : 'Cancel'}</Button>
		</div>
	{:else if result}
		<section class="card panel" aria-label="Review output">
			<h2>Review the exported video</h2>
			<p class="hint">
				New file: {result.file.name} · {formatBytes(result.file.blob.size)} · {result.width} × {result.height}
				px · {result.duration.toFixed(3)} s. This player uses the new file, not the original or an overlay.
			</p>
			<video
				bind:this={review}
				aria-label="Exported video"
				src={result.url}
				controls
				controlslist="nodownload"
				playsinline
				preload="auto"
				onloadeddata={(e) => loaded(e.currentTarget)}
				onerror={reviewFailed}
			>
				<track kind="captions" />
			</video>
			{#if !ready}<p role="status">Opening the new file…</p>{/if}
			{#if mode === 'redact'}
				<p>
					Watch the whole clip{source?.info.audio ? ' with sound on' : ''}. Check the edges and
					times of each cover. Anything you didn’t mark, including moving details and other sounds,
					may still be present.
				</p>
				<label class="check">
					<input type="checkbox" disabled={!ready} bind:checked={reviewed} />
					I reviewed the exported video{source?.info.audio ? ' and its sound' : ''}
				</label>
			{/if}
			<div class="row">
				<Button
					icon="download"
					variant="primary"
					disabled={!ready || (mode === 'redact' && !reviewed)}
					onclick={save}
				>
					Download video
				</Button>
				<Button icon="pencil" onclick={discard}>Edit again</Button>
			</div>
		</section>
	{/if}
</Workspace>

<style>
	.pick {
		padding: var(--s-3);
	}
	.pick span,
	progress {
		flex: 1 1 10rem;
		min-width: 0;
	}
	video {
		width: 100%;
		max-height: 58vh;
		background: #000;
		border-radius: var(--r-input);
	}
</style>
