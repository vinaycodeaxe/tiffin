<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { onMount } from 'svelte';
	import { phrase, ToolError, uiLabel, type UiMessage, type TFile } from '@tiffin/core';

	import {
		gifFileMB,
		gifFrameLimit,
		gifPixelBudget,
		openGif,
		practiceGif,
		practiceLetters,
		type Animation
	} from '@tiffin/tools/lib/gif-frames';
	import { canvasToBlob } from '@tiffin/tools/lib/pdfjs';
	import { throwIfAborted } from '@tiffin/tools/lib/util';
	import { writeZip } from '@tiffin/tools/lib/zip';
	import { getDevice } from '#lib/engine/executor.js';
	import { studioDownloads } from '#lib/studios/downloads.js';
	import { focusFile } from '#lib/focus.js';
	import Button from '#lib/ui/Button.svelte';
	import DropZone from '#lib/ui/DropZone.svelte';
	import { context, problem, type Intake } from './stills.svelte.js';
	import Workspace from './Workspace.svelte';

	let { takeFiles, accept }: Intake = $props();
	const device = getDevice();
	const downloads = studioDownloads();
	const disposals = [
		uiLabel('Unspecified (keep)'),
		'Keep',
		uiLabel('Restore background'),
		uiLabel('Restore previous')
	];
	let gif = $state.raw<Animation>();
	let canvas = $state<HTMLCanvasElement>();
	let name = $state('');
	let example = $state(false);
	let index = $state(0);
	const frame = $derived(gif?.frames[index]);
	let playing = $state(false);
	let job = $state.raw<AbortController>();
	let status = $state<UiMessage>('');
	let error = $state<UiMessage>('');

	function clear(message = '') {
		job?.abort();
		job = undefined;
		downloads.reset();
		playing = example = false;
		if (canvas) canvas.width = canvas.height = 0;
		gif = undefined;
		index = 0;
		status = name = '';
		error = message;
	}

	async function open(input: (File | TFile)[] | 'practice') {
		clear();
		const controller = new AbortController();
		job = controller;
		status = 'Opening frames…';
		try {
			if (input !== 'practice' && input.length !== 1)
				throw new ToolError('Choose one GIF at a time.');
			const file = input === 'practice' ? { name: 'Slow letters', blob: practiceGif() } : input[0]!;
			const result = await openGif('blob' in file ? file.blob : file, device, controller.signal);
			if (controller.signal.aborted) return;
			example = input === 'practice';
			name = file.name;
			gif = result;
		} catch (e) {
			if (!controller.signal.aborted)
				error = problem(e, 'Could not open this GIF. Try a smaller file.');
		} finally {
			if (job === controller) {
				job = undefined;
				status = '';
			}
		}
	}

	function select(position: number) {
		playing = false;
		index = position;
		status = '';
	}

	$effect(() => {
		if (!playing || !frame || !gif) return;
		const last = index === gif.frames.length - 1;
		const timer = setTimeout(() => {
			if (last) playing = false;
			else index++;
		}, frame.delay || 100);
		return () => clearTimeout(timer);
	});

	$effect(() => {
		if (!canvas || !gif || !frame) return;
		try {
			const g = context(canvas, gif.width, gif.height);
			g.putImageData(new ImageData(frame.rgba, gif.width, gif.height), 0, 0);
		} catch {
			playing = false;
			error = 'This browser could not display the frame. The frame details are still available.';
		}
	});

	async function save(all: boolean) {
		if (!gif || job) return;
		playing = false;
		error = '';
		const { frames, width, height } = gif;
		const controller = new AbortController();
		const { signal } = controller;
		job = controller;
		const output = document.createElement('canvas');
		try {
			const g = context(output, width, height);
			const files: TFile[] = [];
			for (let i = all ? 0 : index; i < (all ? frames.length : index + 1); i++) {
				status = phrase('Preparing PNG {index} of {count}…', {
					index: i + 1,
					count: frames.length
				});
				g.putImageData(new ImageData(frames[i]!.rgba, width, height), 0, 0);
				const blob = await canvasToBlob(output, 'image/png');
				throwIfAborted(signal);
				files.push({ name: `frame-${String(i + 1).padStart(3, '0')}.png`, type: blob.type, blob });
			}
			status = 'Preparing download…';
			const file = all
				? {
						name: 'frames.zip',
						type: 'application/zip',
						blob: await writeZip(files, { level: 'store', signal })
					}
				: files[0]!;
			throwIfAborted(signal);
			downloads.save(file);
			status = 'Download started.';
		} catch (e) {
			if (signal.aborted) return;
			status = '';
			error = problem(e, 'Could not download the frames. Try one PNG at a time.');
		} finally {
			output.width = output.height = 0;
			if (job === controller) job = undefined;
		}
	}

	onMount(() => {
		const files = takeFiles();
		if (files.length) void open(files);
		return () => clear();
	});
</script>

{#snippet puzzle()}
	<Button size="lg" icon="play" onclick={() => open('practice')}>
		{tr('Try a practice puzzle')}
	</Button>
{/snippet}

<Workspace>
	<DropZone
		{accept}
		paste
		multiple={false}
		variant={gif || job ? 'compact' : 'hero'}
		title={gif ? tr('Choose another file') : tr('Add a {formats} file', { formats: 'GIF' })}
		hint={tr('{gifFileMB} MB · {gifFrameLimit} frames · {value} megapixels combined here', {
			gifFileMB,
			gifFrameLimit,
			value: gifPixelBudget(device)
		})}
		onfiles={open}
		onreject={clear}
		alternate={gif || job ? undefined : puzzle}
	/>
	{#if gif || job || error}
		<div class="row">
			<Button
				icon="x"
				variant="ghost"
				onclick={() => {
					clear();
					void focusFile();
				}}
			>
				{job ? tr('Cancel and clear') : tr('Clear')}
			</Button>
		</div>
	{/if}
	{#if example}
		<div class="card panel">
			<h2>{tr('Slow letters')}</h2>
			<p>
				{tr(
					'Read only the letters that stay for at least half a second, in frame order. Each letter is also written below the image.'
				)}
			</p>
			<details>
				<summary>{tr('Hint')}</summary>
				{tr('Step through the frames without playing. Half a second is 500 ms.')}
			</details>
			<details>
				<summary>{tr('Show answer')}</summary>
				{tr('SUN. Frames 1, 3 and 5 last 700, 600 and 800 ms.')}
			</details>
		</div>
	{/if}
	{#if gif && frame}
		<section class="card panel" aria-label={tr('GIF frames')}>
			<div class="row between">
				<h2 aria-live={playing ? 'off' : 'polite'}>
					{tr('Frame {index} of {count}', { index: index + 1, count: gif.frames.length })}
				</h2>
				<span class="hint">
					{tr('{name} · {width} × {height} px', { name, width: gif.width, height: gif.height })}
				</span>
			</div>
			<div class="stage">
				<canvas
					bind:this={canvas}
					aria-label={example
						? tr('Letter {value}', { value: practiceLetters[index] })
						: tr('Composited frame {index} of {name}', { index: index + 1, name })}
				>
					{example
						? tr('Letter {value}', { value: practiceLetters[index] })
						: tr('Frame {index}', { index: index + 1 })}
				</canvas>
			</div>
			<div class="row">
				{#if example}<strong>{tr('Letter {value}', { value: practiceLetters[index] })}</strong>{/if}
				<span>{tr('Original delay: {delay} ms', { delay: frame.delay })}</span>
				<span>
					{tr('Disposal {disposal}: {value}', {
						disposal: frame.disposal,
						value: tr(disposals[frame.disposal])
					})}
				</span>
				<span>
					{frame.transparent === null
						? tr('No transparent index')
						: tr('Transparent index: {transparent}', { transparent: frame.transparent })}
				</span>
			</div>
			{#if gif.frames.length > 1}
				<input
					type="range"
					aria-label={tr('Frame number')}
					min="1"
					max={gif.frames.length}
					step="1"
					value={index + 1}
					disabled={!!job}
					oninput={(e) => select(e.currentTarget.valueAsNumber - 1)}
				/>
				<div class="row">
					<Button icon="chevron-left" disabled={!!job || !index} onclick={() => select(index - 1)}>
						{tr('Previous frame')}
					</Button>
					<Button
						iconRight="chevron-right"
						disabled={!!job || index === gif.frames.length - 1}
						onclick={() => select(index + 1)}
					>
						{tr('Next frame')}
					</Button>
					<Button
						icon={playing ? 'pause' : 'play'}
						disabled={!!job}
						onclick={() => {
							if (!playing && gif && index === gif.frames.length - 1) index = 0;
							playing = !playing;
						}}
					>
						{playing ? tr('Pause') : tr('Play once')}
					</Button>
				</div>
				<p class="hint">
					{tr(
						'Plays from this frame. Zero delays use 100 ms for preview. Very short frames may play more slowly. Step instead if sensitive to flashing.'
					)}
				</p>
			{/if}
			<div class="row">
				<Button variant="primary" icon="download" disabled={!!job} onclick={() => save(false)}>
					{tr('Download PNG')}
				</Button>
				<Button icon="folder-down" disabled={!!job} onclick={() => save(true)}>
					{tr('Download all as ZIP')}
				</Button>
			</div>
		</section>
	{/if}
	<p role="status">{tr(status)}</p>
	{#if error}<p role="alert">{tr(error)}</p>{/if}
</Workspace>

<style>
	.stage {
		background: repeating-conic-gradient(var(--tile) 0 25%, var(--surface) 0 50%) 0 / 24px 24px;
	}
	canvas {
		width: min(100%, 480px);
		object-fit: contain;
		image-rendering: pixelated;
	}
	summary {
		cursor: pointer;
		min-height: 32px;
	}
</style>
