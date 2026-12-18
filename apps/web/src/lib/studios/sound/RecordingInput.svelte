<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { onMount, type Snippet } from 'svelte';
	import { uiLabel, type TFile } from '@tiffin/core';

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
		if (files.length !== 1) return clear(uiLabel('Choose just one recording at a time.'));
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
		title={report ? tr('Media input') : tr('Audio input')}
		{accept}
		paste
		multiple={false}
		onreject={clear}
		onfiles={(files: File[]) => open(files.map(picked))}
	>
		{#snippet children(choose)}
			<div class="row picker">
				<div class="prompt">
					<h2>{report ? tr('Drop or paste audio or video') : tr('Drop or paste a recording')}</h2>
					<p class="hint">
						{tr('{value} · Not saved to the shelf', {
							value: report
								? tr('Up to {mediaMB} MB and 32 streams', { mediaMB: limits.mediaMB })
								: tr('Up to {audioMB} MB · Mono or stereo', { audioMB: limits.audioMB })
						})}
					</p>
				</div>
				<Button variant="primary" icon="folder-open" onclick={choose}>
					{job.result ? tr('Replace') : tr('Choose')}
					{report ? tr('media') : tr('audio')}
				</Button>
				{#if puzzle}
					<Button icon="audio-lines" onclick={tryPuzzle}>
						{practice && job.result ? tr('Reset puzzle') : tr('Try a puzzle')}
					</Button>
				{/if}
				{#if job.busy}
					<Button onclick={() => clear(uiLabel('Cancelled. No recording kept.'))}>
						{tr('Cancel')}
					</Button>
				{:else if job.result || job.error}
					<Button icon="x" onclick={() => clear()}>{tr('Clear')}</Button>
				{/if}
			</div>
		{/snippet}
	</DropZone>
	{#if job.busy}
		<p role="status">{report ? tr('Reading streams…') : tr('Opening recording…')}</p>
	{:else if job.error}
		<p role="alert">{tr(job.error)}</p>
	{:else if job.result?.kind === 'report' && report}
		{@render report(job.result.report)}
	{:else if job.result?.kind === 'audio' && children}
		{@const clip = job.result.clip}
		<p role="status" class="hint">
			{tr('{value}{format} · {codec} · {value2} s · {value3} · {rate} Hz source', {
				value: practice ? tr('Practice recording ·') + ' ' : '',
				format: clip.format,
				codec: clip.codec,
				value2: (clip.frames / clip.rate).toFixed(3),
				value3: clip.planes.length === 1 ? tr('Mono') : tr('Stereo'),
				rate: clip.rate.toLocaleString('en')
			})}
		</p>
		{#key clip}{@render children(clip, practice)}{/key}
	{:else if !report}
		<p class="hint">
			{tr(
				'PCM WAV works best. Other formats depend on your browser. Primary audio stream, 8–96 kHz, up to 5 minutes and {value} million samples across channels on this device.',
				{ value: limits.samples / 1e6 }
			)}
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
