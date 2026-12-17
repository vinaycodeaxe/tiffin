<script lang="ts">
	import { onMount, type Snippet } from 'svelte';
	import type { TFile } from '@tiffin/core';
	import type { Recording } from '@tiffin/tools/lib/sound';
	import type { MediaReport } from '@tiffin/tools/media/recording';
	import Button from '#lib/ui/Button.svelte';
	import DropZone from '#lib/ui/DropZone.svelte';
	import { picked } from '../file-selection.js';
	import Workspace from '../publishing/Workspace.svelte';
	import { limits, SoundJob, type Intake } from './job.svelte.js';

	let {
		takeFiles,
		accept,
		puzzle = false,
		onreset,
		children,
		report
	}: Intake & {
		puzzle?: boolean;
		onreset?: () => void;
		children?: Snippet<[clip: Recording, practice: boolean]>;
		report?: Snippet<[info: MediaReport]>;
	} = $props();
	const job = new SoundJob();
	let practice = $state(false);

	function clear(message = '') {
		practice = false;
		job.clear(message);
		onreset?.();
	}

	function open(files: TFile[]) {
		clear();
		if (files.length !== 1) return clear('Choose just one recording at a time.');
		const { blob } = files[0]!;
		job.run({ kind: report ? 'report' : 'open', blob: blob.slice(0, blob.size, blob.type) });
	}

	function tryPuzzle() {
		practice = true;
		job.run({ kind: 'practice' });
	}

	onMount(() => {
		const files = takeFiles();
		if (files.length) open(files);
	});
</script>

<svelte:window onpagehide={() => clear()} />
<Workspace>
	<DropZone
		title={report ? 'Media input' : 'Audio input'}
		{accept}
		paste
		multiple={false}
		onreject={clear}
		onfiles={(files: File[]) => open(files.map(picked))}
	>
		{#snippet children(choose)}
			<div class="row picker">
				<div class="prompt">
					<h2>{report ? 'Drop or paste audio or video' : 'Drop or paste a recording'}</h2>
					<p class="hint">
						{report
							? `Up to ${limits.mediaMB} MB and 32 streams`
							: `Up to ${limits.audioMB} MB · Mono or stereo`}
						· Not saved to the shelf
					</p>
				</div>
				<Button variant="primary" icon="folder-open" onclick={choose}>
					{job.result ? 'Replace' : 'Choose'}
					{report ? 'media' : 'audio'}
				</Button>
				{#if puzzle}
					<Button icon="audio-lines" onclick={tryPuzzle}>
						{practice && job.result ? 'Reset puzzle' : 'Try a puzzle'}
					</Button>
				{/if}
				{#if job.busy}
					<Button onclick={() => clear('Cancelled. No recording kept.')}>Cancel</Button>
				{:else if job.result || job.error}
					<Button icon="x" onclick={() => clear()}>Clear</Button>
				{/if}
			</div>
		{/snippet}
	</DropZone>
	{#if job.busy}
		<p role="status">{report ? 'Reading streams…' : 'Opening recording…'}</p>
	{:else if job.error}
		<p role="alert">{job.error}</p>
	{:else if job.result?.kind === 'report' && report}
		{@render report(job.result.report)}
	{:else if job.result?.kind === 'audio' && children}
		{@const clip = job.result.clip}
		<p role="status" class="hint">
			{practice ? 'Practice recording · ' : ''}{clip.format} · {clip.codec} ·
			{(clip.frames / clip.rate).toFixed(3)} s · {clip.planes.length === 1 ? 'Mono' : 'Stereo'} ·
			{clip.rate.toLocaleString('en')} Hz source
		</p>
		{#key clip}{@render children(clip, practice)}{/key}
	{:else if !report}
		<p class="hint">
			PCM WAV works best. Other formats depend on your browser. Primary audio stream, 8–96 kHz, up
			to 5 minutes and {limits.samples / 1e6} million samples across channels on this device.
		</p>
	{/if}
</Workspace>

<style>
	.picker {
		padding: var(--s-4);
	}
	.prompt {
		flex: 1 1 230px;
	}
</style>
