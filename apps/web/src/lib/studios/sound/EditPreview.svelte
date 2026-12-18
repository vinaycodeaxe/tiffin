<script lang="ts">
	import { uiLabel } from '@tiffin/core';
	import { tr } from '#lib/i18n/messages.svelte.js';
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
		<span role="status">{trim ? tr('Finding pauses…') : tr('Rendering edits…')}</span>
		<Button onclick={() => job.clear(uiLabel('Cancelled. Your original is unchanged.'))}>
			{tr('Cancel preview')}
		</Button>
	</div>
{:else if preview}
	<div class="tile fields">
		<h3>{tr('Preview')}</h3>
		<p role="status">
			{tr('{value} s → {value2} s · {value3} · {rate} Hz · 16-bit WAV', {
				value: seconds(clip.frames),
				value2: seconds(preview.frames),
				value3: preview.channels === 1 ? tr('Mono') : tr('Stereo'),
				rate: clip.rate.toLocaleString('en')
			})}
		</p>
		{#if trim}
			<details>
				<summary>
					{tr(
						preview.cuts.length === 1
							? '{count} cut · {value2} s removed'
							: '{count} cuts · {value2} s removed',
						{
							count: preview.cuts.length,
							value2: seconds(clip.frames - preview.frames)
						}
					)}
				</summary>
				<p class="hint">
					{tr('Removed ranges in the original, after allowing for margins (first 50):')}
				</p>
				<ol>
					{#each preview.cuts.slice(0, 50) as cut (cut.start)}
						<li>
							{tr('{value}–{value2} s', { value: seconds(cut.start), value2: seconds(cut.end) })}
						</li>
					{/each}
				</ol>
			</details>
		{/if}
		{#if preview.clipped}
			<p role="alert">
				{tr('{clipped} samples clipped. Reduce the gain for a cleaner result.', {
					clipped: preview.clipped
				})}
			</p>
		{/if}
		<audio
			controls
			preload="metadata"
			aria-label={tr('WAV preview')}
			bind:this={player}
			onerror={() => (playbackError = true)}
		></audio>
		{#if playbackError}
			<p role="alert">
				{tr('This browser can’t preview the WAV. You can still save it and play it locally.')}
			</p>
		{/if}
		<p class="hint">
			{tr('The download is this preview, without source tags. Changing a setting clears it.')}
		</p>
		<div class="row">
			<PrivateDownload
				file={{ name: trim ? 'trimmed.wav' : 'edited.wav', type: 'audio/wav', blob: preview.wav }}
				label={tr('Download WAV')}
			/>
			<Button
				onclick={() => {
					job.clear();
					playbackError = false;
				}}
			>
				{tr('Discard preview')}
			</Button>
		</div>
	</div>
{:else}
	<div class="row">
		<Button variant="primary" onclick={() => job.run({ kind: 'render', clip, settings })}>
			{trim ? tr('Find pauses & preview') : tr('Build preview')}
		</Button>
		<Audition {clip} />
	</div>
	{#if job.error}<p role="alert">{tr(job.error)}</p>{/if}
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
