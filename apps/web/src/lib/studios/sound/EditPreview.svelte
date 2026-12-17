<script lang="ts">
	import type { EditSettings, Recording, TrimSettings } from '@tiffin/tools/lib/sound';
	import { releaseMedia } from '#lib/files.js';
	import Button from '#lib/ui/Button.svelte';
	import PrivateDownload from '../PrivateDownload.svelte';
	import Audition from './Audition.svelte';
	import { SoundJob } from './job.svelte.js';

	let { clip, settings }: { clip: Recording; settings: EditSettings | TrimSettings } = $props();
	const job = new SoundJob();
	const preview = $derived(job.result?.kind === 'preview' ? job.result : undefined);
	const trim = $derived(settings.kind === 'trim');
	let player = $state<HTMLAudioElement>();
	let playbackError = $state(false);
	const seconds = (frames: number) => (frames / clip.rate).toFixed(3);

	$effect(() => {
		if (!player || !preview) return;
		const audio = player;
		const url = URL.createObjectURL(preview.wav);
		audio.src = url;
		return () => releaseMedia(audio, url);
	});
</script>

{#if job.busy}
	<div class="row">
		<span role="status">{trim ? 'Finding pauses…' : 'Rendering edits…'}</span>
		<Button onclick={() => job.clear('Cancelled. Your original is unchanged.')}>
			Cancel preview
		</Button>
	</div>
{:else if preview}
	<div class="tile fields">
		<h3>Preview</h3>
		<p role="status">
			{seconds(clip.frames)} s → {seconds(preview.frames)} s ·
			{preview.channels === 1 ? 'Mono' : 'Stereo'} · {clip.rate.toLocaleString('en')} Hz · 16-bit WAV
		</p>
		{#if trim}
			<details>
				<summary>
					{preview.cuts.length} cut{preview.cuts.length === 1 ? '' : 's'} · {seconds(
						clip.frames - preview.frames
					)} s removed
				</summary>
				<p class="hint">Removed ranges in the original, after allowing for margins (first 50):</p>
				<ol>
					{#each preview.cuts.slice(0, 50) as cut (cut.start)}
						<li>{seconds(cut.start)}–{seconds(cut.end)} s</li>
					{/each}
				</ol>
			</details>
		{/if}
		{#if preview.clipped}
			<p role="alert">{preview.clipped} samples clipped. Reduce the gain for a cleaner result.</p>
		{/if}
		<audio
			controls
			preload="metadata"
			aria-label="WAV preview"
			bind:this={player}
			onerror={() => (playbackError = true)}
		></audio>
		{#if playbackError}
			<p role="alert">
				This browser can’t preview the WAV. You can still save it and play it locally.
			</p>
		{/if}
		<p class="hint">
			The download is this preview, without source tags. Changing a setting clears it.
		</p>
		<div class="row">
			<PrivateDownload
				file={{ name: trim ? 'trimmed.wav' : 'edited.wav', type: 'audio/wav', blob: preview.wav }}
				label="Download WAV"
			/>
			<Button
				onclick={() => {
					job.clear();
					playbackError = false;
				}}
			>
				Discard preview
			</Button>
		</div>
	</div>
{:else}
	<div class="row">
		<Button variant="primary" onclick={() => job.run({ kind: 'render', clip, settings })}>
			{trim ? 'Find pauses & preview' : 'Build preview'}
		</Button>
		<Audition {clip} />
	</div>
	{#if job.error}<p role="alert">{job.error}</p>{/if}
{/if}

<style>
	audio {
		width: 100%;
		min-width: 0;
	}
	summary {
		cursor: pointer;
		padding-block: var(--s-2);
	}
</style>
