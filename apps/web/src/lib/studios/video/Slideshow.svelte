<script lang="ts">
	import { language, tr } from '#lib/i18n/messages.svelte.js';
	import { onMount, tick } from 'svelte';
	import {
		phrase,
		ToolError,
		uiLabel,
		type TFile,
		type ToolMeta,
		type UiMessage
	} from '@tiffin/core';
	import { formatTime } from '@tiffin/tools/lib/media-time';
	import {
		MAX_CAPTION,
		secondsToMatch,
		SHOW_DEFAULTS,
		showBackgrounds,
		showLimits,
		showPlan,
		showShapes,
		showTransitions,
		SLIDE_SECONDS,
		type ShowPlan,
		type ShowSettings
	} from '@tiffin/tools/lib/slideshow';
	import type { PhotoReport } from '@tiffin/tools/media/slideshow.run';
	import { getDevice } from '#lib/engine/executor.js';
	import { focusFile, keepFocus } from '#lib/focus.js';
	import Button from '#lib/ui/Button.svelte';
	import DropZone from '#lib/ui/DropZone.svelte';
	import FileThumb from '#lib/ui/FileThumb.svelte';
	import Segmented from '#lib/ui/Segmented.svelte';
	import { picked } from '../file-selection';
	import Workspace from '../publishing/Workspace.svelte';
	import Clip from './Clip.svelte';
	import Finished from './Finished.svelte';
	import { MediaJob } from './job.svelte.js';
	import type { Photo } from './photos.js';
	import Progress from './Progress.svelte';
	import ShowPreview from './ShowPreview.svelte';

	let { tool, takeFiles, accept }: { tool: ToolMeta; takeFiles: () => TFile[]; accept: string[] } =
		$props();

	// svelte-ignore state_referenced_locally (a studio belongs to one tool)
	const job = new MediaJob(tool);
	const device = getDevice();
	const limits = showLimits(device);
	const images = $derived(accept.filter((type) => type.startsWith('image/')));
	let photos = $state.raw<Photo[]>([]);
	let settings = $state<ShowSettings>({ ...SHOW_DEFAULTS });
	let each = $state(4);
	let music = $state.raw<TFile>();
	let musicSeconds = $state(0);
	let volume = $state(80);
	let loop = $state(true);
	let result = $state.raw<TFile>();
	let status = $state<UiMessage>('');
	let error = $state<UiMessage>('');
	/** Names of the files last added that a slideshow has no use for. */
	let unused = $state.raw<string[]>([]);
	let making = $state(false);
	let preview = $state<{ show(index: number): void; pause(): void }>();
	let list = $state<HTMLOListElement>();
	let heading = $state<HTMLElement>();
	let make = $state<HTMLElement>();
	let nextId = 1;

	const plan = $derived.by((): ShowPlan | { error: UiMessage } => {
		try {
			return showPlan(photos, settings, device);
		} catch (e) {
			return { error: e instanceof ToolError ? e.description : '' };
		}
	});
	let steady: ShowPlan | undefined;
	/** The last plan that worked, so the preview stays put while a number is being typed. */
	const shown = $derived.by(() => {
		if (!('error' in plan)) steady = plan;
		return steady;
	});
	const matching = $derived(musicSeconds ? secondsToMatch(musicSeconds, photos.length) : null);

	function fail(message: UiMessage) {
		error = message;
		status = '';
	}

	/** One batch after another, so more photos can be added while the first are still opening. */
	let line = Promise.resolve();
	function queue(work: () => Promise<void>) {
		line = line.then(work);
	}

	async function add(files: TFile[]) {
		error = status = '';
		const song = files.find((f) => f.type.startsWith('audio/'));
		if (song) music = song;
		const list = files.filter((f) => f.type.startsWith('image/'));
		unused = files.filter((f) => f !== song && !list.includes(f)).map((f) => f.name);
		if (!list.length) return;
		if (photos.length + list.length > limits.photos)
			return fail(
				phrase('Use up to {photos} photos on this device. None were added.', {
					photos: limits.photos
				})
			);
		const out = await job.run(list, { action: 'open' }, uiLabel('Opening the photos…'));
		if (!out) return;
		const reports = JSON.parse(await out[0]!.blob.text()) as PhotoReport[];
		const thumbs = out.slice(1);
		const added: Photo[] = [];
		const failed: { name: string; error: UiMessage }[] = [];
		for (const [i, report] of reports.entries()) {
			const file = list[i]!;
			if ('error' in report) failed.push({ name: file.name, error: report.error });
			else
				added.push({
					id: nextId++,
					file,
					thumb: thumbs[added.length]!,
					width: report.width,
					height: report.height,
					seconds: each,
					caption: ''
				});
		}
		photos = [...photos, ...added];
		if (failed.length)
			error = phrase('{count} could not be opened. {name}: {problem}', {
				count: failed.length,
				name: failed[0]!.name,
				problem: phrase(failed[0]!.error)
			});
	}

	async function sample() {
		error = status = '';
		const files = await job.run([], { action: 'sample' }, uiLabel('Drawing the sample photos…'));
		if (!files) return;
		await add(files);
		const captions = [
			tr('Morning'),
			tr('Midday'),
			tr('Evening'),
			tr('Night on the hill, with the moon out')
		];
		photos = photos.map((photo, i) => ({ ...photo, caption: captions[i] ?? '' }));
	}

	/** One time for every photo. The list can then change single ones. */
	function setEach(seconds: number) {
		each = seconds;
		photos = photos.map((photo) => ({ ...photo, seconds }));
	}

	function change(index: number, part: Partial<Photo>) {
		photos = photos.map((photo, i) => (i === index ? { ...photo, ...part } : photo));
	}

	function order(next: Photo[], message: UiMessage) {
		photos = next;
		status = message;
	}

	/** Moving a row loses its focus, so give it back to the same button, or its neighbour at the end of the list. */
	async function move(index: number, step: 1 | -1) {
		const next = photos.slice();
		const [photo] = next.splice(index, 1);
		next.splice(index + step, 0, photo!);
		order(
			next,
			phrase('Photo {index} moved to position {position}.', {
				index: index + 1,
				position: index + step + 1
			})
		);
		await tick();
		const buttons =
			list?.children[index + step]?.querySelectorAll<HTMLButtonElement>('.moves button');
		const [up, down] = buttons ?? [];
		(step < 0 ? (up?.disabled ? down : up) : down?.disabled ? up : down)?.focus();
	}

	async function remove(index: number) {
		order(
			photos.filter((_, i) => i !== index),
			phrase('Photo {index} removed.', { index: index + 1 })
		);
		// Not the next photo's button: people would remove that one, too, without noticing.
		await (photos.length ? keepFocus(() => heading, { preventScroll: true }) : focusFile());
	}

	const collator = new Intl.Collator(language.current, { numeric: true, sensitivity: 'base' });

	async function run() {
		if ('error' in plan) return;
		preview?.pause();
		error = status = '';
		making = true;
		const out = await job.run(
			[...photos.map((p) => p.file), ...(music ? [music] : [])],
			{
				show: {
					slides: photos.map(({ seconds, caption }) => ({ seconds, caption })),
					settings: $state.snapshot(settings),
					music: music ? { volume, loop } : null
				}
			},
			uiLabel('Starting…')
		);
		making = false;
		result = out?.[0];
	}

	async function back() {
		result = undefined;
		await tick();
		make?.querySelector('button')?.focus();
	}

	function clear() {
		job.stop();
		photos = [];
		unused = [];
		steady = undefined;
		music = undefined;
		musicSeconds = 0;
		error = status = job.error = '';
		void focusFile();
	}

	onMount(() => {
		const files = takeFiles();
		if (files.length) queue(() => add(files));
	});
</script>

{#snippet samples()}
	<Button size="lg" icon="play" onclick={() => queue(sample)}>{tr('Try sample photos')}</Button>
{/snippet}

<Workspace>
	{#if result}
		<Finished
			file={result}
			facts={'error' in plan
				? ''
				: tr('{length} · {width} × {height} px', {
						length: formatTime(plan.duration),
						width: plan.width,
						height: plan.height
					})}
			size={'error' in plan ? null : plan}
			onback={back}
		/>
	{:else}
		{#if typeof VideoEncoder === 'undefined'}
			<p class="tile" role="note">
				{tr(
					'This browser can’t process video on the device. Use a recent Chrome, Edge or Safari (17 or later).'
				)}
			</p>
		{/if}
		<div inert={making}>
			<DropZone
				accept={images}
				paste
				variant={photos.length ? 'compact' : 'hero'}
				title={photos.length ? tr('Add more photos') : tr('Add your photos')}
				hint={tr('Up to {photos} photos and {minutes} minutes on this device', {
					photos: limits.photos,
					minutes: limits.minutes
				})}
				onfiles={(files: File[]) => queue(() => add(files.map(picked)))}
				onreject={fail}
				alternate={photos.length ? undefined : samples}
			/>
		</div>
		{#if error}<p role="alert">{tr(error)}</p>{/if}
		{#if unused.length}
			<p class="tile" role="status">
				{tr("{title} can't use {value}{value2}.", {
					title: tr(tool.title),
					value: unused.slice(0, 3).join(', '),
					value2:
						unused.length > 3 ? ' ' + tr('and {value} more', { value: unused.length - 3 }) : ''
				})}
			</p>
		{/if}
		{#if photos.length}
			<div class="board">
				<section class="card panel" aria-label={tr('Photos')}>
					<div class="row between">
						<h2 tabindex="-1" bind:this={heading}>
							{tr('Photos ({count})', { count: photos.length })}
						</h2>
						<Button size="sm" variant="ghost" icon="x" disabled={job.busy} onclick={clear}>
							{tr('Clear all')}
						</Button>
					</div>
					{#if photos.length > 1}
						<div class="row">
							<Button
								size="sm"
								disabled={job.busy}
								onclick={() =>
									order(
										photos.slice().sort((a, b) => collator.compare(a.file.name, b.file.name)),
										uiLabel('Photos sorted by name.')
									)}
							>
								{tr('Sort by name')}
							</Button>
							<Button
								size="sm"
								disabled={job.busy}
								onclick={() => order(photos.slice().reverse(), uiLabel('Photo order reversed.'))}
							>
								{tr('Reverse order')}
							</Button>
						</div>
					{/if}
					<p role="status" class="hint outcome">{tr(status)}</p>
					<ol bind:this={list} class:long={photos.length > 6}>
						{#each photos as photo, i (photo.id)}
							<li class="tile" onfocusin={() => preview?.show(i)}>
								<div class="photo">
									<FileThumb file={photo.thumb} size={64} />
									<strong>{i + 1}. <span dir="auto">{photo.file.name}</span></strong>
									<div class="row controls">
										<label>
											{tr('Seconds')}
											<input
												class="input"
												type="number"
												min={SLIDE_SECONDS.min}
												max={SLIDE_SECONDS.max}
												step="0.5"
												disabled={job.busy}
												aria-label={tr('Seconds to show photo {index}', { index: i + 1 })}
												value={Number.isNaN(photo.seconds) ? '' : photo.seconds}
												oninput={(e) => change(i, { seconds: e.currentTarget.valueAsNumber })}
											/>
										</label>
										<div class="row moves">
											<Button
												size="sm"
												icon="arrow-up"
												disabled={job.busy || !i}
												aria-label={tr('Move photo {index} earlier', { index: i + 1 })}
												onclick={() => move(i, -1)}
											/>
											<Button
												size="sm"
												icon="arrow-down"
												disabled={job.busy || i === photos.length - 1}
												aria-label={tr('Move photo {index} later', { index: i + 1 })}
												onclick={() => move(i, 1)}
											/>
											<Button
												size="sm"
												variant="ghost"
												icon="trash"
												disabled={job.busy}
												aria-label={tr('Remove photo {index}', { index: i + 1 })}
												onclick={() => remove(i)}
											/>
										</div>
									</div>
								</div>
								<input
									class="input"
									type="text"
									maxlength={MAX_CAPTION}
									autocomplete="off"
									dir="auto"
									disabled={job.busy}
									placeholder={tr('Caption (optional)')}
									aria-label={tr('Caption for photo {index}', { index: i + 1 })}
									value={photo.caption}
									oninput={(e) => change(i, { caption: e.currentTarget.value })}
								/>
							</li>
						{/each}
					</ol>
				</section>
				<div class="fields">
					{#if shown}
						<section class="card panel" aria-label={tr('Preview')}>
							<h2>{tr('Preview')}</h2>
							<ShowPreview
								bind:this={preview}
								{photos}
								plan={shown}
								{settings}
								music={music ? { file: music, volume, loop } : undefined}
							/>
						</section>
					{/if}
					<section class="card panel" aria-label={tr('Video settings')}>
						<h2>{tr('Video settings')}</h2>
						<fieldset class="fields" disabled={job.busy}>
							<div>
								<Segmented
									label={tr('Shape')}
									options={showShapes.map(({ value, label }) => ({ value, label }))}
									bind:value={settings.shape}
								/>
							</div>
							<div class="pair">
								<label>
									{tr('Seconds for each photo')}
									<input
										class="input"
										type="number"
										min={SLIDE_SECONDS.min}
										max={SLIDE_SECONDS.max}
										step="0.5"
										bind:value={() => each, setEach}
									/>
								</label>
								<label>
									{tr('Size')}
									<select class="input" bind:value={settings.side}>
										<option value={720}>{tr('HD (720p)')}</option>
										<option value={1080}>{tr('Full HD (1080p), slower')}</option>
									</select>
								</label>
								<label>
									{tr('Transition')}
									<select class="input" bind:value={settings.transition}>
										{#each showTransitions as t (t.value)}
											<option value={t.value}>{tr(t.label)}</option>
										{/each}
									</select>
								</label>
								{#if settings.transition !== 'cut'}
									<label>
										{tr('Transition length (seconds)')}
										<input
											class="input"
											type="number"
											min="0.2"
											max="3"
											step="0.1"
											bind:value={settings.blend}
										/>
									</label>
								{/if}
								<label>
									{tr('Photos that don’t match the shape')}
									<select class="input" bind:value={settings.fit}>
										<option value="contain">{tr('Show the whole photo')}</option>
										<option value="cover">{tr('Fill the frame and crop the edges')}</option>
									</select>
								</label>
								{#if settings.fit === 'contain'}
									<label>
										{tr('Space around photos')}
										<select class="input" bind:value={settings.background}>
											{#each showBackgrounds as b (b.value)}
												<option value={b.value}>{tr(b.label)}</option>
											{/each}
										</select>
									</label>
								{/if}
							</div>
						</fieldset>
					</section>
					<Clip
						kind="audio"
						title={tr('Music (optional)')}
						choose={tr('Choose music')}
						replace={tr('Replace music')}
						remove={tr('Remove music')}
						hint={tr('Use music you have the right to use.')}
						file={music}
						facts={musicSeconds ? formatTime(musicSeconds) : ''}
						accept={['audio/*']}
						disabled={job.busy}
						onfile={(file: TFile) => {
							musicSeconds = 0;
							music = file;
						}}
						onremove={() => {
							music = undefined;
							musicSeconds = 0;
						}}
						onlength={(seconds: number) => (musicSeconds = Number.isFinite(seconds) ? seconds : 0)}
					>
						{#snippet tools()}
							{#if typeof AudioEncoder === 'undefined'}
								<p class="tile" role="note">
									{tr(
										'This browser can’t make sound for videos. Use a recent Chrome or Edge, or Safari 26 or later.'
									)}
								</p>
							{/if}
							<label>
								{tr('Music volume: {volume}%', { volume })}
								<input
									type="range"
									min="0"
									max="100"
									step="5"
									disabled={job.busy}
									bind:value={volume}
									aria-valuetext="{volume}%"
								/>
							</label>
							<label class="check">
								<input type="checkbox" disabled={job.busy} bind:checked={loop} />
								<span>{tr('Repeat the music until the video ends')}</span>
							</label>
							{#if matching}
								<Button
									icon="timer"
									disabled={job.busy}
									onclick={() => {
										setEach(matching);
										status = phrase('Each photo now shows for {seconds} seconds.', {
											seconds: matching
										});
									}}
								>
									{tr('Make the photos last as long as the music')}
								</Button>
							{/if}
						{/snippet}
					</Clip>
					<div class="row" bind:this={make}>
						{#if !job.busy}
							<Button
								variant="primary"
								size="lg"
								icon="film"
								disabled={'error' in plan}
								onclick={run}
							>
								{tr('Make video')}
							</Button>
						{/if}
						<span class="hint">
							{#if 'error' in plan}
								{tr(plan.error)}
							{:else}
								{tr('{length} · {width} × {height} px', {
									length: formatTime(plan.duration),
									width: plan.width,
									height: plan.height
								})}
							{/if}
						</span>
					</div>
					<Progress {job} label={tr('Video progress')} focus={making} oncancel={back} />
				</div>
			</div>
		{:else}
			<Progress {job} label={tr('Progress')} />
		{/if}
	{/if}
</Workspace>

<style>
	/* The words wrap beside the box, not under it. */
	.check span {
		flex: 1 1 10rem;
		min-width: 0;
	}
	fieldset {
		border: 0;
		margin: 0;
		padding: 0;
	}
	ol {
		display: grid;
		gap: var(--s-3);
		grid-template-columns: minmax(0, 1fr);
		padding: 0;
		margin: 0;
		list-style: none;
	}
	li {
		display: grid;
		gap: var(--s-2);
		grid-template-columns: minmax(0, 1fr);
	}
	.photo {
		display: grid;
		grid-template-columns: auto minmax(0, 1fr);
		gap: var(--s-1) var(--s-3);
		align-items: center;
	}
	.photo > :global(.thumb) {
		grid-row: span 2;
	}
	.photo strong {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		font-size: var(--fs-14);
	}
	.photo .controls {
		justify-content: space-between;
	}
	.photo .controls label {
		display: flex;
		align-items: center;
		gap: var(--s-2);
		font-size: var(--fs-14);
		font-weight: 400;
	}
	.photo .controls .input {
		width: 5rem;
		min-height: 36px;
		padding-block: 0;
	}
	.moves.row {
		gap: var(--s-1);
	}
	/* Always there, so news is announced, but without a gap of its own while empty. */
	.outcome:empty {
		position: absolute;
	}
	/* Photos first, then the video made from them: the same order on a phone and for a keyboard. */
	.board {
		display: grid;
		gap: var(--s-4);
		grid-template-columns: minmax(0, 1fr);
		align-items: start;
	}
	ol.long {
		max-height: 70vh;
		overflow: auto;
		padding: 2px;
	}
	@media (min-width: 900px) {
		.board {
			grid-template-columns: minmax(320px, 36%) minmax(0, 1fr);
		}
	}
</style>
