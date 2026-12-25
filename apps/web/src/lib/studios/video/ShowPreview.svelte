<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { onDestroy, untrack } from 'svelte';
	import { MediaQuery } from 'svelte/reactivity';
	import type { TFile } from '@tiffin/core';
	import { captionFonts } from '@tiffin/tools/lib/captions';
	import { scriptsIn } from '@tiffin/tools/lib/fonts';
	import { formatTime } from '@tiffin/tools/lib/media-time';
	import {
		drawScene,
		drawSlide,
		sceneAt,
		showFades,
		type ShowPlan,
		type ShowSettings
	} from '@tiffin/tools/lib/slideshow';
	import { releaseMedia } from '#lib/files.js';
	import { assetUrl } from '#lib/paths.js';
	import Button from '#lib/ui/Button.svelte';
	import type { Photo } from './photos.js';

	/** The slideshow as it will be saved, drawn on the page with the same code from small copies of the photos. */
	let {
		photos,
		plan,
		settings,
		music
	}: {
		photos: Photo[];
		plan: ShowPlan;
		settings: ShowSettings;
		music: { file: TFile; volume: number; loop: boolean } | undefined;
	} = $props();

	const LONG_SIDE = 960;
	const KEEP = 5;
	const calm = new MediaQuery('prefers-reduced-motion: reduce');
	const scale = $derived(LONG_SIDE / Math.max(plan.width, plan.height));
	const width = $derived(Math.round(plan.width * scale));
	const height = $derived(Math.round(plan.height * scale));
	const transition = $derived(calm.current ? 'cut' : settings.transition);

	let canvas: HTMLCanvasElement;
	let song = $state<HTMLAudioElement>();
	let songUrl = $state('');
	let font = $state('sans-serif');
	let time = $state(0);
	let playing = $state(false);
	/** Counts finished frames, so drawing runs again once a photo is ready. */
	let ready = $state(0);
	let frame = 0;
	/** Finished pictures of the photos near the current one, newest last. */
	let frames: { key: string; image: OffscreenCanvas }[] = [];
	let loading: string[] = [];

	const at = $derived(Math.min(time, plan.duration));
	const slide = $derived(sceneAt(plan, at).slide);

	const looks = (photo: Photo) =>
		[photo.id, width, height, settings.fit, settings.background, font, photo.caption].join('|');

	async function load(photo: Photo | undefined) {
		if (!photo) return;
		const key = looks(photo);
		if (loading.includes(key) || frames.some((f) => f.key === key)) return;
		loading.push(key);
		const [w, h, options, face] = [width, height, { ...settings }, font];
		try {
			const picture = await createImageBitmap(photo.thumb.blob);
			const image = new OffscreenCanvas(w, h);
			drawSlide(image.getContext('2d')!, picture, w, h, options, photo.caption, face);
			picture.close();
			frames = [...frames.slice(1 - KEEP), { key, image }];
			ready++;
		} catch {
			// The export reports a photo it can't read. The preview just keeps the last picture.
		} finally {
			loading = loading.filter((k) => k !== key);
		}
	}

	/** False while a photo it needs is still being prepared. */
	function draw(): boolean {
		const g = canvas?.getContext('2d');
		if (!g) return false;
		const scene = sceneAt(plan, at);
		const blending = scene.mix < 1 && transition !== 'cut' && scene.slide > 0;
		const needed = (blending ? [scene.slide - 1, scene.slide] : [scene.slide]).map(
			(i) => photos[i]
		);
		const images = needed.map(
			(photo) => photo && frames.find((f) => f.key === looks(photo))?.image
		);
		if (!images.every((image) => !!image)) {
			for (const photo of needed) void load(photo);
			return false;
		}
		if (canvas.width !== width) canvas.width = width;
		if (canvas.height !== height) canvas.height = height;
		drawScene(
			g,
			scene,
			transition,
			(i) => (i === scene.slide ? images.at(-1)! : images[0]!),
			width,
			height
		);
		return true;
	}

	// While it plays, each animation frame draws instead.
	$effect(() => {
		void ready;
		if (!playing) draw();
	});

	const scripts = $derived(
		photos.some((p) => p.caption.trim())
			? ['latin', ...scriptsIn(photos.map((p) => p.caption).join(''))].join()
			: ''
	);
	$effect(() => {
		if (!scripts) return;
		let current = true;
		// Another letter of the same script needs no other font.
		const text = untrack(() => photos.map((p) => p.caption).join(''));
		void captionFonts(text, { assetUrl }).then((family) => {
			if (current) font = family;
		});
		return () => (current = false);
	});

	/** Apart from its volume, which changes while it plays: loading the song again would stop the preview. */
	const file = $derived(music?.file);
	$effect(() => {
		if (!file) return;
		const url = URL.createObjectURL(file.blob);
		songUrl = url;
		return () => {
			stop();
			releaseMedia(song, url);
			songUrl = '';
		};
	});

	const repeats = $derived(music?.loop);
	$effect(() => {
		void repeats;
		// Switched on, a song that has ended starts again. Switched off, one in its second round stops.
		untrack(() => {
			if (playing) cue();
		});
	});

	function tune() {
		if (!song || !music) return;
		const { fadeIn, fadeOut } = showFades(plan.duration);
		const envelope = Math.min(1, at / fadeIn, (plan.duration - at) / fadeOut);
		song.volume = Math.max(0, Math.min(1, (music.volume / 100) * envelope));
	}

	function cue() {
		if (!song || !music || !Number.isFinite(song.duration)) return;
		const over = at >= song.duration;
		if (over && !music.loop) return song.pause();
		song.currentTime = at % song.duration;
		tune();
		// The picture still plays when this browser can't play the music.
		if (playing) void song.play().catch(() => {});
	}

	function stop() {
		cancelAnimationFrame(frame);
		song?.pause();
		playing = false;
	}

	function play() {
		if (at >= plan.duration) time = 0;
		playing = true;
		cue();
		let last = performance.now();
		const step = (now: number) => {
			if (!playing) return;
			// Hold the clock while a photo loads, and never leap ahead after a stall.
			if (draw()) time = Math.min(plan.duration, at + Math.min(0.1, (now - last) / 1000));
			last = now;
			tune();
			void load(photos[slide + 1]);
			if (time >= plan.duration) return stop();
			frame = requestAnimationFrame(step);
		};
		frame = requestAnimationFrame(step);
	}

	/** Jump to where a photo stands alone. */
	export function show(index: number) {
		const wanted = plan.slides[index];
		if (playing || !wanted) return;
		time = wanted.start + wanted.blend;
	}

	export function pause() {
		stop();
	}

	onDestroy(stop);
</script>

<svelte:window onpagehide={stop} />
<svelte:document
	onvisibilitychange={() => {
		if (document.hidden) stop();
	}}
/>

<div class="stage">
	<canvas bind:this={canvas} aria-label={tr('Slideshow preview')}></canvas>
</div>
{#if songUrl}
	<audio
		bind:this={song}
		src={songUrl}
		loop={music?.loop}
		preload="metadata"
		onloadedmetadata={() => {
			if (playing) cue();
		}}
	></audio>
{/if}
<div class="row">
	{#if playing}
		<Button icon="pause" onclick={stop}>{tr('Pause')}</Button>
	{:else}
		<Button icon="play" onclick={play}>{tr('Play preview')}</Button>
	{/if}
	<input
		class="scrub"
		type="range"
		min="0"
		max={plan.duration}
		step="0.1"
		value={at}
		aria-label={tr('Position in the slideshow')}
		aria-valuetext={tr('Photo {index} of {count}, {time}', {
			index: slide + 1,
			count: photos.length,
			time: formatTime(at)
		})}
		oninput={(e) => {
			time = e.currentTarget.valueAsNumber;
			cue();
		}}
	/>
	<span class="hint clock" dir="ltr" aria-hidden="true">
		{formatTime(at)} / {formatTime(plan.duration)}
	</span>
</div>
{#if calm.current && settings.transition !== 'cut'}
	<p class="hint">
		{tr(
			'Your device asks for less motion, so this preview changes photos at once. The saved video keeps the transition.'
		)}
	</p>
{/if}

<style>
	canvas {
		display: block;
		width: auto;
		height: auto;
	}
	.scrub {
		flex: 1 1 8rem;
	}
	.clock {
		font-variant-numeric: tabular-nums;
	}
</style>
