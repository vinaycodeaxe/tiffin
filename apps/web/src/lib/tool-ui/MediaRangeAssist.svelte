<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { formatTime, parseTime } from '@tiffin/tools/lib/media-time';
	import type { AssistProps } from './assist';
	import { releaseMedia } from '#lib/files.js';
	import Button from '#lib/ui/Button.svelte';

	let { files, params, onparams, tool }: AssistProps = $props();

	const file = $derived(files[0]);
	const isVideo = $derived(!!file && file.type.startsWith('video/'));
	let url = $state<string | null>(null);
	let el: HTMLMediaElement | undefined = $state();
	let duration = $state(0);
	let now = $state(0);
	let failed = $state(false);
	let playingSelection = false;

	$effect(() => {
		const f = file;
		if (!f) return;
		const u = URL.createObjectURL(f.blob);
		url = u;
		failed = false;
		duration = 0;
		now = 0;
		return () => releaseMedia(el, u);
	});

	const time = (v: unknown): number | null => {
		try {
			return parseTime(typeof v === 'string' ? v : '');
		} catch {
			return null;
		}
	};
	// Video to GIF defaults to five seconds; trimming keeps everything to the end.
	const defaultLength = $derived(tool?.id === 'media.to-gif' ? 5 : Infinity);
	const start = $derived(Math.min(duration || Infinity, time(params.start) ?? 0));
	const end = $derived.by(() => {
		const e = time(params.end);
		const limit = duration || Infinity;
		return Math.min(limit, e ?? start + defaultLength);
	});
	const pct = (t: number) =>
		duration ? `${Math.min(100, Math.max(0, (t / duration) * 100))}%` : '0%';

	const frames = $derived(tool?.id === 'media.frames');

	function addMoment() {
		const list =
			typeof params.times === 'string' && params.times.trim() ? `${params.times.trim()}, ` : '';
		onparams({ ...params, mode: 'times', times: list + formatTime(now) });
	}

	function mark(which: 'start' | 'end') {
		onparams({ ...params, [which]: formatTime(now) });
	}

	function playSelection() {
		if (!el) return;
		el.currentTime = start;
		playingSelection = true;
		void el.play();
	}

	function ontime() {
		if (!el) return;
		now = el.currentTime;
		if (playingSelection && Number.isFinite(end) && now >= end) {
			el.pause();
			playingSelection = false;
		}
	}
</script>

<section
	class="card assist"
	aria-label={frames ? tr('Pick moments') : tr('Choose the part to keep')}
>
	{#if failed}
		<p class="muted">
			{tr('This browser can’t preview “{name}”, but you can still type the times.', {
				name: file?.name
			})}
		</p>
	{:else if url}
		{#if isVideo}
			<video
				bind:this={el}
				src={url}
				controls
				playsinline
				preload="metadata"
				onloadedmetadata={() => (duration = el?.duration ?? 0)}
				ontimeupdate={ontime}
				onpause={() => (playingSelection = false)}
				onerror={() => (failed = true)}
			>
				<track kind="captions" />
			</video>
		{:else}
			<audio
				bind:this={el}
				src={url}
				controls
				preload="metadata"
				onloadedmetadata={() => (duration = el?.duration ?? 0)}
				ontimeupdate={ontime}
				onpause={() => (playingSelection = false)}
				onerror={() => (failed = true)}
			></audio>
		{/if}
		{#if duration && Number.isFinite(duration) && !frames}
			<div class="bar" aria-hidden="true">
				<span class="sel" style:left={pct(start)} style:width={`calc(${pct(end)} - ${pct(start)})`}
				></span>
				<span class="head" style:left={pct(now)}></span>
			</div>
		{/if}
		<div class="row">
			{#if frames}
				<Button size="sm" variant="secondary" icon="plus" onclick={addMoment}>
					{tr('Add this moment')}
				</Button>
			{:else}
				<Button size="sm" variant="secondary" icon="arrow-right" onclick={() => mark('start')}>
					{tr('Start here')}
				</Button>
				<Button size="sm" variant="secondary" icon="square" onclick={() => mark('end')}>
					{tr('End here')}
				</Button>
				<Button size="sm" variant="ghost" icon="play" onclick={playSelection}>
					{tr('Play selection')}
				</Button>
			{/if}
			<span class="mono now" aria-live="off">{formatTime(now)}</span>
		</div>
		{#if duration && Number.isFinite(duration) && !frames}
			<p class="muted small" aria-live="polite">
				{tr('Keeping {start} – {end} ({max} of {duration})', {
					start: formatTime(start),
					end: formatTime(end),
					max: formatTime(Math.max(0, end - start)),
					duration: formatTime(duration)
				})}
			</p>
		{/if}
	{/if}
</section>

<style>
	.assist {
		display: grid;
		gap: var(--s-3);
	}
	video,
	audio {
		width: 100%;
		max-height: 50vh;
		border-radius: var(--r-tile);
		background: #000;
	}
	audio {
		background: none;
	}
	.bar {
		position: relative;
		height: 8px;
		border-radius: 4px;
		background: var(--tile);
		overflow: hidden;
	}
	.sel {
		position: absolute;
		top: 0;
		bottom: 0;
		background: var(--accent);
		opacity: 0.6;
	}
	.head {
		position: absolute;
		top: 0;
		bottom: 0;
		width: 2px;
		background: var(--text);
	}
	.row {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--s-2);
	}
	.now {
		margin-inline-start: auto;
		font-size: var(--fs-14);
	}
	.small {
		font-size: var(--fs-12);
	}
</style>
