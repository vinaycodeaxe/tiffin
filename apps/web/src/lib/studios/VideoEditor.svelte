<script lang="ts">
	import { untrack } from 'svelte';
	import type { TFile } from '@tiffin/core';
	import { ASPECTS, aspectRatio, cropRect, fitAspect, type Box } from '@tiffin/tools/lib/crop';
	import {
		COVER_PAD,
		MAX_RANGES,
		MUTE_PAD,
		checkEdit,
		coversFrame,
		frameAt,
		outputSize,
		padded,
		toMillis,
		type ClipInfo,
		type Cover,
		type Span,
		type VideoBox,
		type VideoEdit
	} from '@tiffin/tools/lib/video-edit';
	import { getDevice } from '#lib/engine/executor.js';
	import { fileError, releaseMedia } from '#lib/files.js';
	import Button from '#lib/ui/Button.svelte';

	let {
		mode,
		file,
		clip,
		editing,
		onerror,
		onexport
	}: {
		mode: VideoEdit['mode'];
		file: TFile;
		clip: ClipInfo;
		editing: boolean;
		onerror: (message: string) => void;
		onexport: (edit: VideoEdit) => void;
	} = $props();

	let player = $state<HTMLVideoElement>();
	let ready = $state(false);
	let paused = $state(true);
	let now = $state(0);
	let original = $state(false);
	let listen = $state(true);
	let covers = $state<Cover[]>([]);
	let selected = $state(0);
	let mutes = $state<Span[]>([]);
	let aspect = $state('free');
	let crop = $state<VideoBox>(
		untrack(() => ({ left: 0, top: 0, width: clip.width, height: clip.height }))
	);
	let width = $state<number>();
	let rate = $state(1.5);
	const frame = $derived(frameAt(clip.times, now));
	const time = $derived(Math.min(clip.duration, toMillis(now)));
	const muted = $derived(
		!original && mutes.some((s) => now >= s.start - MUTE_PAD && now < s.end + MUTE_PAD)
	);
	const edit = $derived<VideoEdit>(
		mode === 'redact'
			? { mode, covers, mutes }
			: mode === 'speed'
				? { mode, rate }
				: { mode, crop, width: width ?? crop.width + (crop.width % 2) }
	);
	const issue = $derived.by(() => {
		try {
			checkEdit(edit, clip, getDevice());
			return '';
		} catch (err) {
			return fileError(err);
		}
	});
	const size = $derived(outputSize(clip, edit));
	const playback = $derived(mode === 'speed' && !original && !issue ? rate : 1);

	// The original player only exists while editing. The review step creates its own, separate player.
	$effect(() => {
		const el = player;
		if (!el) return;
		const url = URL.createObjectURL(file.blob.slice(0, file.blob.size, clip.type));
		el.src = url;
		const timer = setTimeout(() => {
			if (!ready) onerror('This video didn’t load for preview. Try another file or browser.');
		}, 30_000);
		return () => {
			clearTimeout(timer);
			releaseMedia(el, url);
			ready = false;
			paused = true;
			original = false;
			now = 0;
		};
	});

	$effect(() => {
		if (!player || !ready) return;
		player.preservesPitch = false;
		player.playbackRate = playback;
	});

	function loaded(el: HTMLVideoElement) {
		if (
			el.videoWidth !== clip.width ||
			el.videoHeight !== clip.height ||
			!(Math.abs(el.duration - clip.duration) <= 0.1)
		) {
			onerror(
				'The original preview and decoded picture or timing don’t match. Choose another clip.'
			);
			return;
		}
		ready = true;
	}

	async function play() {
		const el = player;
		if (!el) return;
		if (!el.paused) return el.pause();
		if (el.currentTime >= clip.duration) el.currentTime = 0;
		try {
			await el.play();
		} catch (err) {
			if (err instanceof DOMException && err.name === 'AbortError' && el.paused) return;
			if (player === el && editing)
				onerror('Could not play this video. Try another clip or browser.');
		}
	}

	function seek(at: number) {
		if (!Number.isFinite(at)) return;
		player?.pause();
		now = Math.max(0, Math.min(at, clip.duration));
	}

	function step(index: number) {
		// Seek inside the frame rather than exactly on a rounded container timestamp.
		seek((clip.times[index]! + (clip.times[index + 1] ?? clip.duration)) / 2);
	}

	function addCover(box: VideoBox) {
		covers.push({ box, start: 0, end: clip.duration });
		selected = covers.length - 1;
		original = false;
	}

	function setAspect(value: string) {
		aspect = value;
		const rect = cropRect(clip.width, clip.height, aspect, '');
		crop = { left: rect.x, top: rect.y, width: rect.w, height: rect.h };
		original = false;
	}

	function setSide(box: VideoBox, side: 'width' | 'height', value: number) {
		box[side] = value;
		const ratio = aspectRatio(aspect, clip.width, clip.height);
		if (ratio && Number.isFinite(value)) {
			if (side === 'width') box.height = Math.round(value / ratio);
			else box.width = Math.round(value * ratio);
		}
	}

	const style = (b: VideoBox) =>
		`left:${(100 * b.left) / clip.width}%;top:${(100 * b.top) / clip.height}%;width:${(100 * b.width) / clip.width}%;height:${(100 * b.height) / clip.height}%`;
	let origin: [number, number] | undefined;
	let draft = $state<VideoBox>();
	function point(e: PointerEvent): [number, number] {
		const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
		return [
			Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)),
			Math.max(0, Math.min(1, (e.clientY - r.top) / r.height))
		];
	}
	function start(e: PointerEvent) {
		if (!ready || e.button !== 0 || !e.isPrimary || covers.length >= MAX_RANGES) return;
		player?.pause();
		(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
		origin = point(e);
	}
	function move(e: PointerEvent) {
		if (!origin || !e.isPrimary) return;
		const [x, y] = point(e);
		const raw: Box = [
			Math.min(x, origin[0]),
			Math.min(y, origin[1]),
			Math.abs(x - origin[0]),
			Math.abs(y - origin[1])
		];
		if (raw[2] * clip.width < 1 || raw[3] * clip.height < 1) {
			draft = undefined;
			return;
		}
		const [l, t, w, h] =
			mode === 'reframe'
				? fitAspect(raw, clip.width, clip.height, aspectRatio(aspect, clip.width, clip.height))
				: raw;
		const left = Math.floor(l * clip.width);
		const top = Math.floor(t * clip.height);
		draft = {
			left,
			top,
			width: Math.min(clip.width, Math.ceil((l + w) * clip.width)) - left,
			height: Math.min(clip.height, Math.ceil((t + h) * clip.height)) - top
		};
	}
	function finish(e: PointerEvent) {
		if (!e.isPrimary) return;
		if (e.type === 'pointerup' && draft) {
			if (mode === 'redact') addCover(draft);
			else crop = draft;
		}
		draft = origin = undefined;
	}
</script>

{#snippet position(box: VideoBox)}
	<div class="numbers">
		<label>
			Left (px)<input
				class="input"
				type="number"
				min="0"
				max={clip.width - 1}
				bind:value={box.left}
			/>
		</label>
		<label>
			Top (px)<input
				class="input"
				type="number"
				min="0"
				max={clip.height - 1}
				bind:value={box.top}
			/>
		</label>
		{#each ['width', 'height'] as side (side)}
			{@const key = side === 'width' ? 'width' : 'height'}
			<label>
				{key === 'width' ? 'Width' : 'Height'} (px)
				<input
					class="input"
					type="number"
					min="1"
					max={clip[key]}
					value={Number.isFinite(box[key]) ? box[key] : ''}
					oninput={(e) => setSide(box, key, e.currentTarget.valueAsNumber)}
				/>
			</label>
		{/each}
	</div>
{/snippet}

{#snippet interval(span: Span, label: string)}
	<div class="numbers">
		<label>
			{label} start (s)<input
				class="input"
				type="number"
				min="0"
				max={clip.duration}
				step="0.001"
				bind:value={span.start}
			/>
		</label>
		<label>
			{label} end (s)<input
				class="input"
				type="number"
				min="0"
				max={clip.duration}
				step="0.001"
				bind:value={span.end}
			/>
		</label>
		<Button
			size="sm"
			onclick={() => (span.start = Math.floor(Math.min(now, clip.duration) * 1000) / 1000)}
		>
			Start here
		</Button>
		<Button
			size="sm"
			onclick={() => (span.end = Math.min(clip.duration, Math.ceil(now * 1000) / 1000))}
		>
			End here
		</Button>
	</div>
{/snippet}

{#if editing}
	<div class="split">
		<section class="card panel" aria-label="Original video">
			<div class="row between">
				<h2>{original ? 'Original video' : 'Edit preview'}</h2>
				<label class="check"><input type="checkbox" bind:checked={original} /> Show original</label>
			</div>
			<div class="stage">
				<div
					class="picture"
					style:width="min(100%, {(56 * clip.width) / clip.height}vh)"
					style:aspect-ratio="{clip.width}/{clip.height}"
				>
					<video
						bind:this={player}
						bind:currentTime={now}
						bind:paused
						aria-label="Original clip"
						playsinline
						preload="auto"
						muted={!listen || muted}
						onloadeddata={(e) => loaded(e.currentTarget)}
						onerror={() =>
							onerror(
								'This browser can’t preview the original video. Try another clip or browser.'
							)}
					>
						<track kind="captions" />
					</video>
					{#if !original && mode !== 'speed'}
						<div
							class="overlay"
							role="presentation"
							onpointerdown={start}
							onpointermove={move}
							onpointerup={finish}
							onpointercancel={finish}
						>
							{#if mode === 'redact'}
								{#each covers as c, i (i)}
									{#if coversFrame(c, clip, frame)}
										<span
											class="cover"
											class:current={i === selected}
											style={style(padded(c.box, clip))}
										></span>
									{/if}
								{/each}
							{:else if !draft}
								<span class="crop" style={style(crop)}></span>
							{/if}
							{#if draft}<span class="draft" style={style(draft)}></span>{/if}
						</div>
					{/if}
				</div>
			</div>
			<input
				type="range"
				aria-label="Seek in original"
				min="0"
				max={clip.duration}
				step="0.001"
				value={time}
				disabled={!ready}
				oninput={(e) => seek(e.currentTarget.valueAsNumber)}
			/>
			<div class="row">
				<Button icon={paused ? 'play' : 'pause'} disabled={!ready} onclick={play}>
					{paused ? 'Play' : 'Pause'}
				</Button>
				<Button
					icon="chevron-left"
					aria-label="Previous frame"
					disabled={!ready || frame === 0}
					onclick={() => step(frame - 1)}
				/>
				<Button
					icon="chevron-right"
					aria-label="Next frame"
					disabled={!ready || frame === clip.times.length - 1}
					onclick={() => step(frame + 1)}
				/>
				<span class="mono">{time.toFixed(3)} / {clip.duration} s</span>
			</div>
			{#if clip.audio}
				<div class="row">
					<label class="check"><input type="checkbox" bind:checked={listen} /> Preview sound</label>
					{#if muted}<strong>Mute range</strong>{/if}
				</div>
			{/if}
			<p class="hint">
				Preview uses the original. {mode === 'redact'
					? 'The boxes and sound here are timing guides only. Review the actual export before sharing.'
					: 'Check the new file after export.'}
			</p>
		</section>
		<section class="card panel" aria-label="Video edits">
			{#if mode === 'redact'}
				<h2>Black covers</h2>
				<p class="hint">
					Drag across the preview or add a box and type its position. Each box stays fixed; add more
					if something moves.
				</p>
				<Button
					icon="plus"
					disabled={covers.length >= MAX_RANGES}
					onclick={() =>
						addCover({
							left: Math.floor(clip.width / 4),
							top: Math.floor(clip.height / 3),
							width: Math.floor(clip.width / 2),
							height: Math.floor(clip.height / 3)
						})}
				>
					Add cover
				</Button>
				{#if covers.length}
					<label>
						Edit cover
						<select class="input" bind:value={selected}>
							{#each covers as c, i (i)}
								<option value={i}>Cover {i + 1} · {c.start ?? '—'}–{c.end ?? '—'} s</option>
							{/each}
						</select>
					</label>
					{@const cover = covers[selected]!}
					{@render position(cover.box)}
					{@render interval(cover, 'Cover')}
					<div class="row">
						<Button size="sm" onclick={() => seek(cover.start)}>Go to start</Button>
						<Button
							variant="ghost"
							size="sm"
							icon="trash"
							onclick={() => {
								covers.splice(selected, 1);
								selected = Math.max(0, selected - 1);
							}}
						>
							Remove cover
						</Button>
					</div>
				{/if}
				<p class="hint">
					Every overlapping frame is covered, with {COVER_PAD} extra pixels around the box. No automatic
					detection.
				</p>
				{#if clip.audio}
					<h2>Mute sound</h2>
					{#each mutes as span, i (i)}
						<div class="tile fields">
							{@render interval(span, `Mute ${i + 1}`)}
							<Button variant="ghost" size="sm" icon="trash" onclick={() => mutes.splice(i, 1)}>
								Remove mute {i + 1}
							</Button>
						</div>
					{/each}
					<Button
						icon="plus"
						disabled={mutes.length >= MAX_RANGES}
						onclick={() => mutes.push({ start: 0, end: clip.duration })}
					>
						Add mute range
					</Button>
					<p class="hint">
						Sound stays unless muted. Mutes extend {MUTE_PAD * 1000} ms on each side to protect the boundaries.
					</p>
				{/if}
			{:else if mode === 'reframe'}
				<h2>Crop the picture</h2>
				<p class="hint">
					Drag a box or enter its edges and size in the upright frame. Only the area inside the
					outline stays.
				</p>
				<label>
					Aspect ratio
					<select class="input" value={aspect} onchange={(e) => setAspect(e.currentTarget.value)}>
						{#each ['free', 'original', '1:1', '4:5', '16:9', '9:16'] as option (option)}
							<option value={option}>{ASPECTS[option]!.label}</option>
						{/each}
					</select>
				</label>
				{@render position(crop)}
				<label>
					Output width (px)
					<input
						class="input"
						type="number"
						min="16"
						max="4096"
						step="2"
						value={edit.mode === 'reframe' && Number.isFinite(edit.width) ? edit.width : ''}
						oninput={(e) => (width = e.currentTarget.valueAsNumber)}
					/>
				</label>
				<Button size="sm" onclick={() => (width = undefined)}>Use crop size</Button>
				<p class="hint">
					Height follows the crop. Both output dimensions are rounded to even pixels.
				</p>
			{:else}
				<h2>Change speed</h2>
				<label>
					Playback rate (×)
					<input class="input" type="number" min="0.25" max="4" step="0.05" bind:value={rate} />
				</label>
				<p class="hint">
					0.25× to 4× · 1× is the original speed. The exported sound changes pitch with speed. Slow
					motion holds frames longer.
				</p>
			{/if}
			{#if issue}
				{#if mode === 'redact' && !covers.length}
					<p class="hint">{issue}</p>
				{:else}
					<p role="alert">{issue}</p>
				{/if}
			{:else}
				<p class="hint" aria-live="polite">
					Output: {size.width} × {size.height} px · {(
						clip.duration / (mode === 'speed' ? rate : 1)
					).toFixed(3)} s · MP4 or WebM, depending on browser support.
				</p>
			{/if}
			<Button
				variant="primary"
				icon="video"
				disabled={!ready || !!issue}
				onclick={() => onexport(edit)}
			>
				Export video
			</Button>
		</section>
	</div>
{/if}

<style>
	.picture {
		position: relative;
		overflow: hidden;
		background: #000;
	}
	video,
	.overlay {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
	}
	.overlay {
		cursor: crosshair;
		touch-action: none;
	}
	.overlay span {
		position: absolute;
		pointer-events: none;
	}
	.cover {
		background: #000;
	}
	.current,
	.crop,
	.draft {
		outline: 2px solid white;
		outline-offset: -2px;
		box-shadow: 0 0 0 1px #000;
	}
	.draft {
		outline-style: dashed;
	}
	.crop {
		box-shadow: 0 0 0 100vmax rgb(0 0 0 / 65%);
	}
	.numbers {
		display: grid;
		gap: var(--s-2);
		grid-template-columns: repeat(2, minmax(0, 1fr));
	}
</style>
