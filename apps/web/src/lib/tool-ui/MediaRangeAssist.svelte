<script lang="ts">
	import { formatTime, parseTime } from '@tiffin/tools/lib/media';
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

<section class="card assist" aria-label="Choose the part to keep">
	{#if failed}
		<p class="muted">
			This browser can’t preview “{file?.name}”, but you can still type the start and end times.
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
		{#if duration && Number.isFinite(duration)}
			<div class="bar" aria-hidden="true">
				<span class="sel" style:left={pct(start)} style:width={`calc(${pct(end)} - ${pct(start)})`}
				></span>
				<span class="head" style:left={pct(now)}></span>
			</div>
		{/if}
		<div class="row">
			<Button size="sm" variant="secondary" icon="arrow-right" onclick={() => mark('start')}>
				Start here
			</Button>
			<Button size="sm" variant="secondary" icon="square" onclick={() => mark('end')}>
				End here
			</Button>
			<Button size="sm" variant="ghost" icon="play" onclick={playSelection}>Play selection</Button>
			<span class="mono now" aria-live="off">{formatTime(now)}</span>
		</div>
		{#if duration && Number.isFinite(duration)}
			<p class="muted small" aria-live="polite">
				Keeping {formatTime(start)} – {formatTime(end)} ({formatTime(Math.max(0, end - start))} of {formatTime(
					duration
				)})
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
		margin-left: auto;
		font-size: var(--fs-14);
	}
	.small {
		font-size: var(--fs-12);
	}
</style>
