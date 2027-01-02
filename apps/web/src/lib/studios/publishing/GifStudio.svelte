<script lang="ts">
	import { tr } from '#lib/i18n/messages.svelte.js';
	import { onMount } from 'svelte';
	import { phrase, type UiMessage, formatBytes, type TFile } from '@tiffin/core';
	import {
		encodeStills,
		gifPlan,
		selectionIssue,
		type StillFrame
	} from '@tiffin/tools/lib/still-gif';
	import { maxGifFrames, setMB } from '@tiffin/tools/lib/still-limits';
	import { openStill, type Size } from '@tiffin/tools/lib/stills';
	import { throwIfAborted } from '@tiffin/tools/lib/util';
	import { getDevice } from '#lib/engine/executor.js';
	import type { SafeSettings } from '#lib/stores/tool-settings.js';
	import PrivateDownload from '#lib/studios/PrivateDownload.svelte';
	import { focusFile, holdFocus } from '#lib/focus.js';
	import Button from '#lib/ui/Button.svelte';
	import DropZone from '#lib/ui/DropZone.svelte';
	import FileThumb from '#lib/ui/FileThumb.svelte';
	import ToolSettings from '#lib/ui/ToolSettings.svelte';
	import { eachLimit, problem, thumbnail, type Intake } from './stills.svelte.js';
	import Workspace from './Workspace.svelte';

	let { takeFiles, accept }: Intake = $props();
	/** `own` is the picture's size on the disk. A frame never needs more than the largest GIF. */
	type Frame = StillFrame & { thumb: TFile; own: Size };
	const sides = [320, 640, 1024];
	const largest = sides[sides.length - 1]!;
	const device = getDevice();
	let frames = $state.raw<Frame[]>([]);
	let side = $state(640);
	let loop = $state(true);
	const plan = $derived(gifPlan(frames, side, device, tr));
	let job = $state.raw<AbortController>();
	let gif = $state.raw<TFile>();
	let preview = $state('');
	let status = $state<UiMessage>('');
	let error = $state<UiMessage>('');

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
		const issue = selectionIssue(frames.length + files.length, bytes);
		if (issue) {
			error = phrase('{issue} No frames added.', { issue });
			return;
		}
		const controller = new AbortController();
		job = controller;
		const added: Frame[] = [];
		try {
			for (const [i, input] of files.entries()) {
				status = phrase('Opening still {index} of {count}…', { index: i + 1, count: files.length });
				const still = await openStill(input, device, controller.signal, { side: largest });
				const { image, width, height } = still;
				try {
					let { file } = still;
					if (image.width < width) {
						const type = file.type === 'image/jpeg' ? file.type : 'image/png';
						file = { ...(await thumbnail(image, largest, type)), name: file.name };
					}
					const thumb = await thumbnail(image, 128);
					throwIfAborted(controller.signal);
					added.push({
						file,
						thumb,
						own: { width, height },
						width: image.width,
						height: image.height,
						delay: 500
					});
				} finally {
					image.close();
				}
			}
			change([...frames, ...added]);
		} catch (e) {
			if (controller.signal.aborted) return;
			status = '';
			error = phrase('No frames added. Still {value}: {value2}', {
				value: added.length + 1,
				value2: phrase(problem(e, 'Could not read this file. Try another image.'))
			});
		} finally {
			if (job === controller) job = undefined;
		}
	}

	function move(index: number, step: number) {
		const next = frames.slice();
		const [frame] = next.splice(index, 1);
		next.splice(index + step, 0, frame!);
		change(next);
		status = phrase('Frame {index} moved to position {value}.', {
			index: index + 1,
			value: index + step + 1
		});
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
				(n) =>
					(status = phrase('Encoding frame {count} of {count2}…', {
						count: n,
						count2: frames.length
					}))
			);
			if (controller.signal.aborted) return;
			gif = { name: 'animation.gif', type: blob.type, blob };
			status = phrase('GIF ready · {count} frames · {size}', {
				count: frames.length,
				size: formatBytes(blob.size)
			});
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
	<!-- The drop area is away while pictures open. -->
	<div class="fields" {@attach holdFocus()}>
		{#if !job}
			<DropZone
				{accept}
				paste
				variant={frames.length ? 'compact' : 'hero'}
				main={frames.length < 2}
				title={frames.length ? tr('Add more stills') : tr('Add images')}
				hint={tr('2–{maxGifFrames} frames · {gifMB} MB combined', { maxGifFrames, gifMB: setMB })}
				onfiles={append}
				onreject={(message: string) => {
					change();
					error = phrase('{issue} No frames added.', { issue: phrase(message) });
				}}
			/>
		{/if}
		{#if !frames.length}
			{#if job || status}
				<div class="row">
					<p role="status">{tr(status)}</p>
					{#if job}<Button onclick={cancel} icon="x">{tr('Cancel')}</Button>{/if}
				</div>
			{/if}
			{#if error}<p role="alert">{tr(error)}</p>{/if}
		{/if}
	</div>
	<p class="hint">{tr('JPEG, PNG or WebP')} · {eachLimit()}</p>
	<!-- Hidden, not removed: a saved choice applies once, not again with every set of frames. -->
	<div hidden={!frames.length}>
		<div class="split">
			<section class="card panel" aria-label={tr('Frame sequence')}>
				<div class="row between">
					<h2>{tr('Frames ({count})', { count: frames.length })}</h2>
					<Button
						size="sm"
						variant="ghost"
						icon="x"
						disabled={!!job}
						onclick={() => {
							change([]);
							void focusFile();
						}}
					>
						{tr('Clear all')}
					</Button>
				</div>
				<p class="hint">
					{tr(
						'Delays in milliseconds · 20 to 10,000 in steps of 10. Some viewers play fast frames more slowly.'
					)}
				</p>
				<ol class="fields">
					{#each frames as frame, i (frame.file)}
						<li class="tile row">
							<FileThumb file={frame.thumb} size={56} />
							<div class="identity">
								<strong>{i + 1}. <bdi>{frame.file.name}</bdi></strong>
								<p class="hint mono">
									{tr('{width} × {height} px', { ...frame.own })}
								</p>
							</div>
							<label>
								{tr('Delay (ms)')}
								<input
									class="input"
									type="number"
									min="20"
									max="10000"
									step="10"
									aria-label="{tr('Delay (ms)')}: {i + 1}. {frame.file.name}"
									disabled={!!job}
									value={Number.isNaN(frame.delay) ? '' : frame.delay}
									oninput={(e) => delay(i, e.currentTarget.valueAsNumber)}
								/>
							</label>
							<div class="row">
								<Button
									size="sm"
									icon="arrow-up"
									aria-label={tr('Move frame {index} earlier', { index: i + 1 })}
									disabled={!!job || !i}
									onclick={() => move(i, -1)}
								/>
								<Button
									size="sm"
									icon="arrow-down"
									aria-label={tr('Move frame {index} later', { index: i + 1 })}
									disabled={!!job || i === frames.length - 1}
									onclick={() => move(i, 1)}
								/>
								<Button
									size="sm"
									variant="ghost"
									icon="trash"
									aria-label={tr('Remove frame {index}', { index: i + 1 })}
									disabled={!!job}
									onclick={() => change(frames.filter((f) => f !== frame))}
								/>
							</div>
						</li>
					{/each}
				</ol>
				{#if frames.length === 1}
					<p>
						{tr('Choose at least two still images. You can add them together or one at a time.')}
					</p>
				{/if}
			</section>
			<section class="card panel output" aria-label={tr('GIF output')}>
				<h2>{tr('Animation')}</h2>
				<label>
					{tr('Maximum side')}
					<select
						class="input"
						disabled={!!job}
						value={side}
						onchange={(e) => {
							change();
							side = Number(e.currentTarget.value);
						}}
					>
						{#each sides as pixels (pixels)}
							<option value={pixels}>{pixels} px</option>
						{/each}
					</select>
				</label>
				<p class="hint">
					{tr(
						'The first frame sets the shape. Other images fit without cropping. Padding and transparent areas become white.'
					)}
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
					{tr('Loop forever')}
				</label>
				{#if 'error' in plan}
					{#if frames.length > 1}<p role="alert">{plan.error}</p>{/if}
				{:else}
					<p class="mono">
						{tr('{width} × {height} px · {value} s · {value2}', {
							width: plan.width,
							height: plan.height,
							value: plan.duration / 1000,
							value2: loop ? tr('repeats') : tr('plays once')
						})}
					</p>
				{/if}
				{#if job}
					<Button onclick={cancel} icon="x">{tr('Cancel')}</Button>
				{:else if gif}
					<PrivateDownload file={gif} label={tr('Download GIF')} />
					{#if preview}
						<Button icon="square" onclick={stopPreview}>{tr('Stop preview')}</Button>
						<div class="stage">
							<img
								src={preview}
								alt={tr('Animated preview of the selected frames')}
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
							{tr('Play preview')}
						</Button>
					{/if}
				{:else}
					<Button variant="primary" icon="film" onclick={make} disabled={'error' in plan}>
						{tr('Make GIF')}
					</Button>
				{/if}
				<p role="status">{tr(status)}</p>
				{#if error}<p role="alert">{tr(error)}</p>{/if}
				<ToolSettings
					tool="image.to-gif"
					label={tr('looping')}
					values={{ loop }}
					onrestore={(s: SafeSettings) => (loop = s.loop ?? loop)}
				/>
			</section>
		</div>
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
		.output {
			order: -1;
		}
	}
</style>
