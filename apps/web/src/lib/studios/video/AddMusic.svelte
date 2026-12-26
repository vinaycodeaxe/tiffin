<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { onMount, tick } from 'svelte';
	import { phrase, uiLabel, type TFile, type ToolMeta, type UiMessage } from '@tiffin/core';
	import { formatTime } from '@tiffin/tools/lib/media-time';
	import {
		audibleMusic,
		copyLimitMB,
		MAX_FADE,
		MUSIC_DEFAULTS,
		type MediaFacts,
		type MusicReport,
		type MusicSettings
	} from '@tiffin/tools/lib/music-settings';
	import { getDevice } from '#lib/engine/executor.js';
	import { focusFile } from '#lib/focus.js';
	import Button from '#lib/ui/Button.svelte';
	import Segmented from '#lib/ui/Segmented.svelte';
	import Workspace from '../publishing/Workspace.svelte';
	import Clip from './Clip.svelte';
	import Finished from './Finished.svelte';
	import { MediaJob } from './job.svelte.js';
	import Progress from './Progress.svelte';
	import TimeField from './TimeField.svelte';

	let { tool, takeFiles }: { tool: ToolMeta; takeFiles: () => TFile[] } = $props();

	type Part = { file: TFile; facts: MediaFacts };
	// svelte-ignore state_referenced_locally (a studio belongs to one tool)
	const job = new MediaJob(tool);
	const limit = copyLimitMB(getDevice());
	let video = $state.raw<Part>();
	let music = $state.raw<Part>();
	let settings = $state<MusicSettings>({ ...MUSIC_DEFAULTS });
	/** Untouched, the music is quiet under speech and at its own level when it stands alone. */
	let volume = $state<number>();
	let result = $state.raw<{ file: TFile; copied: boolean }>();
	let problems = $state<{ video: UiMessage; music: UiMessage }>({ video: '', music: '' });
	let film = $state<HTMLMediaElement>();
	let song = $state<HTMLMediaElement>();
	let make = $state<HTMLElement>();
	let making = $state(false);

	const talks = $derived(!!video?.facts.sound && video.facts.playable);
	const keeps = $derived(talks && settings.mode === 'mix');
	const loudness = $derived(volume ?? (keeps ? MUSIC_DEFAULTS.music : 100));
	const heard = $derived(
		video && music ? audibleMusic(settings, video.facts.seconds, music.facts.seconds) : 0
	);
	const fades = $derived(
		[settings.fadeIn, settings.fadeOut].every(
			(n) => typeof n === 'number' && n >= 0 && n <= MAX_FADE
		)
	);

	/** Files are checked one after another, so the second can be chosen before the first is ready. */
	let line = Promise.resolve();
	function queue(work: () => Promise<void>) {
		line = line.then(work);
	}

	async function inspect(slot: keyof typeof problems, file: TFile) {
		problems[slot] = '';
		if (file.blob.size > limit * 1e6) {
			problems[slot] = phrase('Use files up to {limit} MB on this device.', { limit });
			return;
		}
		const out = await job.run([file], { action: 'inspect' }, uiLabel('Checking the file…'));
		problems[slot] = job.error;
		job.error = '';
		return out && (JSON.parse(await out[0]!.blob.text()) as MediaFacts);
	}

	async function openVideo(file: TFile) {
		const facts = await inspect('video', file);
		if (!facts) return;
		if (facts.picture) {
			video = { file, facts };
			settings.at = 0;
			// A sound file dropped on the wrong side is still the music.
		} else if (facts.sound && !music) useMusic(file, facts);
		else problems.video = phrase('“{name}” has no video.', { name: file.name });
	}

	function useMusic(file: TFile, facts: MediaFacts) {
		if (!facts.sound) problems.music = phrase('“{name}” has no sound.', { name: file.name });
		else if (!facts.playable)
			problems.music = phrase(
				'This browser can’t read the sound in “{name}”. Convert it to MP3 or WAV first.',
				{ name: file.name }
			);
		else {
			music = { file, facts };
			settings.from = 0;
		}
	}

	async function openMusic(file: TFile) {
		const facts = await inspect('music', file);
		if (facts) useMusic(file, facts);
	}

	async function open(files: TFile[]) {
		const picture = files.find((f) => f.type.startsWith('video/'));
		if (picture) await openVideo(picture);
		const sound = files.find((f) => f !== picture);
		if (sound) await openMusic(sound);
	}

	async function sample() {
		const files = await job.run([], { action: 'sample' }, uiLabel('Making the sample…'));
		if (files) await open(files);
		void focusFile({ preventScroll: true });
	}

	async function run() {
		if (!video || !music) return;
		film?.pause();
		song?.pause();
		making = true;
		const mode = keeps ? 'mix' : 'replace';
		const [file, report] =
			(await job.run(
				[video.file, music.file],
				{ settings: { ...$state.snapshot(settings), mode, music: loudness } },
				uiLabel('Starting…')
			)) ?? [];
		making = false;
		if (!file || !report) return;
		const { copied } = JSON.parse(await report.blob.text()) as MusicReport;
		result = { file, copied };
	}

	async function back() {
		result = undefined;
		await tick();
		make?.querySelector('button')?.focus();
	}

	function clear() {
		job.stop();
		video = music = result = undefined;
		problems = { video: '', music: '' };
		job.error = '';
		settings = { ...MUSIC_DEFAULTS };
		volume = undefined;
		void focusFile();
	}

	onMount(() => {
		const files = takeFiles();
		if (files.length) queue(() => open(files));
	});
</script>

<Workspace>
	{#if result}
		<Finished
			file={result.file}
			facts={video ? formatTime(video.facts.seconds) : ''}
			size={video?.facts.picture}
			onback={back}
		>
			<p class="hint">
				{result.copied
					? tr('The picture was not re-encoded. Only the sound is new.')
					: tr('This file type needed the picture re-encoded as well as the sound.')}
			</p>
		</Finished>
	{:else}
		{#if typeof AudioEncoder === 'undefined'}
			<p class="tile" role="note">
				{tr(
					'This browser can’t make sound for videos. Use a recent Chrome or Edge, or Safari 26 or later.'
				)}
			</p>
		{/if}
		<div class="pair">
			<Clip
				first
				kind="video"
				title={video ? tr('Video') : tr('Add a video')}
				choose={tr('Choose video')}
				replace={tr('Replace video')}
				hint={tr('MP4, MOV, WebM or MKV up to {limit} MB', { limit })}
				file={video?.file}
				facts={video
					? tr('{length} · {sound}', {
							length: formatTime(video.facts.seconds),
							sound: video.facts.sound ? tr('With sound') : tr('No sound')
						})
					: ''}
				accept={['video/*']}
				error={problems.video}
				disabled={making}
				bind:player={film}
				onfile={(file: TFile) => queue(() => openVideo(file))}
			>
				{#snippet tools()}
					{#if music}
						<div class="row">
							<Button
								icon="arrow-down"
								disabled={job.busy}
								onclick={() => {
									if (film && video)
										settings.at = Math.min(
											film.currentTime,
											Math.max(0, video.facts.seconds - 0.1)
										);
								}}
							>
								{tr('Bring the music in at this moment')}
							</Button>
						</div>
					{/if}
				{/snippet}
			</Clip>
			<Clip
				first
				main={!!video}
				kind="audio"
				title={tr('Music or voice')}
				choose={tr('Choose music')}
				replace={tr('Replace music')}
				hint={tr('Any sound file, or a video to use its sound')}
				file={music?.file}
				facts={music ? formatTime(music.facts.seconds) : ''}
				accept={['audio/*', 'video/*']}
				error={problems.music}
				disabled={making}
				bind:player={song}
				onfile={(file: TFile) => queue(() => openMusic(file))}
			>
				{#snippet tools()}
					<div class="row">
						<Button
							icon="arrow-down"
							disabled={job.busy}
							onclick={() => {
								if (song && music)
									settings.from = Math.min(
										song.currentTime,
										Math.max(0, music.facts.seconds - 0.1)
									);
							}}
						>
							{tr('Start the music from this moment')}
						</Button>
					</div>
				{/snippet}
			</Clip>
		</div>
		{#if !video && !music && !job.busy}
			<div class="row">
				<Button icon="play" onclick={() => queue(sample)}>{tr('Try a sample')}</Button>
				<span class="hint">{tr('A short video and an original tune')}</span>
			</div>
		{/if}
		{#if video && music}
			<section class="card panel" aria-label={tr('Sound settings')}>
				<h2>{tr('Sound settings')}</h2>
				<fieldset class="fields" disabled={job.busy}>
					{#if talks}
						<div>
							<Segmented
								label={tr('The video’s own sound')}
								options={[
									{ value: 'mix', label: 'Keep the video’s sound' },
									{ value: 'replace', label: 'Music only' }
								]}
								bind:value={settings.mode}
							/>
						</div>
					{:else}
						<p class="hint">
							{video.facts.sound
								? tr('This browser can’t read the video’s own sound, so the music replaces it.')
								: tr('The video has no sound of its own.')}
						</p>
					{/if}
					<div class="pair">
						<label>
							{tr('Music volume: {volume}%', { volume: loudness })}
							<input
								type="range"
								min="0"
								max="200"
								step="5"
								bind:value={() => loudness, (value) => (volume = value)}
								aria-valuetext="{loudness}%"
							/>
						</label>
						{#if keeps}
							<label>
								{tr('Video volume: {volume}%', { volume: settings.original })}
								<input
									type="range"
									min="0"
									max="200"
									step="5"
									bind:value={settings.original}
									aria-valuetext="{settings.original}%"
								/>
							</label>
						{/if}
					</div>
					<div class="times">
						<TimeField
							label={tr('Start the music from')}
							live
							value={settings.from}
							max={Math.max(0, music.facts.seconds - 0.1)}
							onset={(time: number) => (settings.from = time)}
						/>
						<TimeField
							label={tr('Bring it in at')}
							live
							value={settings.at}
							max={Math.max(0, video.facts.seconds - 0.1)}
							onset={(time: number) => (settings.at = time)}
						/>
						<label>
							{tr('Fade in (seconds)')}
							<input
								class="input"
								type="number"
								min="0"
								max={MAX_FADE}
								step="0.5"
								bind:value={settings.fadeIn}
							/>
						</label>
						<label>
							{tr('Fade out (seconds)')}
							<input
								class="input"
								type="number"
								min="0"
								max={MAX_FADE}
								step="0.5"
								bind:value={settings.fadeOut}
							/>
						</label>
					</div>
					{#if !fades}
						<p role="alert">
							{tr('Choose fades from 0 to {seconds} seconds.', { seconds: MAX_FADE })}
						</p>
					{/if}
					<label class="check">
						<input type="checkbox" bind:checked={settings.loop} />
						<span>{tr('Repeat the music until the video ends')}</span>
					</label>
				</fieldset>
				<p class="tile" aria-live="polite">
					{tr('Music plays from {start} to {end} of {length}.', {
						start: formatTime(settings.at),
						end: formatTime(settings.at + heard),
						length: formatTime(video.facts.seconds)
					})}
					{#if settings.at + heard < video.facts.seconds - 0.5}
						{keeps
							? tr('After that you hear only the video.')
							: tr('The rest of the video is silent.')}
					{/if}
				</p>
				<p class="hint">
					{tr(
						'Use music you have the right to use. Adding a song here doesn’t give you permission to publish it.'
					)}
				</p>
				{#if !job.busy}
					<div class="row" bind:this={make}>
						<Button variant="primary" icon="disc-3" disabled={!fades} onclick={run}>
							{tr('Make video')}
						</Button>
						<Button icon="x" variant="ghost" onclick={clear}>{tr('Start over')}</Button>
					</div>
				{/if}
			</section>
		{/if}
		<Progress {job} label={tr('Video progress')} focus={making} oncancel={back} />
	{/if}
</Workspace>

<style>
	/* The words wrap beside the box, not under it. */
	.check span {
		flex: 1 1 10rem;
		min-width: 0;
	}
	.times {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(min(100%, 9rem), 1fr));
		gap: var(--s-4);
		align-items: start;
	}
	fieldset {
		border: 0;
		margin: 0;
		padding: 0;
	}
</style>
