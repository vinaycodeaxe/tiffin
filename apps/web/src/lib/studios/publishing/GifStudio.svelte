<script lang="ts">
	import { onMount } from 'svelte';
	import { formatBytes, type TFile } from '@tiffin/core';
	import {
		encodeStills,
		gifPlan,
		selectionError,
		type StillFrame
	} from '@tiffin/tools/lib/still-gif';
	import { gifMB, maxGifFrames } from '@tiffin/tools/lib/still-limits';
	import { openStill } from '@tiffin/tools/lib/stills';
	import { throwIfAborted } from '@tiffin/tools/lib/util';
	import { getDevice } from '#lib/engine/executor.js';
	import type { SafeSettings } from '#lib/stores/tool-settings.js';
	import PrivateDownload from '#lib/studios/PrivateDownload.svelte';
	import Button from '#lib/ui/Button.svelte';
	import DropZone from '#lib/ui/DropZone.svelte';
	import FileThumb from '#lib/ui/FileThumb.svelte';
	import ToolSettings from '#lib/ui/ToolSettings.svelte';
	import { limits, problem, thumbnail, type Intake } from './stills.svelte.js';
	import Workspace from './Workspace.svelte';

	let { takeFiles, accept }: Intake = $props();
	type Frame = StillFrame & { thumb: TFile };
	const device = getDevice();
	let frames = $state.raw<Frame[]>([]);
	let side = $state(640);
	let loop = $state(true);
	const plan = $derived(gifPlan(frames, side, device));
	let job = $state.raw<AbortController>();
	let gif = $state.raw<TFile>();
	let preview = $state('');
	let status = $state('');
	let error = $state('');

	function stopPreview() {
		if (preview) URL.revokeObjectURL(preview);
		preview = '';
	}

	function change(next = frames) {
		stopPreview();
		gif = undefined;
		frames = next;
		status = error = '';
	}

	function cancel() {
		job?.abort();
		job = undefined;
		status = 'Cancelled. No new frames or GIF saved.';
	}

	async function append(files: (File | TFile)[]) {
		change();
		const bytes =
			frames.reduce((n, f) => n + f.file.blob.size, 0) +
			files.reduce((n, f) => n + ('blob' in f ? f.blob.size : f.size), 0);
		const issue = selectionError(frames.length + files.length, bytes);
		if (issue) {
			error = `${issue} No frames added.`;
			return;
		}
		const controller = new AbortController();
		job = controller;
		const added: Frame[] = [];
		try {
			for (const [i, input] of files.entries()) {
				status = `Opening still ${i + 1} of ${files.length}…`;
				const { file, image } = await openStill(input, device, controller.signal);
				try {
					const thumb = await thumbnail(image, 128);
					throwIfAborted(controller.signal);
					added.push({ file, thumb, width: image.width, height: image.height, delay: 500 });
				} finally {
					image.close();
				}
			}
			change([...frames, ...added]);
		} catch (e) {
			if (controller.signal.aborted) return;
			status = '';
			error = `No frames added. Still ${added.length + 1}: ${problem(e, 'Could not read this file. Try another image.')}`;
		} finally {
			if (job === controller) job = undefined;
		}
	}

	function move(index: number, step: number) {
		const next = frames.slice();
		const [frame] = next.splice(index, 1);
		next.splice(index + step, 0, frame!);
		change(next);
		status = `Frame ${index + 1} moved to position ${index + step + 1}.`;
	}

	function delay(index: number, value: number) {
		change(frames.map((f, i) => (i === index ? { ...f, delay: value } : f)));
	}

	async function make() {
		if (job || 'error' in plan) return;
		change();
		const controller = new AbortController();
		job = controller;
		status = 'Starting encoder…';
		try {
			const blob = await encodeStills(
				{
					frames: frames.map(({ file, width, height, delay }) => ({ file, width, height, delay })),
					side,
					loop,
					device
				},
				controller.signal,
				(n) => (status = `Encoding frame ${n} of ${frames.length}…`)
			);
			if (controller.signal.aborted) return;
			gif = { name: 'animation.gif', type: blob.type, blob };
			status = `GIF ready · ${frames.length} frames · ${formatBytes(blob.size)}`;
		} catch (e) {
			if (controller.signal.aborted) return;
			status = '';
			error = problem(e, 'Could not start the GIF encoder. Try a newer browser.');
		} finally {
			if (job === controller) job = undefined;
		}
	}

	onMount(() => {
		const files = takeFiles();
		if (files.length) void append(files);
		return () => {
			cancel();
			change([]);
		};
	});
</script>

<Workspace>
	{#if !job}
		<DropZone
			{accept}
			paste
			title={frames.length ? 'Add more stills' : 'Drop or paste stills'}
			hint={`2–${maxGifFrames} frames · ${gifMB} MB combined`}
			onfiles={append}
			onreject={(message: string) => {
				change();
				error = `No frames added. ${message}`;
			}}
		/>
	{/if}
	<p class="hint">{limits()}. Preview thumbnails are limited to 128 px.</p>
	<div class="split">
		<section class="card panel" aria-label="Frame sequence">
			<div class="row between">
				<h2>Frames ({frames.length})</h2>
				{#if frames.length || error}
					<Button size="sm" variant="ghost" icon="x" disabled={!!job} onclick={() => change([])}>
						Clear all
					</Button>
				{/if}
			</div>
			{#if frames.length}
				<p class="hint">
					Delays in milliseconds · 20 to 10,000 in steps of 10. Some viewers play fast frames more
					slowly.
				</p>
				<ol class="fields">
					{#each frames as frame, i (frame.file)}
						<li class="tile row">
							<FileThumb file={frame.thumb} size={56} />
							<div class="identity">
								<strong>{i + 1}. {frame.file.name}</strong>
								<p class="hint mono">{frame.width} × {frame.height} px</p>
							</div>
							<label>
								Delay (ms)
								<input
									class="input"
									type="number"
									min="20"
									max="10000"
									step="10"
									aria-label="Frame {i + 1} delay (ms)"
									disabled={!!job}
									value={Number.isNaN(frame.delay) ? '' : frame.delay}
									oninput={(e) => delay(i, e.currentTarget.valueAsNumber)}
								/>
							</label>
							<div class="row">
								<Button
									size="sm"
									icon="arrow-up"
									aria-label="Move frame {i + 1} earlier"
									disabled={!!job || !i}
									onclick={() => move(i, -1)}
								/>
								<Button
									size="sm"
									icon="arrow-down"
									aria-label="Move frame {i + 1} later"
									disabled={!!job || i === frames.length - 1}
									onclick={() => move(i, 1)}
								/>
								<Button
									size="sm"
									variant="ghost"
									icon="trash"
									aria-label="Remove frame {i + 1}"
									disabled={!!job}
									onclick={() => change(frames.filter((f) => f !== frame))}
								/>
							</div>
						</li>
					{/each}
				</ol>
			{:else}
				<p>Choose at least two still images. You can add them together or one at a time.</p>
			{/if}
		</section>
		<section class="card panel" aria-label="GIF output">
			<h2>Animation</h2>
			<label>
				Maximum side
				<select
					class="input"
					disabled={!!job}
					value={side}
					onchange={(e) => {
						change();
						side = Number(e.currentTarget.value);
					}}
				>
					{#each [320, 640, 1024] as pixels (pixels)}
						<option value={pixels}>{pixels} px</option>
					{/each}
				</select>
			</label>
			<p class="hint">
				The first frame sets the shape. Other images fit without cropping. Padding and transparent
				areas become white.
			</p>
			<label class="check">
				<input
					type="checkbox"
					disabled={!!job}
					checked={loop}
					onchange={(e) => {
						change();
						loop = e.currentTarget.checked;
					}}
				/>
				Loop forever
			</label>
			{#if 'error' in plan}
				{#if frames.length > 1}<p role="alert">{plan.error}</p>{/if}
			{:else}
				<p class="mono">
					{plan.width} × {plan.height} px · {plan.duration / 1000} s · {loop
						? 'repeats'
						: 'plays once'}
				</p>
			{/if}
			{#if job}
				<Button onclick={cancel} icon="x">Cancel</Button>
			{:else if gif}
				<PrivateDownload file={gif} label="Download GIF" />
				{#if preview}
					<Button icon="square" onclick={stopPreview}>Stop preview</Button>
					<div class="stage">
						<img
							src={preview}
							alt="Animated preview of the selected frames"
							onerror={() => {
								stopPreview();
								error = 'This browser could not play the GIF preview.';
							}}
						/>
					</div>
				{:else}
					<Button
						icon="play"
						onclick={() => {
							if (gif) preview = URL.createObjectURL(gif.blob);
						}}
					>
						Play preview
					</Button>
				{/if}
			{:else}
				<Button variant="primary" icon="film" onclick={make} disabled={'error' in plan}>
					Make GIF
				</Button>
			{/if}
			<p role="status">{status}</p>
			{#if error}<p role="alert">{error}</p>{/if}
			<ToolSettings
				tool="image.to-gif"
				label="looping"
				values={{ loop }}
				onrestore={(s: SafeSettings) => (loop = s.loop ?? loop)}
			/>
		</section>
	</div>
</Workspace>

<style>
	ol {
		padding: 0;
		margin: 0;
		list-style: none;
	}
	.identity {
		flex: 1 1 8rem;
		min-width: 0;
		overflow-wrap: anywhere;
	}
	li label {
		width: 110px;
		font-size: var(--fs-14);
	}
	@media (max-width: 899px) {
		section[aria-label='GIF output'] {
			order: -1;
		}
	}
</style>
